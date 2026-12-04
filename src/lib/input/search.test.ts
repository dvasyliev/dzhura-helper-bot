import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetPendingForTests } from "../state/pending.ts";
import { bookSearch } from "./search.ts";

const FOLDER = "Josh Waitzkin - The Art of Learning";
const BOOK = {
  title: "The Art of Learning",
  author: "Josh Waitzkin",
  chapters: [{ title: "One", text: "The quick brown fox jumps." }],
  folder: FOLDER,
};

vi.mock("../shelf/shelf.ts", () => ({
  shelf: vi.fn(async () => [FOLDER]),
  MAX_FOUND: 5,
  loadBook: vi.fn(async () => BOOK),
}));

const from = { id: 7, is_bot: false, first_name: "Owner" };
const chat = { id: 7, type: "private" as const, first_name: "Owner" };

function fakeApi() {
  return {
    sendMessage: vi.fn(async () => ({ message_id: 1 })),
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  };
}

async function send(
  composer: ReturnType<typeof bookSearch>,
  api: ReturnType<typeof fakeApi>,
  update: Partial<Update>,
) {
  const ctx = new Context(
    { update_id: 1, ...update } as Update,
    api as unknown as Api,
    { id: 1, is_bot: true, first_name: "Bot", username: "bot" } as never,
  );
  await composer.middleware()(ctx, async () => {});
}

let file = "";
beforeEach(() => {
  file = join(tmpdir(), `search-${process.pid}-${Date.now()}.json`);
  resetPendingForTests(file);
});

const titleSearch = {
  message: { message_id: 1, date: 0, chat, from, text: "art of learning" },
};

const press = (data: string) => ({
  callback_query: {
    id: "q",
    chat_instance: "c",
    from,
    data,
    message: { message_id: 1, date: 0, chat, text: "" },
  },
});

describe("bookSearch", () => {
  it("keeps the offered books across a restart", async () => {
    const show = vi.fn();
    const composer = bookSearch(show);
    const api = fakeApi();
    await send(composer, api, titleSearch);
    expect(JSON.parse(readFileSync(file, "utf8")).found).toEqual([FOLDER]);
    resetPendingForTests(file);
    await send(composer, api, press("found:0"));
    expect(show).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ folder: FOLDER }),
    );
    expect(api.sendMessage).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("Send the book again"),
      expect.anything(),
    );
  });

  it("answers OK to a button whose book is gone", async () => {
    const show = vi.fn();
    const api = fakeApi();
    await send(bookSearch(show), api, press("found:9"));
    expect(show).not.toHaveBeenCalled();
    expect(api.sendMessage.mock.calls[0]).toContain(
      "📕 <b>OK</b>\nWrite the title or author differently, or send the EPUB or PDF.",
    );
  });

  it("shows a found book with every feature's actions, not only voicing", async () => {
    const show = vi.fn();
    const composer = bookSearch(show);
    const api = fakeApi();
    await send(composer, api, titleSearch);
    expect(api.sendMessage.mock.calls[0]).toContain(
      `❓ <b>«${FOLDER}»: this one?</b>`,
    );

    await send(composer, api, press("found:0"));
    expect(show).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "book", book: BOOK, folder: FOLDER }),
    );
  });
});
