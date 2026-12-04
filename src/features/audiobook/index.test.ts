import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { withOrigin } from "../../lib/telegram/origin.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { VOICES } from "../../lib/tts/voice.ts";
import { audiobook } from "./index.ts";
import { voiceBook } from "./deliver.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { isVoiced } from "../../lib/tts/voice.ts";
import { picking, remaining } from "./offer.ts";

const TAIL_BOOK = {
  title: "Not a real book",
  author: "Nobody",
  chapters: [
    {
      title: "Розділ 1",
      text: "Це текст книги українською мовою. ".repeat(230),
      level: 1,
    },
    { title: "Примітки", text: "нотатки ".repeat(400), level: 1 },
  ],
};

vi.mock("../../lib/tts/voice.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/tts/voice.ts")>()),
  isVoiced: vi.fn(async () => false),
}));
vi.mock("../../lib/shelf/shelf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/shelf/shelf.ts")>()),
  shelf: vi.fn(async () => ["Nobody - Not a real book"]),
  tryLoadBook: vi.fn(async (folder: string) => ({ ...TAIL_BOOK, folder })),
}));

vi.mock("./offer.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./offer.ts")>()),
  remaining: vi.fn(),
}));
vi.mock("./deliver.ts", () => ({
  audiobookName: () => "Audiobook",
  voiceBook: vi.fn(async () => {}),
}));
vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn((_api: unknown, _name: string, job: () => Promise<void>) =>
    job(),
  ),
}));

const input = (language: "en" | "ru" | "uk") => ({
  kind: "book" as const,
  folder: "Nobody - Not a real book",
  language,
  book: {
    title: "Not a real book",
    author: "Nobody",
    chapters: [{ title: "1", text: "x" }],
  },
});

describe("audiobook.actions", () => {
  it("offers voicing for an English or Ukrainian book, with the voices as its question", async () => {
    for (const language of ["en", "uk"] as const) {
      const actions = await audiobook.actions?.(input(language));
      expect(actions?.buttons).toEqual([
        {
          text: "🎧 Voice",
          data: `voice-book:${folderKey("Nobody - Not a real book")}`,
        },
      ]);
      expect(actions?.ask).toBeTypeOf("function");
    }
  });

  it("adds a button for the skipped notes and index when the book has them", async () => {
    const actions = await audiobook.actions?.({
      ...input("uk"),
      book: TAIL_BOOK,
    } as never);
    expect(actions?.buttons).toEqual([
      expect.objectContaining({ text: "🎧 Voice" }),
      {
        text: "📑 Voice notes and index too",
        data: `voice-extra:${folderKey("Nobody - Not a real book")}`,
      },
    ]);
  });

  it("offers nothing for a Russian book or a YouTube link", async () => {
    expect(await audiobook.actions?.(input("ru"))).toBeUndefined();
    expect(
      await audiobook.actions?.({ kind: "youtube", id: "dQw4w9WgXcQ" }),
    ).toBeUndefined();
  });
});

const api = () => ({
  sendMessage: vi.fn(async () => ({ message_id: 1 })),
  answerCallbackQuery: vi.fn(async () => true),
  editMessageReplyMarkup: vi.fn(async () => true),
});

describe("audiobook questions after a button", () => {
  const book = {
    folder: "Nobody - Not a real book",
    title: "Not a real book",
    author: "Nobody",
    chapters: Array.from({ length: 10 }, (_, i) => ({
      title: `Chapter ${i + 1}`,
      text: "x".repeat(5000),
    })),
  };
  const todo = (n: number) =>
    Array.from({ length: n }, (_, index) => ({
      index,
      name: `${index + 1}`,
      text: "x",
      title: `${index + 1}`,
    }));
  /** The owner's book, message 2 in the chat where the button is pressed. */
  const origin = { chatId: -1001, messageId: 2 };
  const reply = {
    reply_parameters: expect.objectContaining({ message_id: 2 }),
  };

  it("«How many chapters?» replies to the owner's book", async () => {
    picking.pending = book;
    vi.mocked(remaining).mockResolvedValue(todo(10));
    const bot = api();
    await withOrigin(origin, () =>
      pressButton(audiobook.composer!, bot, `voice:${VOICES[0]!.id}`),
    );
    expect(bot.sendMessage).toHaveBeenCalledWith(
      -1001,
      expect.stringContaining("How many chapters"),
      expect.objectContaining(reply),
      undefined,
    );
  });

  it("«Voice more?» replies to the owner's book", async () => {
    picking.pending = book;
    vi.mocked(remaining).mockResolvedValue(todo(3));
    const bot = api();
    await withOrigin(origin, () =>
      pressButton(audiobook.composer!, bot, `voice:${VOICES[0]!.id}`),
    );
    await vi.waitFor(() =>
      expect(bot.sendMessage).toHaveBeenCalledWith(
        -1001,
        expect.stringContaining("Voice more"),
        expect.objectContaining(reply),
      ),
    );
  });
});

