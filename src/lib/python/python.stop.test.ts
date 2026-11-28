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

describe("runPython in a stopped job", () => {
  it("kills its child and throws StoppedError", async () => {
    const controller = new AbortController();
    const lines: unknown[] = [];
    const read = withJob({ id: 1, signal: controller.signal }, async () => {
      for await (const line of runPython(
        "dzhura_helper_bot.karaoke.karaoke",
        {},
        { schema: z.object({ step: z.number() }) },
      )) {
        lines.push(line);
        controller.abort();
      }
    });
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
});
