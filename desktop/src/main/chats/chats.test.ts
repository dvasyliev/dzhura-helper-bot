import { describe, expect, it } from "vitest";
import { entries, hashFromLink, hashOf } from "./index";

const topic = (key: string, name: string, threadId: number, book = true) => ({
  key,
  name,
  threadId,
  book,
});

describe("entries", () => {
  it("lists the bot, the fixed topics in order, then the books by name", () => {
    const list = entries({
      type: "chats",
      botId: 42,
      groupId: -1001,
      topics: [
        topic("Seth Godin - The Dip", "Seth Godin — The Dip", 22),
        topic("karaoke", "Karaoke videos", 16, false),
        topic("Bill Perkins", "Bill Perkins — Die with Zero", 300),
        topic("summary", "summary", 438, false),
      ],
    });
    expect(list).toEqual([
      { hash: "42", title: "🤖 Chat with agent", section: "bot" },
      { hash: "-1001_438", title: "📝 YouTube summary", section: "topics" },
      { hash: "-1001_16", title: "🎤 Karaoke videos", section: "topics" },
      {
        hash: "-1001_300",
        title: "📚 Bill Perkins — Die with Zero",
        section: "books",
      },
      { hash: "-1001_22", title: "📚 Seth Godin — The Dip", section: "books" },
    ]);
  });

  it("without a library group lists only the bot, and nothing before the bot reports", () => {
    expect(entries({ type: "chats", botId: 42, topics: [] })).toEqual([
      { hash: "42", title: "🤖 Chat with agent", section: "bot" },
    ]);
    expect(entries(undefined)).toEqual([]);
  });
});

describe("hashFromLink", () => {
  it.each([
    ["https://t.me/c/6013995887/438", "-1006013995887_438"],
    ["https://t.me/c/6013995887/438/12", "-1006013995887_438"],
    ["https://t.me/c/6013995887/438/12?single", "-1006013995887_438"],
    ["https://t.me/somebot", undefined],
    ["https://evil.example/t.me/c/1/2", undefined],
  ])("%s -> %s", (url, hash) => {
    expect(hashFromLink(url)).toBe(hash);
  });
});

describe("hashOf", () => {
  it.each([
    ["https://web.telegram.org/a/#42", "42"],
    ["https://web.telegram.org/a/#-1001_16", "-1001_16"],
    ["https://web.telegram.org/a/", ""],
    ["not a url", ""],
  ])("%s -> %s", (url, hash) => {
    expect(hashOf(url)).toBe(hash);
  });
});
