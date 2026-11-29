import { http, HttpResponse } from "msw";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { mockServer } from "../book/msw.testing.ts";
import { bunnySite, siteUrl } from "./site.ts";

const server = mockServer();

type Seen = { call: string; body: string; key: string | null };

/**
 * A fake Bunny account API and storage: the storage zone is 11 (named «z» until one is made) with password
 * `password`, the pull zone 22.
 */
function fakeBunny(password = "P") {
  const seen: Seen[] = [];
  let name = "z";
  const log = async (request: Request) => {
    const url = new URL(request.url);
    seen.push({
      call: `${request.method} ${url.host}${decodeURIComponent(url.pathname)}`,
      body: await request.text(),
      key: request.headers.get("accesskey"),
    });
  };
  server.use(
    http.post("https://api.bunny.net/storagezone", async ({ request }) => {
      await log(request);
      name = JSON.parse(seen.at(-1)!.body).Name;
      return HttpResponse.json({ Id: 11, Password: password }, { status: 201 });
    }),
    http.get("https://api.bunny.net/storagezone", async ({ request }) => {
      await log(request);
      return HttpResponse.json([
        { Id: 10, Name: "other", Password: "X" },
        { Id: 11, Name: name, Password: password },
      ]);
    }),
    http.post("https://api.bunny.net/pullzone", async ({ request }) => {
      await log(request);
      return HttpResponse.json({ Id: 22 });
    }),
    http.put("https://storage.bunnycdn.com/*", async ({ request }) => {
      await log(request);
      return new HttpResponse(null, { status: 201 });
    }),
    http.post(
      "https://api.bunny.net/pullzone/:id/purgeCache",
      async ({ request }) => {
        await log(request);
        return new HttpResponse(null, { status: 204 });
      },
    ),
  );
  return seen;
}

function setup(store?: object) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-site-"));
  const storeFile = path.join(dir, "site.json");
  if (store) writeFileSync(storeFile, JSON.stringify(store));
  return {
    site: bunnySite({ apiKey: "A", storeFile }),
    storeFile,
    stored: () => JSON.parse(readFileSync(storeFile, "utf8")),
  };
}

describe("bunnySite.publish", () => {
  it("makes the zones on first use, puts the files and purges the cache", async () => {
    const seen = fakeBunny();
    const { site, stored, storeFile } = setup();
    expect(siteUrl(storeFile)).toBeUndefined();
    const url = await site.publish({ "index.html": "<p>hi</p>" });
    const { zones } = stored();
    expect(zones).toEqual({
      storageZone: expect.any(String),
      pullZoneId: 22,
      host: `${zones.storageZone}.b-cdn.net`,
    }); // the password is not kept on disk
    expect(zones.storageZone).toMatch(/^karaoke-[0-9a-f]{12}$/);
    expect(url).toBe(`https://${zones.storageZone}.b-cdn.net/`);
    expect(siteUrl(storeFile)).toBe(url);
    expect(seen.map((s) => [s.call, s.key])).toEqual([
      ["POST api.bunny.net/storagezone", "A"],
      ["POST api.bunny.net/pullzone", "A"],
      ["GET api.bunny.net/storagezone", "A"],
      [`PUT storage.bunnycdn.com/${zones.storageZone}/index.html`, "P"],
      ["POST api.bunny.net/pullzone/22/purgeCache", "A"],
    ]);
    expect(JSON.parse(seen[1]!.body)).toEqual({
      Name: zones.storageZone,
      OriginType: 2,
      StorageZoneId: 11,
    });
    expect(seen[3]!.body).toBe("<p>hi</p>");
  });

  it("reuses the stored zones with the zone's current password", async () => {
    const seen = fakeBunny("NEW");
    const { site } = setup({
      zones: {
        storageZone: "z",
        password: "OLD", // a store from before the password was reset
        pullZoneId: 22,
        host: "z.b-cdn.net",
      },
    });
    expect(await site.publish({ "a/b.jpg": new Uint8Array([1]) })).toBe(
      "https://z.b-cdn.net/",
    );
    expect(seen.map((s) => [s.call, s.key])).toEqual([
      ["GET api.bunny.net/storagezone", "A"],
      ["PUT storage.bunnycdn.com/z/a/b.jpg", "NEW"],
      ["POST api.bunny.net/pullzone/22/purgeCache", "A"],
    ]);
  });

  it("skips a file put before unchanged, and purges nothing when nothing changed", async () => {
    const seen = fakeBunny();
    const { site } = setup();
    await site.publish({ "index.html": "a", "p.jpg": "x" });
    seen.length = 0;
    await site.publish({ "index.html": "b", "p.jpg": "x" });
    expect(seen.map((s) => s.call.replace(/karaoke-\w+/, "Z"))).toEqual([
      "GET api.bunny.net/storagezone",
      "PUT storage.bunnycdn.com/Z/index.html",
      "POST api.bunny.net/pullzone/22/purgeCache",
    ]);
    seen.length = 0;
    await site.publish({ "index.html": "b" });
    expect(seen).toEqual([]); // nothing to put: the password is not even asked for
  });

  it("fails on a refused request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    server.use(
      http.post("https://api.bunny.net/storagezone", () =>
        HttpResponse.json({ Message: "bad key" }, { status: 401 }),
      ),
    );
    const { site } = setup();
    await expect(site.publish({})).rejects.toThrow(/Bunny 401/);
  });
});
