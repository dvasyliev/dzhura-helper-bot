import {
  access,
  mkdir,
  mkdtemp,
  rm,
  stat,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Update } from "grammy/types";
import type { ToApp } from "./protocol.ts";

const sent = vi.hoisted(
  () => [] as { method: string; payload: Record<string, unknown> }[],
);
const dirs = vi.hoisted(() => ({ books: "", video: "" }));
const nextMessageId = vi.hoisted(() => ({ value: 50 }));
const library = vi.hoisted(() => ({
  state: { topics: {} } as {
    chatId?: number;
    topics: Record<string, { threadId: number }>;
  },
}));

// A Telegram that answers every call and remembers it, so no request leaves the test.
vi.mock("grammy", async (importOriginal) => {
  const grammy = await importOriginal<typeof import("grammy")>();
  const botInfo = { id: 1, is_bot: true, first_name: "B", username: "b" };
  const fakeTelegram: import("grammy").Transformer = async (
    _prev,
    method,
    payload,
  ) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    if (method !== "sendMessage") return { ok: true, result: true } as never;
    const posted = {
      message_id: nextMessageId.value++,
      date: 5,
      chat: { id: 7, type: "private" },
    };
    return { ok: true, result: posted } as never;
  };
  class FakeBot extends grammy.Bot {
    constructor(token: string) {
      super(token, { botInfo: botInfo as never });
      this.api.config.use(fakeTelegram);
    }
  }
  return { ...grammy, Bot: FakeBot };
});

vi.mock("../library/state.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../library/state.ts")>()),
  loadState: async () => library.state,
}));
vi.mock("../book/epub.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../book/epub.ts")>()),
  parseEpub: vi.fn(async () => ({
    title: "Tiny",
    chapters: [{ title: "One", text: "Hello", level: 1 }],
  })),
}));
vi.mock("../shelf/names.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../shelf/names.ts")>()),
  bookDir: () => dirs.books,
}));
vi.mock("../book/pdf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../book/pdf.ts")>()),
  placeSource: vi.fn(async () => {}),
}));
vi.mock("../library/summary.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../library/summary.ts")>()),
  findVideo: vi.fn(async () => undefined),
  newVideoDir: vi.fn(async () => dirs.video),
}));
vi.mock("../../features/summary/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../features/summary/index.ts")>()),
  describe: vi.fn(
    async (api: { sendMessage: (...a: unknown[]) => unknown }, id: string) => {
      await api.sendMessage(7, `described ${id}`);
    },
  ),
}));

const { createBot } = await import("../../bot.ts");
const { setOwnerId } = await import("../telegram/owner.ts");
const { ChatRecord } = await import("./record.ts");
const { recordOutgoing, appFile } = await import("./outgoing.ts");
const { isFromApp } = await import("./incoming.ts");
const { parseEpub } = await import("../book/epub.ts");
const { appInput, cleanInbox } = await import("./app-input.ts");
const { TopicRecord } = await import("./topics.ts");

let dir: string;
let record: InstanceType<typeof ChatRecord>;
let topics: InstanceType<typeof TopicRecord>;
let input: ReturnType<typeof appInput>;
let fed: Update[];

beforeEach(async () => {
  setOwnerId(7);
  sent.length = 0;
  nextMessageId.value = 50;
  dir = await mkdtemp(path.join(tmpdir(), "app-input-"));
  dirs.books = path.join(dir, "book");
  dirs.video = path.join(dir, "video");
  await mkdir(dirs.video);
  record = new ChatRecord(path.join(dir, "history.json"));
  const bot = createBot("1:test", new Set(), undefined, {
    record,
    outgoing: recordOutgoing(record, 7, () => {}),
  });
  fed = [];
  const handle = bot.handleUpdate.bind(bot);
  bot.handleUpdate = (update) => {
    fed.push(update);
    return handle(update);
  };
  topics = new TopicRecord(path.join(dir, "topics.json"));
  input = appInput(bot, record, 7, topics);
  library.state = { topics: {} };
});

afterEach(async () => {
  await record.flush();
  await rm(dir, { recursive: true, force: true });
});

const texts = () =>
  sent
    .filter((s) => s.method === "sendMessage")
    .map((s) => s.payload["text"] as string);

