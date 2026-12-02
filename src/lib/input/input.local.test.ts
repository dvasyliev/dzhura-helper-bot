import type { Context } from "grammy";
import { access, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLocalApi } from "../bot-api/local.ts";
import { download, tooBig } from "./input.ts";

afterEach(() => setLocalApi(false));

describe("on the local Bot API server", () => {
  it("reads the file the server saved and deletes it there", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "bot-api-")), "voice.ogg");
    await writeFile(file, "sound");
    const ctx = {
      getFile: async () => ({ file_path: file }),
    } as unknown as Context;
    expect((await download(ctx)).toString()).toBe("sound");
    await expect(access(file)).rejects.toThrow();
  });

  it("takes files over 20 MB", () => {
    const size = 40 * 1024 * 1024;
    expect(tooBig(size)).toBe(true);
    setLocalApi(true);
    expect(tooBig(size)).toBe(false);
  });
});
