import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { watchKaraoke } from "./karaoke.watch.ts";

async function songDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "karaoke-watch-"));
  await mkdir(join(dir, "S"));
  return dir;
}

describe("watchKaraoke", () => {
  it("calls back once after the version videos stop changing", async () => {
    const dir = await songDir();
    const onChange = vi.fn();
    const stop = watchKaraoke(onChange, dir, 300);
    await writeFile(join(dir, "S/S (Karaoke).mp4"), "x");
    await wait(50);
    await writeFile(join(dir, "S/S (Vocals).mp4"), "x");
    await wait(700);
    stop();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("ignores the files a karaoke is made from", async () => {
    const dir = await songDir();
    const onChange = vi.fn();
    const stop = watchKaraoke(onChange, dir, 100);
    await writeFile(join(dir, "S/clip.mp4"), "x");
    await writeFile(join(dir, "S/lyrics.json"), "[]");
    await wait(400);
    stop();
    expect(onChange).not.toHaveBeenCalled();
  });
});
