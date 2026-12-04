import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tool } from "./lib/tools/tools.ts";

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

// A link gets a card; other text is left to the handlers.
vi.mock("./card.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./card.ts")>()),
  routeText: async (text: string) =>
    text.includes("youtu")
      ? {
          kind: "card",
          text: "card",
          keyboard: new (await import("grammy")).InlineKeyboard().text(
            "A",
            "a",
          ),
        }
      : undefined,
}));

const { createBot } = await import("./bot.ts");
const { audiobook } = await import("./features/audiobook/index.ts");
const { translate } = await import("./features/translate/index.ts");
const { setOwnerId } = await import("./lib/telegram/owner.ts");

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

function update(id: number, extra: Record<string, unknown>) {
  return {
    update_id: id,
    ...extra,
  } as never;
}

function press(data: string) {
  return update(2, {
    callback_query: {
      id: "c",
      chat_instance: "x",
      from: { id: 7, is_bot: false, first_name: "O" },
      data,
      message: {
        message_id: 5,
        date: 0,
        chat: { id: 7, type: "private", first_name: "O" },
      },
    },
  });
}

describe("the menu", () => {
  afterEach(() => vi.restoreAllMocks());

  it("answers a menu button with its hint and the unfinished lists, and never says «not ready»", async () => {
    setOwnerId(7);
    sent.length = 0;
    const lists = [
      vi.spyOn(audiobook, "open").mockResolvedValue(undefined),
      vi.spyOn(translate, "open").mockResolvedValue(undefined),
    ];
    const bot = createBot("1:test", new Set());
    await bot.handleUpdate(press("menu:books"));
    const texts = sent.map((s) => String(s.payload["text"]));
    expect(texts.some((t) => t.includes("EPUB or PDF"))).toBe(true);
    expect(texts.join("\n")).not.toContain("isn't ready yet");
    for (const list of lists) expect(list).toHaveBeenCalledOnce();
  });

  it("lists a missing program once, even when two features of the item need it", async () => {
    setOwnerId(7);
    sent.length = 0;
    const bot = createBot("1:test", new Set(["claude", "ffmpeg"]));
    await bot.handleUpdate(press("menu:summary"));
    const warning = String(
      sent.find((s) => s.method === "sendMessage")?.payload["text"],
    );
    expect(warning).toContain("Not installed on the Mac");
    expect(warning.match(/• claude:/g)).toHaveLength(1);
    expect(warning.match(/• ffmpeg:/g)).toHaveLength(1);
  });

  it("answers the button even for an unknown item", async () => {
    setOwnerId(7);
    sent.length = 0;
    const bot = createBot("1:test", new Set());
    await bot.handleUpdate(press("menu:nope"));
    expect(sent.map((s) => s.method)).toContain("answerCallbackQuery");
    expect(sent.map((s) => s.method)).not.toContain("sendMessage");
  });

  it("no longer has a command per feature", async () => {
    setOwnerId(7);
    sent.length = 0;
    const bot = createBot("1:test", new Set());
    await bot.handleUpdate(
      update(3, {
        message: {
          message_id: 6,
          date: 0,
          chat: { id: 7, type: "private", first_name: "O" },
          from: { id: 7, is_bot: false, first_name: "O" },
          text: "/audiobook",
          entities: [{ type: "bot_command", offset: 0, length: 10 }],
        },
      }),
    );
    const reply = sent.find((s) => s.method === "sendMessage");
    expect(String(reply?.payload["text"])).toContain("I don't know what to do");
  });
});

describe("without an owner", () => {
  afterEach(() => setOwnerId(7));

  it("binds by the code, then answers only the owner", async () => {
    const { createPairing } = await import("./lib/telegram/pairing.ts");
    setOwnerId(undefined);
    const pairing = createPairing();
    const bot = createBot("1:test", new Set(), undefined, {
      pairing,
      onBound: (id) => setOwnerId(id),
      onNewCode: () => {},
    });
    const say = (from: number, text: string) =>
      bot.handleUpdate(
        update(3, {
          message: {
            message_id: 1,
            date: 0,
            chat: { id: from, type: "private", first_name: "U" },
            from: { id: from, is_bot: false, first_name: "U" },
            text,
          },
        }),
      );
    sent.length = 0; // createBot also sets the commands
    await say(9, "/start WRONGONE");
    await say(9, "/menu");
    expect(sent).toEqual([]);
    await say(8, `/start ${pairing.code}`);
    expect(String(sent.at(-1)?.payload["text"])).toContain("Done");
    sent.length = 0;
    await say(9, "/menu");
    expect(sent).toEqual([]);
    await say(8, "/menu");
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe("a missing Python extra", () => {
  /** Presses `data` on a bot that lacks `tool`; returns the texts it sent. */
  async function pressWithout(tool: Tool, data: string): Promise<string[]> {
    const bot = createBot("1:test", new Set([tool]));
    await bot.handleUpdate(press(data));
    return sent
      .filter((s) => s.method === "sendMessage")
      .map((s) => String(s.payload["text"]));
  }

  const chat = { id: 7, type: "private", first_name: "O" };
  const from = { id: 7, is_bot: false, first_name: "O" };

  it("gives the hint for a sent PDF and starts no job", async () => {
    setOwnerId(7);
    sent.length = 0;
    const bot = createBot("1:test", new Set(["py-pdf"]));
    await bot.handleUpdate(
      update(3, {
        message: {
          message_id: 4,
          date: 0,
          chat,
          from,
          document: { file_id: "f", file_unique_id: "u", file_name: "a.pdf" },
        },
      }),
    );
    const methods = sent.map((s) => s.method);
    expect(methods).not.toContain("getFile");
    const messages = sent.filter((s) => s.method === "sendMessage");
    expect(messages).toHaveLength(1);
    expect(methods).not.toContain("sendDocument");
    expect(String(messages[0]?.payload["text"])).toContain(
      "uv sync --inexact --extra pdf",
    );
  });

  it("gives the hint for a karaoke press and starts no job", async () => {
    setOwnerId(7);
    sent.length = 0;
    const texts = await pressWithout("py-karaoke", "karaoke:open:dQw4w9WgXcQ");
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("py-karaoke");
    expect(texts[0]).toContain("I didn't start this");
  });

  it("gives the hint for a summary press and starts no job", async () => {
    setOwnerId(7);
    sent.length = 0;
    const texts = await pressWithout("py-summary", "summary:text:dQw4w9WgXcQ");
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("py-summary");
  });
});