describe("text", () => {
  it('posts "💻 /start" to the owner chat, then the bot replies with the menu to message 50', async () => {
    await input.text("/start");
    expect(sent.find((s) => s.method === "sendMessage")).toMatchObject({
      payload: { chat_id: 7, text: "💻 /start", parse_mode: "HTML" },
    });
    expect(texts()[1]).toContain("What shall we do?");
    expect(fed[0]?.message).toMatchObject({
      message_id: 50,
      from: { id: 7 },
      chat: { id: 7, type: "private" },
      text: "/start",
      entities: [{ type: "bot_command", offset: 0, length: 6 }],
    });
  });

  it("escapes the text in the Telegram post", async () => {
    await input.text("<b>");
    expect(texts()[0]).toBe("💻 &lt;b&gt;");
  });

  it("records the message as the owner's from the Mac, not edited", async () => {
    await input.text("hello & bye");
    const row = record.get(50);
    expect(row).toMatchObject({
      id: 50,
      from: "owner",
      via: "mac",
      text: "hello & bye",
    });
    expect(row).not.toHaveProperty("edited");
    expect(row).not.toHaveProperty("html");
  });

  it("never shows the owner's text as a bot message, even for a moment", async () => {
    const changes: ToApp[] = [];
    record.onChange((change) => changes.push(change));
    await input.text("hello");
    const mine = changes.filter(
      (c) => c.type === "upsert" && c.message.id === 50,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ message: { from: "owner", via: "mac" } });
  });

  it("marks every update it feeds as from the app, counting up from 2^31", async () => {
    await input.text("one");
    await input.text("two");
    const ids = fed.map((u) => u.update_id);
    expect(ids[0]).toBeGreaterThanOrEqual(2 ** 31);
    expect(ids[1]).toBe(ids[0]! + 1);
    expect(fed.every(isFromApp)).toBe(true);
  });
});

describe("file", () => {
  async function inboxFile(name: string, bytes = 10): Promise<string> {
    const file = path.join(dir, name);
    await writeFile(file, "");
    await truncate(file, bytes);
    return file;
  }

  it("takes a 50 MB epub on the cloud Bot API, reads it and removes it from the inbox", async () => {
    const file = await inboxFile("big.epub", 50 * 1024 * 1024);
    await input.file(file, "big.epub", 1000);
    expect(texts()[0]).toBe("💻 file from Mac: big.epub, 50.0 MB");
    expect(parseEpub).toHaveBeenCalled();
    expect(texts().join("\n")).not.toContain("over 20 MB");
    await expect(access(file)).rejects.toThrow();
    const row = record.get(50);
    expect(row).toMatchObject({
      from: "owner",
      via: "mac",
      files: [{ path: file, name: "big.epub", kind: "document" }],
    });
    expect(row).not.toHaveProperty("edited");
    const document = fed[0]?.message?.document;
    expect(document).toMatchObject({
      file_name: "big.epub",
      mime_type: "application/epub+zip",
    });
    expect(document).not.toHaveProperty("file_size");
    expect(appFile(document!.file_id)).toBe(file);
  });

  it("sends an .mp3 to the audio summary", async () => {
    const file = await inboxFile("song.mp3");
    await input.file(file, "song.mp3", 1000);
    const document = fed[0]?.message?.document;
    expect(document?.mime_type).toBe("audio/mpeg");
    expect(texts()[1]).toBe(`described ${document?.file_unique_id}`);
    expect(record.get(50)?.files?.[0]?.kind).toBe("audio");
  });

  it("answers a notes.txt with «I don't know what to do with this»", async () => {
    const file = await inboxFile("notes.txt");
    await input.file(file, "notes.txt", 1000);
    expect(fed[0]?.message?.document?.mime_type).toBe(
      "application/octet-stream",
    );
    expect(texts()[1]).toContain("I don't know what to do with this");
  });

  it("gives a file dropped twice the same file_unique_id and another file another", async () => {
    // Each drop is a new inbox copy with its own mtime; the id comes from the source on the Mac.
    const first = await inboxFile("1-a.txt", 3);
    const second = await inboxFile("2-a.txt", 3);
    await utimes(second, new Date(2_000_000), new Date(2_000_000));
    const b = await inboxFile("b.txt", 4);
    await input.file(first, "a.txt", 1000);
    await input.file(second, "a.txt", 1000);
    await input.file(b, "b.txt", 1000);
    await input.file(first, "a.txt", 2000);
    const [one, two, three, four] = fed.map(
      (u) => u.message?.document?.file_unique_id,
    );
    expect(one).toBe(two);
    expect(one).not.toBe(three);
    expect(one).not.toBe(four);
    expect(one).toHaveLength(16);
  });
});

