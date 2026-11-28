import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { StoppedError, withJob } from "../jobs/stop.ts";
import { runPython } from "./python.ts";

/** A child that prints what the test writes to `stdout` and closes when killed. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn(() => {
      child.stdout.end();
      setImmediate(() => child.emit("close", null));
      return true;
    }),
  });
  return child;
}

const spawned: ReturnType<typeof fakeChild>[] = [];
vi.mock("node:child_process", () => ({
  spawn: vi.fn(() => {
    const child = fakeChild();
    spawned.push(child);
    return child;
  }),
}));

/** Reads the steps a fake script prints in a job with `signal`, calling `onLine` after each and keeping them in `lines`. */
function readSteps(
  signal: AbortSignal,
  lines: unknown[],
  onLine: () => unknown,
): Promise<void> {
  return withJob({ id: 1, signal }, async () => {
    for await (const line of runPython(
      "dzhura_helper_bot.karaoke.karaoke",
      {},
      { schema: z.object({ step: z.number() }) },
    )) {
      lines.push(line);
      await onLine();
    }
  });
}

describe("runPython in a stopped job", () => {
  it("kills its child and throws StoppedError", async () => {
    const controller = new AbortController();
    const lines: unknown[] = [];
    const read = readSteps(controller.signal, lines, () => controller.abort());
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0]!.stdout.write('{"step": 1}\n');
    await expect(read).rejects.toBeInstanceOf(StoppedError);
    expect(lines).toEqual([{ step: 1 }]);
    expect(spawned[0]!.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("does not start when the job is already stopped", async () => {
    const controller = new AbortController();
    controller.abort();
    const before = spawned.length;
    await expect(
      withJob({ id: 2, signal: controller.signal }, async () => {
        for await (const _line of runPython(
          "dzhura_helper_bot.karaoke.karaoke",
          {},
          { schema: z.object({}) },
        )) {
          // nothing runs
        }
      }),
    ).rejects.toBeInstanceOf(StoppedError);
    expect(spawned).toHaveLength(before);
  });

  it("returns normally when the job is stopped after its script exited", async () => {
    const controller = new AbortController();
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    const lines: unknown[] = [];
    const before = spawned.length;
    // The caller's last step (an upload) runs after the script's last line.
    const read = readSteps(controller.signal, lines, () => busy);
    await vi.waitFor(() => expect(spawned).toHaveLength(before + 1));
    const child = spawned.at(-1)!;
    child.stdout.end('{"step": 1}\n');
    child.emit("close", 0);
    await vi.waitFor(() => expect(lines).toEqual([{ step: 1 }]));
    controller.abort();
    release();
    await expect(read).resolves.toBeUndefined();
    expect(child.kill).not.toHaveBeenCalled();
  });
});