describe("audiobook extra tracks", () => {
  const key = folderKey("Nobody - Not a real book");
  const ukVoice = VOICES.find((v) => v.language === "uk")!;

  it("asks the voice with one button per voice of the language", async () => {
    const bot = api();
    await pressButton(audiobook.composer!, bot, `voice-extra:${key}`);
    const markup = (
      bot.sendMessage.mock.calls[0] as unknown as [
        number,
        string,
        { reply_markup: { inline_keyboard: { callback_data: string }[][] } },
      ]
    )[2].reply_markup;
    const data = markup.inline_keyboard.flat().map((b) => b.callback_data);
    expect(data).toEqual(
      VOICES.filter((v) => v.language === "uk").map(
        (v) => `voice-extra-voice:${key}:${v.id}`,
      ),
    );
  });

  it("voices only the skipped tracks the voice has not voiced", async () => {
    vi.mocked(voiceBook).mockClear();
    const bot = api();
    await pressButton(
      audiobook.composer!,
      bot,
      `voice-extra-voice:${key}:${ukVoice.id}`,
    );
    const call = vi.mocked(voiceBook).mock.calls[0]!;
    expect(call[4].map((c) => c.skipped)).toEqual([true]);
    expect(call[5]).toBe("new");
    expect(call[6]).toEqual({ done: 0, total: 1 });
  });

  it("says so when every skipped track is voiced", async () => {
    vi.mocked(voiceBook).mockClear();
    vi.mocked(isVoiced).mockResolvedValueOnce(true);
    const bot = api();
    await pressButton(
      audiobook.composer!,
      bot,
      `voice-extra-voice:${key}:${ukVoice.id}`,
    );
    expect(voiceBook).not.toHaveBeenCalled();
    expect(bot.answerCallbackQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: "Already voiced" }),
      undefined,
    );
  });

  it("does not start a second job on a double tap", async () => {
    vi.mocked(voiceBook).mockClear();
    vi.mocked(startJob).mockClear();
    let release = () => {};
    vi.mocked(startJob).mockImplementationOnce(((
      _api: unknown,
      _name: string,
      job: () => Promise<void>,
    ) => {
      void new Promise<void>((resolve) => (release = resolve)).then(job);
    }) as never);
    const bot = api();
    const press = () =>
      pressButton(
        audiobook.composer!,
        bot,
        `voice-extra-voice:${key}:${ukVoice.id}`,
      );
    await Promise.all([press(), press()]);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(bot.answerCallbackQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: "Already voicing" }),
      undefined,
    );
    release();
    await vi.waitFor(() => expect(voiceBook).toHaveBeenCalledTimes(1));
    // the guard is cleared once the job ends
    await vi.waitFor(async () => {
      await press();
      expect(voiceBook).toHaveBeenCalledTimes(2);
    });
  });
});

describe("typed chapter numbers with a skipped track in the middle", () => {
  const body = "Це текст книги українською мовою. ".repeat(230);
  const book = {
    folder: "Nobody - Not a real book",
    title: "Not a real book",
    author: "Nobody",
    chapters: [
      { title: "Розділ 1", text: body, level: 1 },
      { title: "Розділ 2", text: body, level: 1 },
      { title: "Примітки", text: "нотатки ".repeat(400), level: 1 },
      { title: "Розділ 3", text: body, level: 1 },
    ],
  };

  it("states the real highest number and points to the card button", async () => {
    picking.choosing = {
      book,
      voice: VOICES.find((v) => v.language === "uk")!,
    } as never;
    const bot = api();
    const update = {
      update_id: 1,
      message: {
        message_id: 3,
        date: 0,
        chat: { id: 7, type: "private", first_name: "Owner" },
        from: { id: 7, is_bot: false, first_name: "Owner" },
        text: "9",
      },
    } as unknown as Update;
    const ctx = new Context(update, bot as unknown as Api, {} as never);
    await audiobook.composer!.middleware()(ctx, async () => {});
    expect(bot.sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringMatching(/from 1 to 4[\s\S]*button on the book's card/),
      expect.anything(),
      undefined,
    );
    picking.choosing = undefined;
  });
});