describe("press", () => {
  it("runs the menu callback; the answer stays local and the reply goes to Telegram", async () => {
    await input.text("/start");
    sent.length = 0;
    await input.press(51, "menu:karaoke");
    const query = fed.at(-1)?.callback_query;
    expect(query).toMatchObject({
      data: "menu:karaoke",
      from: { id: 7 },
      message: { message_id: 51, chat: { id: 7 } },
    });
    expect(query?.id.startsWith("app:")).toBe(true);
    expect(sent.map((s) => s.method)).not.toContain("answerCallbackQuery");
    expect(sent.map((s) => s.method)).toContain("sendMessage");
  });

  it("rebuilds the message from the record: text, buttons and reply", async () => {
    record.upsert({
      id: 80,
      date: 9,
      from: "bot",
      html: "<b>Pick</b>",
      replyTo: 12,
      buttons: [
        [
          { text: "A", data: "a" },
          { text: "Site", url: "https://x.y" },
        ],
      ],
    });
    await input.press(80, "a");
    expect(fed[0]?.callback_query?.message).toMatchObject({
      message_id: 80,
      date: 9,
      text: "<b>Pick</b>",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "A", callback_data: "a" },
            { text: "Site", url: "https://x.y" },
          ],
        ],
      },
      reply_to_message: { message_id: 12, chat: { id: 7 } },
    });
  });

  it("feeds the update with the message id only when the message left the record", async () => {
    await input.press(999, "x");
    const message = fed[0]?.callback_query?.message;
    expect(message).toMatchObject({ message_id: 999, chat: { id: 7 } });
    expect(message).not.toHaveProperty("reply_markup");
    expect(message).not.toHaveProperty("text");
  });
});

describe("press on a library topic", () => {
  it('press(15, "karaoke:make:x", "karaoke") feeds a callback_query whose message has the group chat and the topic message_thread_id', async () => {
    library.state = {
      chatId: -1001,
      topics: { karaoke: { threadId: 9 }, other: { threadId: 4 } },
    };
    await input.press(15, "karaoke:make:x", "karaoke");
    expect(fed[0]?.callback_query).toMatchObject({
      data: "karaoke:make:x",
      from: { id: 7 },
      message: {
        message_id: 15,
        chat: { id: -1001, type: "supergroup" },
        message_thread_id: 9,
        is_topic_message: true,
      },
    });
  });

  it("gives the pressed topic message its current text and buttons", async () => {
    library.state = { chatId: -1001, topics: { karaoke: { threadId: 9 } } };
    topics.set(
      "karaoke",
      "Karaoke",
      [
        {
          key: "song",
          kind: "text",
          text: "<b>Song</b>",
          buttons: [{ text: "Make", data: "karaoke:make:x" }],
        },
      ],
      [{ key: "song", messageId: 15, kind: "text", version: "v" }],
    );
    topics.patch(15, {
      buttons: [[{ text: "Brief", data: "karaoke:brief:x" }]],
    });
    await topics.flush();
    await input.press(15, "karaoke:brief:x", "karaoke");
    expect(fed[0]?.callback_query?.message).toMatchObject({
      chat: { id: -1001 },
      text: "<b>Song</b>",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Brief", callback_data: "karaoke:brief:x" }],
        ],
      },
    });
  });

  it("names the topic when it or the group is missing", async () => {
    library.state = { chatId: -1001, topics: {} };
    await expect(input.press(15, "x", "karaoke")).rejects.toThrow("karaoke");
    library.state = { topics: { karaoke: { threadId: 9 } } };
    await expect(input.press(15, "x", "karaoke")).rejects.toThrow("karaoke");
    expect(fed).toEqual([]);
  });
});

describe("cleanInbox", () => {
  it("removes files older than a day and keeps newer ones", async () => {
    const old = path.join(dir, "old.pdf");
    const fresh = path.join(dir, "fresh.pdf");
    await writeFile(old, "x");
    await writeFile(fresh, "x");
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    await utimes(old, twoDaysAgo, twoDaysAgo);
    await cleanInbox(dir);
    await expect(stat(old)).rejects.toThrow();
    await expect(stat(fresh)).resolves.toBeDefined();
  });

  it("does nothing when the folder does not exist", async () => {
    await expect(cleanInbox(path.join(dir, "none"))).resolves.toBeUndefined();
  });
});
