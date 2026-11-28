import { describe, expect, it, vi } from "vitest";
import { origin, withOrigin } from "../telegram/origin.ts";
import { busyWith, startJob } from "./jobs.ts";

describe("startJob", () => {
  it("runs one job at a time and frees the slot when it ends, even on error", async () => {
    let finish!: () => void;
    const first = new Promise<void>((resolve) => (finish = resolve));
    expect(startJob("book", () => first, vi.fn())).toBe(true);
    expect(busyWith()).toBe("book");
    expect(startJob("karaoke", async () => {}, vi.fn())).toBe(false);

    finish();
    await vi.waitFor(() => expect(busyWith()).toBeUndefined());

    const onError = vi.fn(async () => {});
    expect(
      startJob("failure", () => Promise.reject(new Error("x")), onError),
    ).toBe(true);
    await vi.waitFor(() => expect(busyWith()).toBeUndefined());
    expect(onError).toHaveBeenCalledOnce();
  });

  it("runs the job and its error handler with the origin of the update that started it", async () => {
    const seen: unknown[] = [];
    const started = { chatId: 1, messageId: 7 };
    withOrigin(started, () =>
      startJob(
        "origin",
        async () => {
          seen.push(origin());
          throw new Error("x");
        },
        async () => {
          seen.push(origin());
        },
      ),
    );
    await vi.waitFor(() => expect(busyWith()).toBeUndefined());
    expect(seen).toEqual([started, started]);
  });
});
