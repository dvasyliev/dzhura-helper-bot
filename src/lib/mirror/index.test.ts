import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { HttpError, type Bot } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncedTopic } from "../library/topic/topic.ts";
import { createMirror } from "./index.ts";
import type { MirrorMessage, ToApp } from "./protocol.ts";
import { setShowFiles, showFiles } from "./show.ts";

const topicSynced = vi.hoisted(() => ({
  fn: undefined as ((topic: SyncedTopic) => void) | undefined,
}));
vi.mock("../library/topic/topic.ts", () => ({
  onTopicSynced: (fn: (topic: SyncedTopic) => void) => (topicSynced.fn = fn),
}));
const libraryState = vi.hoisted(() => ({
  chatId: undefined as number | undefined,
}));
vi.mock("../library/state.ts", () => ({
  loadState: async () => ({ chatId: libraryState.chatId, topics: {} }),
}));

const message = (id: number): MirrorMessage => ({
  id,
  date: 1000 + id,
  from: "bot",
  html: `<b>${id}</b>`,
});

/** A bot whose Telegram refuses every message. */
const refusingBot = () =>
  ({
    api: { sendMessage: vi.fn().mockRejectedValue(new Error("Forbidden")) },
  }) as unknown as Bot;

let dir: string;
let sent: ToApp[];
let log: ReturnType<typeof vi.spyOn>;
let mirror: ReturnType<typeof createMirror>;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mirror-link-"));
  sent = [];
  libraryState.chatId = undefined;
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  mirror = createMirror(7, (m) => sent.push(m), undefined, dir);
});
afterEach(async () => {
  await mirror.record.flush();
  setShowFiles(undefined);
  log.mockRestore();
  await rm(dir, { recursive: true, force: true });
});

describe("createMirror", () => {
  it("sends history first, then upserts as the record changes", async () => {
    await writeFile(
      path.join(dir, "history.json"),
      JSON.stringify([message(1)]),
    );
    await mirror.attach(refusingBot());
    expect(sent).toEqual([
      { type: "history", messages: [message(1)] },
      { type: "topics", topics: [] },
    ]);
    mirror.record.upsert(message(2));
    expect(sent.at(-1)).toEqual({ type: "upsert", message: message(2) });
  });

  it("keeps a synced topic and sends it to the app", async () => {
    await mirror.attach(refusingBot());
    topicSynced.fn?.({
      key: "karaoke",
      name: "Karaoke",
      items: [{ key: "contents", kind: "text", text: "<b>Songs</b>" }],
      posted: [{ key: "contents", messageId: 5, kind: "text", version: "v" }],
    });
    expect(sent.at(-1)).toMatchObject({
      type: "topic",
      topic: {
        key: "karaoke",
        name: "Karaoke",
        book: false,
        messages: [{ id: 5, html: "<b>Songs</b>" }],
      },
    });
    // the topic is saved in the background: wait for it before the folder goes
    await vi.waitFor(() => access(path.join(dir, "topics.json")));
  });

  describe("a bot edit in the library group", () => {
    const card = (id: number, text: string): MirrorMessage => ({
      ...message(id),
      buttons: [[{ text, data: `summary:${text}:x` }]],
    });
    const prev = vi.fn(async () => ({ ok: true, result: true }));
    const topicsFile = () => path.join(dir, "topics.json");
    /** Saved topics "summary" (messages 5 and 6) and "karaoke" (message 8), then the mirror attached in group -100. */
    async function attachWithTopics(): Promise<void> {
      const topic = (key: string, messages: MirrorMessage[]) => ({
        key,
        name: key,
        book: false,
        messages,
      });
      await writeFile(
        topicsFile(),
        JSON.stringify([
          topic("summary", [card(5, "Text"), card(6, "Audio")]),
          topic("karaoke", [card(8, "Make")]),
        ]),
      );
      libraryState.chatId = -100;
      await mirror.attach(refusingBot());
      sent = [];
    }
    const savedTopics = async () =>
      JSON.parse(await readFile(topicsFile(), "utf8")) as {
        key: string;
        messages: MirrorMessage[];
      }[];

    it("gives the topic message its new buttons, saves them and sends only that topic", async () => {
      await attachWithTopics();
      const buttons = [[{ text: "Brief", data: "summary:pick:x" }]];
      await mirror.outgoing(prev as never, "editMessageReplyMarkup", {
        chat_id: -100,
        message_id: 5,
        reply_markup: {
          inline_keyboard: [
            [{ text: "Brief", callback_data: "summary:pick:x" }],
          ],
        },
      } as never);
      expect(sent).toEqual([
        {
          type: "topic",
          topic: expect.objectContaining({
            key: "summary",
            messages: [{ ...card(5, "Text"), buttons }, card(6, "Audio")],
          }),
        },
      ]);
      await vi.waitFor(async () =>
        expect((await savedTopics())[0]?.messages[0]?.buttons).toEqual(buttons),
      );
    });

    it("patches the text of an edited topic message", async () => {
      await attachWithTopics();
      await mirror.outgoing(prev as never, "editMessageText", {
        chat_id: -100,
        message_id: 8,
        text: "<b>New</b>",
      } as never);
      expect(sent).toEqual([
        {
          type: "topic",
          topic: expect.objectContaining({
            key: "karaoke",
            messages: [{ ...message(8), html: "<b>New</b>" }],
          }),
        },
      ]);
      await vi.waitFor(async () =>
        expect((await savedTopics())[1]?.messages[0]?.html).toBe("<b>New</b>"),
      );
    });

    it("removes a deleted message from its topic", async () => {
      await attachWithTopics();
      await mirror.outgoing(prev as never, "deleteMessage", {
        chat_id: -100,
        message_id: 6,
      } as never);
      expect(sent).toEqual([
        {
          type: "topic",
          topic: expect.objectContaining({
            key: "summary",
            messages: [card(5, "Text")],
          }),
        },
      ]);
      await vi.waitFor(async () =>
        expect((await savedTopics())[0]?.messages).toEqual([card(5, "Text")]),
      );
    });

    it("ignores a message no topic holds, and the same id in another chat", async () => {
      await attachWithTopics();
      await mirror.outgoing(prev as never, "editMessageReplyMarkup", {
        chat_id: -100,
        message_id: 99,
      } as never);
      await mirror.outgoing(prev as never, "deleteMessage", {
        chat_id: -555,
        message_id: 5,
      } as never);
      expect(sent).toEqual([]);
    });
  });

  it("shows result files under their message, by kind, with absolute paths", async () => {
    await writeFile(
      path.join(dir, "history.json"),
      JSON.stringify([message(1)]),
    );
    await mirror.attach(refusingBot());
    showFiles(1, [
      "out/song.mp4",
      "out/book.mp3",
      "out/cover.jpg",
      "out/a.zip",
    ]);
    expect(mirror.record.get(1)?.files).toEqual([
      { path: path.resolve("out/song.mp4"), name: "song.mp4", kind: "video" },
      { path: path.resolve("out/book.mp3"), name: "book.mp3", kind: "audio" },
      { path: path.resolve("out/cover.jpg"), name: "cover.jpg", kind: "photo" },
      { path: path.resolve("out/a.zip"), name: "a.zip", kind: "document" },
    ]);
  });

  it("runs the first sync in the background when there are no topics yet and the group is set, logging a failure", async () => {
    libraryState.chatId = -100;
    const error = new Error("offline");
    const sync = vi.fn().mockRejectedValue(error);
    mirror = createMirror(7, (m) => sent.push(m), sync, dir);
    await mirror.attach(refusingBot());
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        "mirror: the first library sync failed:",
        error,
      ),
    );
    expect(sync).toHaveBeenCalledOnce();
  });

  it("skips the first sync when the topics are saved already", async () => {
    libraryState.chatId = -100;
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "topics.json"), "[]");
    const sync = vi.fn(async () => {});
    mirror = createMirror(7, (m) => sent.push(m), sync, dir);
    await mirror.attach(refusingBot());
    expect(sync).not.toHaveBeenCalled();
  });
});

