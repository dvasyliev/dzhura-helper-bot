import { http, HttpResponse } from "msw";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { mockServer } from "../book/msw.testing.ts";
import { bunnyLinks, bunnyStream } from "./stream.ts";

const API = "https://video.bunnycdn.com/library/7";
const server = mockServer();

type Seen = { call: string; body: string; key: string | null };

/** A fake Bunny Stream API: a new collection is «c1», new videos «g1», «g2», ... */
function fakeBunny(opts: { uploadStatus?: number } = {}) {
  const seen: Seen[] = [];
  let videos = 0;
  const log = async (request: Request) =>
    seen.push({
      call: `${request.method} ${new URL(request.url).pathname}`,
      body: await request.text(),
      key: request.headers.get("accesskey"),
    });
  server.use(
    http.post(`${API}/collections`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ guid: "c1" });
    }),
    http.post(`${API}/videos`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ guid: `g${++videos}` });
    }),
    http.put(`${API}/videos/:id`, async ({ request }) => {
      await log(request);
      return HttpResponse.json(
        { success: true },
        { status: opts.uploadStatus ?? 200 },
      );
    }),
    http.delete(`${API}/videos/:id`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ success: true });
    }),
  );
  return seen;
}

function setup(store?: object) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-"));
  const storeFile = path.join(dir, "bunny.json");
  if (store) writeFileSync(storeFile, JSON.stringify(store));
  const file = path.join(dir, "video.mp4");
  writeFileSync(file, "fake video");
  const stream = bunnyStream({ libraryId: "7", apiKey: "K", storeFile });
  return {
    stream,
    file,
    storeFile,
    stored: () => JSON.parse(readFileSync(storeFile, "utf8")),
  };
}

describe("bunnyStream.publish", () => {
  it("creates the collection once, uploads into it and remembers the video", async () => {
    const seen = fakeBunny();
    const { stream, file, stored } = setup();
    expect(await stream.publish({ file, title: "T" })).toBe(
      "https://player.mediadelivery.net/play/7/g1",
    );
    await stream.publish({ file, title: "U" });
    expect(seen.map((s) => s.call)).toEqual([
      "POST /library/7/collections",
      "POST /library/7/videos",
      "PUT /library/7/videos/g1",
      "POST /library/7/videos",
      "PUT /library/7/videos/g2",
    ]);
    expect(seen.every((s) => s.key === "K")).toBe(true);
    expect(JSON.parse(seen[0]!.body)).toEqual({ name: "Karaoke" });
    expect(JSON.parse(seen[1]!.body)).toEqual({
      title: "T",
      collectionId: "c1",
    });
    expect(seen[2]!.body).toBe("fake video");
    expect(stored()).toEqual({
      libraryId: "7",
      collectionId: "c1",
      videos: { T: "g1", U: "g2" },
    });
  });

  it("replaces an earlier upload with the same title", async () => {
    const seen = fakeBunny();
    const { stream, file, stored } = setup({
      libraryId: "7",
      collectionId: "c1",
      videos: { T: "old" },
    });
    await stream.publish({ file, title: "T" });
    expect(seen.map((s) => s.call)).toEqual([
      "POST /library/7/videos",
      "PUT /library/7/videos/g1",
      "DELETE /library/7/videos/old",
    ]);
    expect(stored().videos).toEqual({ T: "g1" });
  });

  it("fails on a refused upload, deletes the empty video and keeps the store", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const seen = fakeBunny({ uploadStatus: 401 });
    const { stream, file, stored } = setup({
      libraryId: "7",
      collectionId: "c1",
      videos: {},
    });
    await expect(stream.publish({ file, title: "T" })).rejects.toThrow(
      /Bunny 401/,
    );
    expect(seen.at(-1)!.call).toBe("DELETE /library/7/videos/g1");
    expect(stored().videos).toEqual({});
  });
});

describe("bunnyLinks", () => {
  it("gives the play page of each upload by title, none without a store", () => {
    const { storeFile } = setup({
      libraryId: "7",
      collectionId: "c1",
      videos: { T: "g1" },
    });
    expect(bunnyLinks(storeFile)).toEqual({
      T: "https://player.mediadelivery.net/play/7/g1",
    });
    expect(bunnyLinks(path.join(tmpdir(), "missing-bunny.json"))).toEqual({});
  });
});
