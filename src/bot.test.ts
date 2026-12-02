import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(
  () => [] as { method: string; payload: Record<string, unknown> }[],
);

// A Telegram that answers every call and remembers it, so no request leaves the test.
vi.mock("grammy", async (importOriginal) => {
  const grammy = await importOriginal<typeof import("grammy")>();
  class FakeBot extends grammy.Bot {
    constructor(token: string) {
      super(token, {
        botInfo: {
          id: 1,
          is_bot: true,
          first_name: "B",
          username: "b",
        } as never,
      });
      this.api.config.use(async (_prev, method, payload) => {
        sent.push({ method, payload: payload as Record<string, unknown> });
        const result =
          method === "sendMessage"
            ? { message_id: 50, date: 0, chat: { id: 7, type: "private" } }
            : true;
        return { ok: true, result } as never;
      });
    }
  }
  return { ...grammy, Bot: FakeBot };
});

// A link that two features can use gets a card.
vi.mock("./card.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./card.ts")>()),
  routeText: async () => ({
    kind: "card",
    text: "card",
    keyboard: new (await import("grammy")).InlineKeyboard().text("A", "a"),
  }),
}));

const { createBot } = await import("./bot.ts");
const { setOwnerId } = await import("./lib/telegram/owner.ts");
const { ChatRecord } = await import("./lib/mirror/record.ts");
const { recordOutgoing } = await import("./lib/mirror/outgoing.ts");

describe("a card", () => {
  it("replies to the message with the link", async () => {
    setOwnerId(7);
    const bot = createBot("1:test", new Set());
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 33,
        date: 0,
        chat: { id: 7, type: "private", first_name: "O" },
        from: { id: 7, is_bot: false, first_name: "O" },
        text: "https://youtu.be/dQw4w9WgXcQ",
      },
    });
    const card = sent.find((s) => s.method === "sendMessage");
    expect(card?.payload["reply_parameters"]).toEqual({
      message_id: 33,
      chat_id: 7,
      allow_sending_without_reply: true,
    });
  });
});

describe("with a mirror", () => {
  it("records the owner's message and the bot's reply", async () => {
    setOwnerId(7);
    const dir = await mkdtemp(path.join(tmpdir(), "bot-mirror-"));
    const record = new ChatRecord(path.join(dir, "history.json"));
    const bot = createBot("1:test", new Set(), undefined, {
      record,
      outgoing: recordOutgoing(record, 7, () => {}),
    });
    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 34,
        date: 0,
        chat: { id: 7, type: "private", first_name: "O" },
        from: { id: 7, is_bot: false, first_name: "O" },
        text: "https://youtu.be/dQw4w9WgXcQ",
      },
    });
    await record.flush();
    expect(record.get(34)).toMatchObject({ from: "owner", via: "phone" });
    expect(record.get(50)).toMatchObject({ from: "bot", html: "card" });
    await rm(dir, { recursive: true, force: true });
  });
});
