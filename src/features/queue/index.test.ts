import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";
import {
  jobSignal,
  startJob,
  stopKeyboard,
  queueText,
} from "../../lib/jobs/jobs.ts";
import { queue } from "./index.ts";

vi.mock("../../lib/telegram/owner.ts", () => ({ ownerId: () => 7 }));

/** A bot on `queue` whose API calls are recorded instead of sent. */
function setup() {
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  let id = 100;
  const bot = new Bot("1:t", {
    botInfo: {
      id: 1,
      is_bot: true,
      first_name: "b",
      username: "b",
    } as Bot["botInfo"],
  });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: { message_id: id++ } } as never;
  });
  bot.use(queue);
  const api = bot.api as unknown as Api;
  return { bot, calls, api };
}

const press = (data: string, text: string) => ({
  update_id: 1,
  callback_query: {
    id: "c",
    chat_instance: "i",
    from: { id: 7, is_bot: false, first_name: "o" },
    data,
    message: {
      message_id: 5,
      date: 0,
      chat: { id: 7, type: "private" as const, first_name: "o" },
      text,
    },
  },
});

const queueCommand = {
  update_id: 1,
  message: {
    message_id: 1,
    date: 0,
    chat: { id: 7, type: "private" as const, first_name: "o" },
    from: { id: 7, is_bot: false, first_name: "o" },
    text: "/queue",
    entities: [{ type: "bot_command" as const, offset: 0, length: 6 }],
  },
};

const idle = () => vi.waitFor(() => expect(queueText()).toContain("empty"));

const answers = (
  calls: { method: string; payload: Record<string, unknown> }[],
) =>
  calls
    .filter((c) => c.method === "answerCallbackQuery")
    .map((c) => c.payload.text);

describe("queue unit", () => {
  it("/queue replies with the numbered list and one Cancel button", async () => {
    const { bot, calls, api } = setup();
    let finish!: () => void;
    startJob(
      api,
      "running",
      () => new Promise<void>((r) => (finish = r)),
      vi.fn(),
    );
    startJob(api, "waiting", async () => {}, vi.fn());
    await bot.handleUpdate(queueCommand);
    const reply = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    expect(reply.payload.text).toBe("1. 🔄 running\n2. 🕒 waiting");
    expect(reply.payload.reply_markup).toEqual({
      inline_keyboard: [[{ text: "✖️ Cancel", callback_data: "queue:pick" }]],
    });
    finish();
    await idle();
  });

  it("/queue says the queue is empty when nothing runs", async () => {
    const { bot, calls } = setup();
    await bot.handleUpdate(queueCommand);
    const reply = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    expect(reply.payload.text).toContain("The queue is empty");
  });

  it("cancel answers, and refreshes a /queue message", async () => {
    const { bot, calls, api } = setup();
    let finish!: () => void;
    startJob(
      api,
      "busy",
      () => new Promise<void>((r) => (finish = r)),
      vi.fn(),
    );
    startJob(api, "to cancel", async () => {}, vi.fn());
    const shown = "1. 🔄 busy\n2. 🕒 to cancel";
    await bot.handleUpdate(press("queue:pick", shown));
    const menu = calls.find((c) => c.method === "editMessageReplyMarkup")!;
    const rows = (
      menu.payload.reply_markup as {
        inline_keyboard: { text: string; callback_data: string }[][];
      }
    ).inline_keyboard;
    expect(rows.map((row) => row[0]!.text)).toEqual([
      "✖️ 2. to cancel",
      "⬅️ Back",
    ]);
    const id = /job:cancel:(\d+)/.exec(rows[0]![0]!.callback_data)![1]!;

    calls.length = 0;
    await bot.handleUpdate(press("queue:back", shown));
    expect(
      calls.find((c) => c.method === "editMessageReplyMarkup")!.payload
        .reply_markup,
    ).toEqual({
      inline_keyboard: [[{ text: "✖️ Cancel", callback_data: "queue:pick" }]],
    });

    calls.length = 0;
    await bot.handleUpdate(press(`job:cancel:${id}`, shown));
    expect(answers(calls)).toEqual(["Cancelled"]);
    const refresh = calls.find(
      (c) => c.method === "editMessageText" && c.payload.message_id === 5,
    )!;
    expect(refresh.payload.text).toBe("1. 🔄 busy");
    expect(refresh.payload.reply_markup).toEqual({ inline_keyboard: [] });
    calls.length = 0;
    await bot.handleUpdate(press(`job:cancel:${id}`, "1. 🔄 busy"));
    expect(answers(calls)).toEqual(["Already finished"]);
    finish();
    await idle();
  });

  it("stop says «Stopping…» for a running job and «Already finished» otherwise", async () => {
    const { bot, calls, api } = setup();
    let data = "";
    startJob(
      api,
      "long",
      () => {
        data = JSON.stringify(stopKeyboard());
        const signal = jobSignal()!;
        return new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
      vi.fn(),
    );
    const id = /job:stop:(\d+)/.exec(data)![1]!;
    await bot.handleUpdate(press(`job:stop:${id}`, "x"));
    expect(answers(calls)).toEqual(["Stopping…"]);
    calls.length = 0;
    await bot.handleUpdate(press("job:stop:999", "x"));
    expect(answers(calls)).toEqual(["Already finished"]);
    await idle();
  });
});