describe("handle", () => {
  it('answers { type: "queue", requestId: "r" } with { type: "queue", requestId: "r", busy: false }', async () => {
    const { handle } = await mirror.attach(refusingBot());
    sent = [];
    await handle({ type: "queue", requestId: "r" });
    expect(sent).toEqual([{ type: "queue", requestId: "r", busy: false }]);
  });

  it("logs an invalid message and does nothing", async () => {
    const { handle } = await mirror.attach(refusingBot());
    sent = [];
    await handle({ type: "dance" });
    expect(sent).toEqual([]);
    expect(log).toHaveBeenCalledWith("mirror: invalid message from the app:", {
      type: "dance",
    });
  });

  it("logs a text Telegram refused and shows it as an alert", async () => {
    const { handle } = await mirror.attach(refusingBot());
    sent = [];
    await handle({ type: "text", text: "hi" });
    expect(log).toHaveBeenCalledWith(
      "mirror: the app's text failed:",
      expect.objectContaining({ message: "Forbidden" }),
    );
    expect(sent).toEqual([
      {
        type: "toast",
        text: "Message not sent: Forbidden",
        alert: true,
      },
    ]);
  });

  it("answers resend with the history, the topics and the last commands", async () => {
    await writeFile(
      path.join(dir, "history.json"),
      JSON.stringify([message(1)]),
    );
    const { handle } = await mirror.attach(refusingBot());
    const commands = [{ command: "start", description: "Menu" }];
    const prev = vi.fn(async () => ({ ok: true, result: true }));
    await mirror.outgoing(prev as never, "setMyCommands", {
      commands,
    } as never);
    sent = [];
    await handle({ type: "resend" });
    expect(sent).toEqual([
      { type: "history", messages: [message(1)] },
      { type: "topics", topics: [] },
      { type: "commands", commands },
    ]);
  });

  it("answers resend with the last online status too, so a reload keeps «No connection»", async () => {
    const { handle } = await mirror.attach(refusingBot());
    const prev = vi
      .fn()
      .mockRejectedValue(new HttpError("offline", new Error()));
    await expect(
      mirror.outgoing(prev as never, "getUpdates", {} as never),
    ).rejects.toThrow();
    sent = [];
    await handle({ type: "resend" });
    expect(sent).toContainEqual({ type: "status", status: "offline" });
  });

  it("says the bot failed, not that the message was not sent, when the feature throws", async () => {
    const bot = {
      api: {
        sendMessage: vi.fn(async () => ({ message_id: 9, date: 1 })),
      },
      handleUpdate: vi.fn().mockRejectedValue(new Error("boom")),
    } as unknown as Bot;
    const { handle } = await mirror.attach(bot);
    sent = [];
    await handle({ type: "text", text: "hi" });
    await handle({ type: "press", messageId: 9, data: "x" });
    expect(sent.filter((m) => m.type === "toast")).toEqual([
      {
        type: "toast",
        text: "The bot failed on your message: boom",
        alert: true,
      },
      {
        type: "toast",
        text: "The bot failed on that button: boom",
        alert: true,
      },
    ]);
  });
});
