import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { watchDir } from "./watch.ts";

const SHOWN = /\.txt$/;

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dir-watch-"));
  await mkdir(join(dir, "S"));
  return dir;
}

describe("watchDir", () => {
  it("calls back once with the changed files after a burst", async () => {
    const dir = await tempDir();
    const onChange = vi.fn();
    const stop = watchDir(dir, SHOWN, onChange, 300);
    await writeFile(join(dir, "S/a.txt"), "x");
    await wait(50);
    await writeFile(join(dir, "S/b.txt"), "x");
    await wait(700);
    stop();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toEqual(
      new Set(["S/a.txt", "S/b.txt"]),
    );
  });

  it("ignores files not matching the filter", async () => {
    const dir = await tempDir();
    const onChange = vi.fn();
    const stop = watchDir(dir, SHOWN, onChange, 100);
    await writeFile(join(dir, "S/a.json"), "[]");
    await wait(400);
    stop();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not call after stop", async () => {
    const dir = await tempDir();
    const onChange = vi.fn();
    const stop = watchDir(dir, SHOWN, onChange, 200);
    await writeFile(join(dir, "S/a.txt"), "x");
    await wait(50);
    stop();
    await wait(500);
    expect(onChange).not.toHaveBeenCalled();
  });
});
