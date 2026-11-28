import { describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { withOrigin } from "../../lib/telegram/origin.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { VOICES } from "../../lib/tts/voice.ts";
import { audiobook } from "./index.ts";
import { picking, remaining } from "./offer.ts";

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
  const api = () => ({
    sendMessage: vi.fn(async () => ({ message_id: 1 })),
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  });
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
