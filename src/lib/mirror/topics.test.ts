import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileItem, Item, Posted, TextItem } from "../library/reconcile.ts";
import { itemMessage, TopicRecord } from "./topics.ts";

const text: TextItem = {
  key: "contents",
  kind: "text",
  text: "<b>Contents</b>",
  buttons: [{ text: "Open", url: "https://x.y" }],
};
const song: FileItem = {
  key: "a",
  kind: "audio",
  file: "books/one/a.mp3",
  size: 1,
  mtime: 1,
  caption: "<i>A</i>",
};
const post = (key: string, messageId: number): Posted => ({
  key,
  messageId,
  kind: "text",
  version: "v",
});

let dir: string;
let file: string;
let record: TopicRecord;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "topics-"));
  file = path.join(dir, "mirror", "topics.json");
  record = new TopicRecord(file);
});
afterEach(async () => {
  await record.flush();
  await rm(dir, { recursive: true, force: true });
});

describe("TopicRecord", () => {
  it("TopicRecord.set builds one message per item in item order, with the posted message id", () => {
    const items: Item[] = [text, song];
    const topic = record.set("one", "Author — One", items, [
      post("contents", 21),
      post("a", 20),
    ]);
    expect(topic).toMatchObject({
      key: "one",
      name: "Author — One",
      book: true,
    });
    expect(topic.messages.map((m) => m.id)).toEqual([21, 20]);
    expect(topic.messages[0]).toMatchObject({
      from: "bot",
      html: "<b>Contents</b>",
      buttons: [[{ text: "Open", url: "https://x.y" }]],
    });
    expect(record.all()).toEqual([topic]);
  });

  it("is a book unless it is karaoke, summary or audio-summary", () => {
    const book = (key: string) => record.set(key, key, [], []).book;
    expect([
      book("karaoke"),
      book("summary"),
      book("audio-summary"),
      book("some-book"),
    ]).toEqual([false, false, false, true]);
  });

  it("a new TopicRecord after load() has the same topics", async () => {
    record.set("one", "One", [text], [post("contents", 5)]);
    await record.flush();
    const again = new TopicRecord(file);
    await again.load();
    expect(again.all()).toEqual(record.all());
  });

  it("a corrupt file starts empty", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    record.set("one", "One", [], []);
    await record.flush();
    await writeFile(file, "{not json");
    const again = new TopicRecord(file);
    await again.load();
    expect(again.all()).toEqual([]);
    log.mockRestore();
  });
});

describe("itemMessage", () => {
  it('an audio item becomes a message with a kind "audio" file at its absolute path and its caption as html', () => {
    const message = itemMessage(song, 30);
    expect(message).toMatchObject({
      id: 30,
      from: "bot",
      html: "<i>A</i>",
      files: [
        {
          path: path.resolve("books/one/a.mp3"),
          name: "a.mp3",
          kind: "audio",
        },
      ],
    });
    expect(message).not.toHaveProperty("buttons");
  });
});
