import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Context } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isFromApp, markFromApp, recordIncoming } from "./incoming.ts";
import { ChatRecord } from "./record.ts";

const OWNER = 42;
const LIBRARY = -1001;

let dir: string;
let record: ChatRecord;
let next: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "incoming-"));
  record = new ChatRecord(path.join(dir, "history.json"));
  next = vi.fn<() => Promise<void>>(async () => {});
});

afterEach(async () => {
  await record.flush();
  await rm(dir, { recursive: true, force: true });
});

function receive(update: object) {
  return recordIncoming(record)({ update } as Context, next);
}

const message = (extra: object, chatId = OWNER, type = "private") => ({
  message_id: 5,
  date: 1700,
  chat: { id: chatId, type },
  from: { id: OWNER, is_bot: false, first_name: "O" },
  ...extra,
});

describe("recordIncoming", () => {
  it("an owner text message is recorded as owner/phone and next() runs", async () => {
    await receive({ update_id: 1, message: message({ text: "hi" }) });
    expect(record.get(5)).toEqual({
      id: 5,
      date: 1700,
      from: "owner",
      via: "phone",
      text: "hi",
    });
    expect(next).toHaveBeenCalledOnce();
  });

  it("an edited_message patches the text", async () => {
    await receive({ update_id: 1, message: message({ text: "hi" }) });
    await receive({
      update_id: 2,
      edited_message: message({ text: "hello" }),
    });
    expect(record.get(5)).toMatchObject({ text: "hello", edited: true });
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("a document is recorded with its file name, its caption and no path", async () => {
    await receive({
      update_id: 1,
      message: message({
        caption: "the book",
        document: { file_id: "d", file_name: "book.epub" },
      }),
    });
    expect(record.get(5)).toMatchObject({
      text: "the book",
      files: [{ path: "", name: "book.epub", kind: "document" }],
    });
  });

  it("a voice message is recorded as an audio file", async () => {
    await receive({
      update_id: 1,
      message: message({ voice: { file_id: "v" } }),
    });
    expect(record.get(5)?.files).toEqual([
      { path: "", name: "voice.ogg", kind: "audio" },
    ]);
  });

  it.each([
    [{ photo: [{ file_id: "p" }] }, { name: "photo.jpg", kind: "photo" }],
    [{ sticker: { file_id: "s" } }, { name: "sticker", kind: "photo" }],
    [{ video_note: { file_id: "n" } }, { name: "video note", kind: "video" }],
  ])(
    "%o is recorded by name, so it is not an empty bubble",
    async (media, file) => {
      await receive({ update_id: 1, message: message(media) });
      expect(record.get(5)?.files).toEqual([{ path: "", ...file }]);
    },
  );

  it("an update from the app is not recorded twice", async () => {
    markFromApp(7);
    expect(isFromApp({ update_id: 7 } as Update)).toBe(true);
    await receive({ update_id: 7, message: message({ text: "hi" }) });
    expect(record.all()).toEqual([]);
    expect(next).toHaveBeenCalledOnce();
  });

  it("next() still runs when a record listener throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    record.onChange(() => {
      throw new Error("window destroyed");
    });
    await receive({ update_id: 1, message: message({ text: "hi" }) });
    expect(record.get(5)?.text).toBe("hi");
    expect(next).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("a message in the library group is not recorded", async () => {
    await receive({
      update_id: 1,
      message: message({ text: "hi" }, LIBRARY, "supergroup"),
    });
    expect(record.all()).toEqual([]);
    expect(next).toHaveBeenCalledOnce();
  });
});
