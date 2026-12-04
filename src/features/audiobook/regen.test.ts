import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { VOICES } from "../../lib/tts/voice.ts";
import { audiobook } from "./index.ts";
import { picking, remaining } from "./offer.ts";

const BOOK = {
  folder: "Nobody - Not a real book",
  title: "Not a real book",
  author: "Nobody",
  chapters: [
    {
      title: "Розділ 1",
      text: "Перший розділ. ".repeat(500),
      level: 1,
    },
    { title: "Примітки", text: "нотатки ".repeat(400), level: 1 },
  ],
};

vi.mock("./offer.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./offer.ts")>()),
  remaining: vi.fn(async () => []),
}));
vi.mock("../../lib/jobs/jobs.ts", () => ({ startJob: vi.fn() }));

describe("/regen with a skipped track in the book", () => {
  it("states the real highest number and points to the card button", async () => {
    picking.pending = BOOK as never;
    vi.mocked(remaining).mockResolvedValue([]);
    const bot = {
      sendMessage: vi.fn(async () => ({ message_id: 1 })),
      answerCallbackQuery: vi.fn(async () => true),
      editMessageReplyMarkup: vi.fn(async () => true),
    };
    // a fully voiced book sets the book /regen works on
    await pressButton(
      audiobook.composer!,
      bot,
      `voice:${VOICES.find((v) => v.language === "uk")!.id}`,
    );
    bot.sendMessage.mockClear();
    const update = {
      update_id: 1,
      message: {
        message_id: 3,
        date: 0,
        chat: { id: 7, type: "private", first_name: "Owner" },
        from: { id: 7, is_bot: false, first_name: "Owner" },
        text: "/regen 9",
        entities: [{ type: "bot_command", offset: 0, length: 6 }],
      },
    } as unknown as Update;
    const ctx = new Context(update, bot as unknown as Api, {} as never);
    await audiobook.composer!.middleware()(ctx, async () => {});
    expect(bot.sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringMatching(/from 1 to 2[\s\S]*button on the book's card/),
      expect.anything(),
      undefined,
    );
  });
});
