import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { origin, withOrigin } from "../telegram/origin.ts";
import {
  cancelJob,
  queueBusy,
  queueKeyboard,
  queueText,
  startJob,
  stopJob,
  stopKeyboard,
} from "./jobs.ts";
import { jobSignal, StoppedError } from "./stop.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

/** A fake bot API: each sent message gets the next id, from 100. */
function fakeApi() {
  let id = 100;
  const api = {
    sendMessage: vi.fn(async () => ({ message_id: id++ })),
    editMessageText: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
  };
  return { api, bot: api as unknown as Api };
}

/** A job that runs until `finish` is called. */
function gate() {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => (finish = resolve));
  const run = vi.fn(() => done);
  return { run, finish };
}

const idle = () => expect(queueText()).toContain("The queue is empty");

describe("startJob", () => {
  it("runs one job at a time, in the order they came, and the next after a failure", async () => {
    const { bot } = fakeApi();
    const first = gate();
    const order: string[] = [];
    const onError = vi.fn(async () => {});
    startJob(bot, "first", first.run, vi.fn());
    startJob(
      bot,
      "failing",
      async () => {
        order.push("failing");
        throw new Error("x");
      },
      onError,
    );
    startJob(bot, "last", async () => void order.push("last"), vi.fn());
    expect(first.run).toHaveBeenCalledOnce();
    expect(order).toEqual([]);

    first.finish();
    await vi.waitFor(idle);
    expect(order).toEqual(["failing", "last"]);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("replies to the origin with the place and a Cancel button, edits it as places change, and deletes it on start", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    const second = gate();
    startJob(bot, "first", first.run, vi.fn());
    expect(api.sendMessage).not.toHaveBeenCalled();
    withOrigin({ chatId: 7, messageId: 5 }, () =>
      startJob(bot, "karaoke <1>", second.run, vi.fn()),
    );
    startJob(bot, "third", async () => {}, vi.fn());

    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.sendMessage).toHaveBeenNthCalledWith(
      1,
      7,
      "🕒 <b>In queue · 2nd</b>\nkaraoke &lt;1&gt;",
      expect.objectContaining({
        parse_mode: "HTML",
        reply_parameters: {
          chat_id: 7,
          message_id: 5,
          allow_sending_without_reply: true,
        },
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "✖️ Cancel",
                callback_data: expect.stringMatching(/^job:cancel:\d+$/),
              },
            ],
          ],
        },
      }),
    );
    // Without an origin the message goes to the owner plainly.
    expect(api.sendMessage).toHaveBeenNthCalledWith(
      2,
      7,
      "🕒 <b>In queue · 3rd</b>\nthird",
      expect.not.objectContaining({ reply_parameters: expect.anything() }),
    );

    first.finish();
    await vi.waitFor(() => expect(second.run).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(api.deleteMessage).toHaveBeenCalledWith(7, 100),
    );
    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        101,
        "🕒 <b>In queue · 2nd</b>\nthird",
        expect.objectContaining({ reply_markup: expect.anything() }),
      ),
    );
    second.finish();
    await vi.waitFor(idle);
  });

  it("turns the message it is given into the «In queue» one, and leaves it to the job when it starts", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    const second = gate();
    startJob(bot, "first", first.run, vi.fn());
    startJob(bot, "second", second.run, vi.fn(), undefined, 42);

    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        42,
        "🕒 <b>In queue · 2nd</b>\nsecond",
        expect.objectContaining({ reply_markup: expect.anything() }),
      ),
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
    first.finish();
    await vi.waitFor(() => expect(second.run).toHaveBeenCalledOnce());
    expect(api.deleteMessage).not.toHaveBeenCalled();
    second.finish();
    await vi.waitFor(idle);
  });

  it("counts places from the running job as 2nd, 3rd, 4th, 11th, 12th, 13th, 21st", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    startJob(bot, "running", first.run, vi.fn());
    for (let i = 1; i <= 21; i++)
      startJob(bot, `job ${i}`, async () => {}, vi.fn());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(21));
    const places = api.sendMessage.mock.calls.map(
      (call) => (call as unknown[])[1] as string,
    );
    // The running job is 1st, so waiting job n is (n + 1)th.
    for (const [n, place] of [
      [1, "2nd"],
      [2, "3rd"],
      [3, "4th"],
      [10, "11th"],
      [11, "12th"],
      [12, "13th"],
      [20, "21st"],
    ] as const)
      expect(places[n - 1]).toContain(`In queue · ${place}</b>`);
    first.finish();
    await vi.waitFor(idle);
  });

  it("runs the job and its error handler with the origin of the update that started it, also when queued", async () => {
    const { bot } = fakeApi();
    const first = gate();
    const seen: unknown[] = [];
    const started = { chatId: 1, messageId: 7 };
    startJob(bot, "first", first.run, vi.fn());
    withOrigin(started, () =>
      startJob(
        bot,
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
    first.finish();
    await vi.waitFor(idle);
    expect(seen).toEqual([started, started]);
  });

  it("goes on to the next job when a job throws before its first await", async () => {
    const { bot } = fakeApi();
    const onError = vi.fn(async () => {});
    const next = vi.fn(async () => {});
    startJob(
      bot,
      "sync throw",
      () => {
        throw new Error("at once");
      },
      onError,
    );
    startJob(bot, "next", next, vi.fn());
    await vi.waitFor(idle);
    expect(onError).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });

  it("does not reply to an origin in another chat (a library card's button)", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    startJob(bot, "first", first.run, vi.fn());
    withOrigin({ chatId: -1001, messageId: 9 }, () =>
      startJob(bot, "from the card", async () => {}, vi.fn()),
    );
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    expect(api.sendMessage).toHaveBeenCalledWith(
      7,
      "🕒 <b>In queue · 2nd</b>\nfrom the card",
      expect.not.objectContaining({ reply_parameters: expect.anything() }),
    );
    first.finish();
    await vi.waitFor(idle);
  });
});

