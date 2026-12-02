import { GrammyError } from "grammy";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toCloud, toLocal } from "./mode.ts";

let file: string;
beforeEach(async () => {
  file = join(await mkdtemp(join(tmpdir(), "bot-api-")), "bot-api.json");
});
const state = async () => JSON.parse(await readFile(file, "utf8"));
const unauthorized = new GrammyError(
  "Call to 'logOut' failed!",
  { ok: false, error_code: 401, description: "Unauthorized" },
  "logOut",
  {},
);

describe("toLocal", () => {
  it("logs out of the cloud once and remembers it", async () => {
    const cloud = { logOut: vi.fn(async () => true as const) };
    await toLocal(cloud, file, () => 1000);
    await toLocal(cloud, file, () => 2000);
    expect(cloud.logOut).toHaveBeenCalledTimes(1);
    expect(await state()).toEqual({ mode: "local", loggedOutAt: 1000 });
  });

  it("takes a 401 as already logged out", async () => {
    const cloud = { logOut: vi.fn(async () => Promise.reject(unauthorized)) };
    await toLocal(cloud, file, () => 1000);
    expect((await state()).mode).toBe("local");
  });

  it("stops on any other error", async () => {
    const cloud = {
      logOut: vi.fn(async () => Promise.reject(new Error("down"))),
    };
    await expect(toLocal(cloud, file)).rejects.toThrow("down");
  });
});

describe("toCloud", () => {
  it("does nothing when the bot is on the cloud", async () => {
    const local = vi.fn();
    await toCloud(local, file);
    expect(local).not.toHaveBeenCalled();
  });

  it("logs out of the local server, stops it and waits out Telegram's 10 minutes", async () => {
    await writeFile(file, JSON.stringify({ mode: "local", loggedOutAt: 0 }));
    const api = { logOut: vi.fn(async () => true as const) };
    const stop = vi.fn();
    const wait = vi.fn(async () => {});
    await toCloud(
      async () => ({ api, stop }),
      file,
      () => 4 * 60_000,
      wait,
    );
    expect(api.logOut).toHaveBeenCalled();
    expect(stop).toHaveBeenCalled();
    expect(wait).toHaveBeenCalledWith(6 * 60_000);
    expect(await state()).toEqual({ mode: "cloud" });
  });

  it("does not wait when 10 minutes have passed", async () => {
    await writeFile(file, JSON.stringify({ mode: "local", loggedOutAt: 0 }));
    const wait = vi.fn(async () => {});
    await toCloud(
      async () => ({ api: { logOut: async () => true as const }, stop() {} }),
      file,
      () => 60 * 60_000,
      wait,
    );
    expect(wait).not.toHaveBeenCalled();
  });

  it("stays local when the local server refuses to log out", async () => {
    await writeFile(file, JSON.stringify({ mode: "local", loggedOutAt: 0 }));
    const stop = vi.fn();
    const api = { logOut: async () => Promise.reject(new Error("no")) };
    await expect(toCloud(async () => ({ api, stop }), file)).rejects.toThrow(
      "no",
    );
    expect(stop).toHaveBeenCalled();
    expect((await state()).mode).toBe("local");
  });
});
