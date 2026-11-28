import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { origin, withOrigin } from "../telegram/origin.ts";
import { cancelJob, queueKeyboard, queueText, startJob } from "./jobs.ts";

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
      "🕒 <b>In queue · 1st</b>\nkaraoke &lt;1&gt;",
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
      "🕒 <b>In queue · 2nd</b>\nthird",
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
        "🕒 <b>In queue · 1st</b>\nthird",
        expect.objectContaining({ reply_markup: expect.anything() }),
      ),
    );
    second.finish();
    await vi.waitFor(idle);
  });

  it("counts places as 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st", async () => {
    const { api, bot } = fakeApi();
    const first = gate();
    startJob(bot, "running", first.run, vi.fn());
    for (let i = 1; i <= 21; i++)
      startJob(bot, `job ${i}`, async () => {}, vi.fn());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(21));
    const places = api.sendMessage.mock.calls.map(
      (call) => (call as unknown[])[1] as string,
    );
    for (const [n, place] of [
      [1, "1st"],
      [2, "2nd"],
      [3, "3rd"],
      [4, "4th"],
      [11, "11th"],
      [12, "12th"],
      [13, "13th"],
      [21, "21st"],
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

    const keyboard = queueKeyboard().inline_keyboard;
    const id = keyboard[0]![0]!;
    expect(keyboard).toHaveLength(2);
    expect(id.text).toBe("✖️ Cancel 1");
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
        "🕒 <b>In queue · 1st</b>\nkept",
        expect.anything(),
      ),
    );
    expect(queueText()).toBe("🔄 first\n🕒 1. kept");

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
        queueKeyboard().inline_keyboard[0]![0]! as { callback_data: string }
      ).callback_data.replace("job:cancel:", ""),
    );
    // Ids are given in order, so the running job's id is the one before.
    expect(cancelJob(waitingId - 1)).toBe(false);
    first.finish();
    await vi.waitFor(idle);
  });

  it("keeps the queue going when a queue message can't be edited", async () => {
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
