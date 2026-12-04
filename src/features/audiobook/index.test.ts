import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { withOrigin } from "../../lib/telegram/origin.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { VOICES } from "../../lib/tts/voice.ts";
import { api } from "./api.testing.ts";
import { audiobook } from "./index.ts";
import { voiceBook } from "./deliver.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { isVoiced } from "../../lib/tts/voice.ts";
import { remaining } from "./offer.ts";
import { resetPendingForTests, setPending } from "../../lib/state/pending.ts";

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

beforeEach(() => {
  resetPendingForTests(
    join(tmpdir(), `audiobook-${process.pid}-${Date.now()}.json`),
  );
});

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

/** Makes the next startJob wait; the returned function runs the job. */
const hang = () => {
  let release = () => {};
  vi.mocked(startJob).mockImplementationOnce(((
    _api: unknown,
    _name: string,
    job: () => Promise<void>,
  ) => {
    void new Promise<void>((resolve) => (release = resolve)).then(job);
  }) as never);
  return () => release();
};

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

  it("a voice press starts the whole rest of the book, however many chapters", async () => {
    setPending("picking", { folder: book.folder });
    vi.mocked(remaining).mockResolvedValue(todo(12));
    vi.mocked(startJob).mockClear();
    vi.mocked(voiceBook).mockClear();
    const bot = api();
    await withOrigin(origin, () =>
      pressButton(audiobook.composer!, bot, `voice:${VOICES[0]!.id}`),
    );
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(vi.mocked(voiceBook).mock.calls[0]![4]).toHaveLength(12);
    const texts = (bot.sendMessage.mock.calls as unknown[][]).map((c) =>
      String(c[1]),
    );
    expect(texts.some((t) => t.includes("How many chapters"))).toBe(false);
  });

  it("a voice press on a fully voiced book says it is already voiced and starts no job", async () => {
    setPending("picking", { folder: book.folder });
    vi.mocked(remaining).mockResolvedValue([]);
    vi.mocked(startJob).mockClear();
    const bot = api();
    await withOrigin(origin, () =>
      pressButton(audiobook.composer!, bot, `voice:${VOICES[0]!.id}`),
    );
    expect(startJob).not.toHaveBeenCalled();
    expect(bot.sendMessage).toHaveBeenCalledWith(
      -1001,
      expect.stringContaining("already voiced"),
      expect.anything(),
      undefined,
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
    const release = hang();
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

type Markup = { reply_markup?: { inline_keyboard: { text: string }[][] } };

describe("job buttons show ⏳ and never start a second job", () => {
  const key = folderKey("Nobody - Not a real book");
  const ukVoice = VOICES.find((v) => v.language === "uk")!;
  /** The message the button is under, with that one button. */
  const under = (text: string, data: string) => ({
    reply_markup: { inline_keyboard: [[{ text, callback_data: data }]] },
  });
  const calls = (fn: unknown) =>
    (fn as { mock: { calls: unknown[][] } }).mock.calls;
  const edited = (bot: ReturnType<typeof api>) =>
    calls(bot.editMessageReplyMarkup).map((c) =>
      (c[2] as Markup).reply_markup?.inline_keyboard.flat().map((b) => b.text),
    );
  const pressTwice = (
    bot: ReturnType<typeof api>,
    data: string,
    label: string,
  ) => {
    const press = () =>
      pressButton(audiobook.composer!, bot, data, under(label, data));
    return Promise.all([press(), press()]);
  };
  const toasts = (bot: ReturnType<typeof api>) =>
    calls(bot.answerCallbackQuery).map(
      (c) => (c[1] as { text?: string })?.text,
    );
  const questions = (bot: ReturnType<typeof api>) =>
    bot.sendMessage.mock.calls.length;

  it("voice-extra: shows ⏳ and sends one question on a double tap", async () => {
    const bot = api();
    await pressTwice(bot, `voice-extra:${key}`, "📑 Voice notes and index too");
    expect(questions(bot)).toBe(1);
    expect(toasts(bot)).toContain("Already voicing");
    expect(edited(bot)).toEqual([["⏳ Notes and index"]]);
  });

  it("voice-extra-voice: shows ⏳ on the chosen voice", async () => {
    vi.mocked(voiceBook).mockClear();
    const bot = api();
    const data = `voice-extra-voice:${key}:${ukVoice.id}`;
    await pressButton(audiobook.composer!, bot, data, under("Voice", data));
    expect(edited(bot)).toEqual([[expect.stringMatching(/^⏳ /)]]);
    expect(voiceBook).toHaveBeenCalledTimes(1);
  });

  it("voice-extra-voice: a second press while the job waits starts nothing", async () => {
    vi.mocked(startJob).mockClear();
    const release = hang();
    const bot = api();
    const data = `voice-extra-voice:${key}:${ukVoice.id}`;
    await pressButton(audiobook.composer!, bot, data);
    await pressButton(audiobook.composer!, bot, data);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(toasts(bot)).toContain("Already voicing");
    // the ⏳ button answers the same while the job runs, and clears itself after
    await pressButton(audiobook.composer!, bot, `voice-extra-busy:${key}`);
    expect(toasts(bot).filter((t) => t === "Already voicing")).toHaveLength(2);
    release();
    await vi.waitFor(async () => {
      bot.editMessageReplyMarkup.mockClear();
      await pressButton(audiobook.composer!, bot, `voice-extra-busy:${key}`);
      expect(bot.editMessageReplyMarkup).toHaveBeenCalledTimes(1);
    });
  });

  it("clears the extra-job guard when the queued job is cancelled", async () => {
    vi.mocked(voiceBook).mockClear();
    vi.mocked(startJob).mockImplementationOnce(
      ((
        _api: unknown,
        _name: string,
        _job: unknown,
        _onError: unknown,
        onCancel: () => Promise<void>,
      ) => void onCancel()) as never,
    );
    const bot = api();
    const data = `voice-extra-voice:${key}:${ukVoice.id}`;
    await pressButton(audiobook.composer!, bot, data);
    await pressButton(audiobook.composer!, bot, data);
    expect(voiceBook).toHaveBeenCalledTimes(1);
  });

  it("clears the extra-job guard on an early return", async () => {
    vi.mocked(voiceBook).mockClear();
    vi.mocked(isVoiced).mockResolvedValueOnce(true);
    const bot = api();
    const data = `voice-extra-voice:${key}:${ukVoice.id}`;
    await pressButton(audiobook.composer!, bot, data);
    expect(voiceBook).not.toHaveBeenCalled();
    await pressButton(audiobook.composer!, bot, data);
    expect(voiceBook).toHaveBeenCalledTimes(1);
  });

  it("voice: shows ⏳ on the pressed voice button", async () => {
    vi.mocked(remaining).mockResolvedValue([
      { index: 0, name: "1", text: "x", title: "1" },
    ]);
    const bot = api();
    setPending("picking", { folder: "Nobody - Not a real book" });
    const data = `voice:${ukVoice.id}`;
    await pressButton(audiobook.composer!, bot, data, under("Voice", data));
    expect(edited(bot)).toEqual([[expect.stringMatching(/^⏳ /)]]);
  });

  it("voice: a double press starts one job and answers Already voicing", async () => {
    vi.mocked(remaining).mockResolvedValue([
      { index: 0, name: "1", text: "x", title: "1" },
    ]);
    vi.mocked(startJob).mockClear();
    const release = hang();
    const bot = api();
    setPending("picking", { folder: "Nobody - Not a real book" });
    const press = () =>
      pressButton(audiobook.composer!, bot, `voice:${ukVoice.id}`);
    await Promise.all([press(), press()]);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(toasts(bot)).toContain("Already voicing");
    release();
    await vi.waitFor(() => expect(voiceBook).toHaveBeenCalled());
  });

  it("voice-book: shows ⏳ and asks once on a double tap", async () => {
    vi.mocked(remaining).mockResolvedValue([]);
    const bot = api();
    await pressTwice(bot, `voice-book:${key}`, "🎧 Voice");
    expect(questions(bot)).toBe(1);
    expect(toasts(bot)).toContain("Already voicing");
    expect(edited(bot)).toEqual([["⏳ Voice"]]);
  });

  it("voice-book: while the book is voiced a press asks nothing and the ⏳ says so", async () => {
    vi.mocked(remaining).mockResolvedValue(
      Array.from({ length: 3 }, (_, index) => ({
        index,
        name: `${index + 1}`,
        text: "x",
        title: `${index + 1}`,
      })),
    );
    vi.mocked(voiceBook).mockClear();
    vi.mocked(startJob).mockClear();
    const release = hang();
    const bot = api();
    setPending("picking", { folder: "Nobody - Not a real book" });
    await pressButton(audiobook.composer!, bot, `voice:${ukVoice.id}`);
    const sent = questions(bot);
    await pressButton(audiobook.composer!, bot, `voice-book:${key}`);
    await pressButton(audiobook.composer!, bot, `voice-book-busy:${key}`);
    expect(questions(bot)).toBe(sent);
    expect(toasts(bot).filter((t) => t === "Already voicing")).toHaveLength(2);
    // a second voice choice for the same book starts no second job
    setPending("picking", { folder: "Nobody - Not a real book" });
    await pressButton(audiobook.composer!, bot, `voice:${ukVoice.id}`);
    expect(startJob).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() => expect(voiceBook).toHaveBeenCalledTimes(1));
  });
});