describe("stopJob", () => {
  it("aborts the running job: no onError, «Stopped» replies to its origin, and the next job starts", async () => {
    const { api, bot } = fakeApi();
    const onError = vi.fn(async () => {});
    const next = vi.fn(async () => {});
    let id: number | undefined;
    withOrigin({ chatId: 7, messageId: 5 }, () =>
      startJob(
        bot,
        "voicing <b>",
        () =>
          new Promise<void>((_, reject) => {
            const button = stopKeyboard()!.inline_keyboard[0]![0]!;
            expect(button.text).toBe("⏹ Stop");
            const data = "callback_data" in button ? button.callback_data : "";
            expect(data).toMatch(/^job:stop:\d+$/);
            id = Number(data.replace("job:stop:", ""));
            jobSignal()!.addEventListener("abort", () =>
              reject(new StoppedError()),
            );
          }),
        onError,
      ),
    );
    startJob(bot, "next", next, vi.fn());
    expect(stopJob(id! + 1)).toBe(false);
    expect(stopJob(id!)).toBe(true);
    await vi.waitFor(idle);
    expect(onError).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
    expect(api.sendMessage).toHaveBeenCalledWith(
      7,
      "⏹ Stopped: voicing &lt;b&gt;",
      expect.objectContaining({
        parse_mode: "HTML",
        reply_parameters: {
          chat_id: 7,
          message_id: 5,
          allow_sending_without_reply: true,
        },
      }),
    );
    expect(stopJob(id!)).toBe(false);
  });

  it("sends nothing more for a job that ends normally after its stop (it was done)", async () => {
    const { api, bot } = fakeApi();
    const onError = vi.fn(async () => {});
    const job = gate();
    let id: number | undefined;
    startJob(
      bot,
      "last step",
      () => {
        const button = stopKeyboard()!.inline_keyboard[0]![0]!;
        id = Number(
          ("callback_data" in button ? button.callback_data : "").replace(
            "job:stop:",
            "",
          ),
        );
        return job.run();
      },
      onError,
    );
    expect(stopJob(id!)).toBe(true);
    job.finish();
    await vi.waitFor(idle);
    expect(onError).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});

describe("stopKeyboard", () => {
  it("is undefined outside a job", () => {
    expect(stopKeyboard()).toBeUndefined();
  });
});

describe("cancelJob", () => {
  it("drops a waiting job, says so in its message, moves the others up and calls its onCancel", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    const cancelled = vi.fn();
    const onCancel = vi.fn(async () => {});
    const kept = vi.fn(async () => {});
    startJob(bot, "first", first.run, vi.fn());
    startJob(bot, "cancelled <x>", cancelled, vi.fn(), onCancel);
    startJob(bot, "kept", kept, vi.fn());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));

    expect(queueKeyboard().inline_keyboard).toEqual([
      [{ text: "✖️ Cancel", callback_data: "queue:pick" }],
    ]);
    const keyboard = queueKeyboard(true).inline_keyboard;
    const id = keyboard[0]![0]!;
    expect(keyboard.map((row) => row[0]!.text)).toEqual([
      "✖️ 2. cancelled <x>",
      "✖️ 3. kept",
      "⬅️ Back",
    ]);
    const jobId = Number(
      ("callback_data" in id ? id.callback_data : "").replace(
        "job:cancel:",
        "",
      ),
    );
    expect(cancelJob(jobId)).toBe(true);
    expect(cancelJob(jobId)).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();

    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        100,
        "✖️ <b>Cancelled</b>\ncancelled &lt;x&gt;",
        { parse_mode: "HTML" },
      ),
    );
    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        101,
        "🕒 <b>In queue · 2nd</b>\nkept",
        expect.anything(),
      ),
    );
    expect(queueText()).toBe("1. 🔄 first\n2. 🕒 kept");

    first.finish();
    await vi.waitFor(idle);
    expect(cancelled).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledOnce();
  });

  it("does not cancel the running job", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    startJob(bot, "first", first.run, vi.fn());
    startJob(bot, "second", async () => {}, vi.fn());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    const waitingId = Number(
      (
        queueKeyboard(true).inline_keyboard[0]![0]! as {
          callback_data: string;
        }
      ).callback_data.replace("job:cancel:", ""),
    );
    // Ids are given in order, so the running job's id is the one before.
    expect(cancelJob(waitingId - 1)).toBe(false);
    first.finish();
    await vi.waitFor(idle);
  });

  it("keeps the queue going when a queue message can't be deleted", async () => {
    const { api, bot } = fakeApi();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.deleteMessage.mockRejectedValueOnce(new Error("message gone"));
    const first = gate();
    const second = vi.fn(async () => {});
    startJob(bot, "first", first.run, vi.fn());
    startJob(bot, "second", second, vi.fn());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    first.finish();
    await vi.waitFor(idle);
    expect(second).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });
});

describe("queueText", () => {
  it("says the queue is empty when idle, with no buttons", () => {
    expect(queueText()).toBe("🕒 <b>The queue is empty</b>");
    expect(queueKeyboard().inline_keyboard).toEqual([]);
  });
});

describe("queueBusy", () => {
  it("is false with no jobs and true while one runs", async () => {
    const { bot } = fakeApi();
    expect(queueBusy()).toBe(false);
    const job = gate();
    startJob(bot, "busy", job.run, vi.fn());
    expect(queueBusy()).toBe(true);
    job.finish();
    await vi.waitFor(idle);
    expect(queueBusy()).toBe(false);
  });
});
