import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchDir } from "./watch.ts";

const SHOWN = /\.txt$/;

const dirs: string[] = [];
const stops: (() => void)[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dir-watch-"));
  dirs.push(dir);
  await mkdir(join(dir, "S"));
  return dir;
}

/**
 * Starts a watcher that afterEach stops, so a failed assertion leaves none running. Waits until macOS has
 * started it: a write right after the start can be lost when the machine is busy.
 */
async function watch(
  ...args: Parameters<typeof watchDir>
): Promise<() => void> {
  const stop = watchDir(...args);
  stops.push(stop);
  await wait(100);
  return stop;
}

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("watchDir", () => {
  it("calls back once with the changed files after a burst", async () => {
    const dir = await tempDir();
    const onChange = vi.fn();
    const stop = await watch(dir, SHOWN, onChange, 300);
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
    const stop = await watch(dir, SHOWN, onChange, 100);
    await writeFile(join(dir, "S/a.json"), "[]");
    await wait(400);
    stop();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("creates a missing folder and watches it", async () => {
    const dir = await tempDir();
    const missing = join(dir, "missing/deeper");
    const onChange = vi.fn();
    await expect(watch(missing, SHOWN, onChange, 100)).resolves.toBeTypeOf(
      "function",
    );
    expect(existsSync(missing)).toBe(true);
    await writeFile(join(missing, "a.txt"), "x");
    await wait(400);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("does not call after stop", async () => {
    const dir = await tempDir();
    const onChange = vi.fn();
    const stop = await watch(dir, SHOWN, onChange, 200);
    await writeFile(join(dir, "S/a.txt"), "x");
    await wait(50);
    stop();
    await wait(500);
    expect(onChange).not.toHaveBeenCalled();
  });
});
