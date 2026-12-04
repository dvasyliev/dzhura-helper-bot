import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { onTopicSynced } from "../library/topic/topic.ts";
import { chatsMessage, createAppLink } from "./index.ts";

vi.mock("../jobs/jobs.ts", () => ({ queueBusy: () => true }));
vi.mock("../library/topic/topic.ts", () => ({ onTopicSynced: vi.fn() }));

const topic = (threadId: number, name?: string) => ({
  threadId,
  ...(name ? { name } : {}),
  messages: [],
  tooBig: {},
});

describe("chatsMessage", () => {
  it("lists the group's topics with their names, a book being any topic but the fixed three", () => {
    expect(
      chatsMessage(42, {
        chatId: -1001,
        topics: {
          karaoke: topic(16, "Karaoke videos"),
          "Seth Godin - The Dip": topic(22, "Seth Godin — The Dip"),
          summary: topic(438),
        },
      }),
    ).toEqual({
      type: "chats",
      botId: 42,
      groupId: -1001,
      topics: [
        { key: "karaoke", name: "Karaoke videos", threadId: 16, book: false },
        {
          key: "Seth Godin - The Dip",
          name: "Seth Godin — The Dip",
          threadId: 22,
          book: true,
        },
        // Synced before names were kept: the key stands in.
        { key: "summary", name: "summary", threadId: 438, book: false },
      ],
    });
  });

  it("without a library group lists only the bot", () => {
    expect(chatsMessage(42, { topics: { karaoke: topic(16) } })).toEqual({
      type: "chats",
      botId: 42,
      topics: [],
    });
  });
});

describe("createAppLink", () => {
  async function linked(pairingCode?: () => string | undefined) {
    const dir = await mkdtemp(path.join(tmpdir(), "app-link-"));
    const file = path.join(dir, "library.json");
    await writeFile(
      file,
      JSON.stringify({ chatId: -1001, topics: { karaoke: topic(16) } }),
    );
    const send = vi.fn();
    return { send, link: createAppLink(42, send, file, pairingCode) };
  }

  it("answers a queue question with whether the queue is busy", async () => {
    const { send, link } = await linked();
    await link.handle({ type: "queue", requestId: "r1" });
    expect(send).toHaveBeenCalledWith({
      type: "queue",
      requestId: "r1",
      busy: true,
    });
  });

  it("sends the chats at once, when the app asks and after each topic sync", async () => {
    const { send, link } = await linked();
    const chats = expect.objectContaining({ type: "chats", groupId: -1001 });
    await link.start();
    expect(send).toHaveBeenCalledExactlyOnceWith(chats);
    await link.handle({ type: "resend" });
    expect(send).toHaveBeenCalledTimes(2);
    const synced = vi.mocked(onTopicSynced).mock.lastCall![0]!;
    synced("karaoke");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith(chats);
  });

  it("re-sends the pairing code on a resend only while no owner is bound", async () => {
    let code: string | undefined = "ABCD2345";
    const { send, link } = await linked(() => code);
    await link.handle({ type: "resend" });
    expect(send).toHaveBeenCalledWith({ type: "pairing", code: "ABCD2345" });
    send.mockClear();
    code = undefined;
    await link.handle({ type: "resend" });
    expect(send).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "pairing" }),
    );
  });

  it("tells the app once that the owner is bound", async () => {
    const { send, link } = await linked();
    link.paired();
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: "paired" });
  });

  it("with a broken library file still starts, listing only the bot, with a log line", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "app-link-"));
    const file = path.join(dir, "library.json");
    await writeFile(file, "{ not json");
    const send = vi.fn();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await createAppLink(42, send, file).start();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: "chats",
      botId: 42,
      topics: [],
    });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("ignores a message it does not know, with a log line", async () => {
    const { send, link } = await linked();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await link.handle({ type: "text", text: "hi" });
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
