import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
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

  it("probes an unchanged file once and a changed one again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mp3-"));
    const real = (await run("which", ["ffprobe"])).stdout.trim();
    const log = join(dir, "calls");
    const shim = join(dir, "ffprobe");
    await writeFile(
      shim,
      `#!/bin/sh\necho x >> "${log}"\nexec "${real}" "$@"\n`,
    );
    await chmod(shim, 0o755);
    vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
    const file = join(dir, "a.mp3");
    const make = (seconds: number) =>
      run("ffmpeg", [
        ...["-v", "error", "-y", "-f", "lavfi", "-i", `sine=d=${seconds}`],
        file,
      ]);
    const calls = async () =>
      (await readFile(log, "utf8").catch(() => "")).split("\n").length - 1;
    await make(2);
    expect(await mp3Seconds(file)).toBe(2);
    expect(await mp3Seconds(file)).toBe(2);
    expect(await calls()).toBe(1);
    await make(3);
    await utimes(file, new Date(), new Date(Date.now() + 5000));
    expect(await mp3Seconds(file)).toBe(3);
    expect(await calls()).toBe(2);
    vi.unstubAllEnvs();
  });
});
