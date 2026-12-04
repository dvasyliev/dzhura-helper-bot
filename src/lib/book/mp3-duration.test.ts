import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { mp3Seconds } from "./mp3-duration.ts";

const run = promisify(execFile);

describe("mp3Seconds", () => {
  it("gives the whole seconds of an mp3, ID3 tag included", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mp3-"));
    const file = join(dir, "a.mp3");
    await run("ffmpeg", [
      ...["-v", "error", "-f", "lavfi", "-i", "sine=d=2"],
      ...["-metadata", "title=T", file],
    ]);
    expect(await mp3Seconds(file)).toBe(2);
  });

  it("is undefined for a missing file", async () => {
    expect(await mp3Seconds("/nonexistent/a.mp3")).toBeUndefined();
  });
});
