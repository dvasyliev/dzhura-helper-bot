import { describe, expect, it } from "vitest";
import { fromWindowSchema, toAppSchema } from "./ipc";

const message = {
  id: 1,
  date: 1_700_000_000,
  from: "bot",
  via: "phone",
  html: "<b>Hi</b>",
  replyTo: 0,
  buttons: [
    [
      { text: "Go", data: "go" },
      { text: "Site", url: "https://t.me/x" },
    ],
  ],
  files: [{ path: "/data/a.mp3", name: "a.mp3", kind: "audio" }],
  edited: true,
};

const topic = {
  key: "karaoke",
  name: "Karaoke",
  book: false,
  messages: [message],
};

const variants = [
  { type: "history", messages: [message] },
  { type: "upsert", message },
  { type: "delete", id: 3 },
  { type: "commands", commands: [{ command: "start", description: "Start" }] },
  { type: "status", status: "running" },
  { type: "status", status: "offline" },
  { type: "toast", text: "Done", alert: false },
  { type: "typing", action: "typing" },
  { type: "queue", requestId: "r1", busy: true },
  { type: "topics", topics: [topic] },
  { type: "topic", topic },
];

describe("toAppSchema", () => {
  it.each(variants)("parses the $type variant unchanged", (event) => {
    expect(toAppSchema.parse(event)).toEqual(event);
  });

  it("rejects an unknown type", () => {
    expect(toAppSchema.safeParse({ type: "explode" }).success).toBe(false);
  });

  it("rejects a known type with a wrong payload", () => {
    expect(toAppSchema.safeParse({ type: "delete", id: "3" }).success).toBe(
      false,
    );
  });
});

describe("fromWindowSchema", () => {
  it("parses a text, a press and a dropped file", () => {
    for (const m of [
      { type: "text", text: "hi" },
      { type: "press", messageId: 4, data: "go" },
      { type: "press", messageId: 4, data: "go", topic: "karaoke" },
      { type: "file", path: "/x/a.epub", name: "a.epub" },
    ]) {
      expect(fromWindowSchema.parse(m)).toEqual(m);
    }
  });

  it("rejects a press without data", () => {
    expect(
      fromWindowSchema.safeParse({ type: "press", messageId: 4 }).success,
    ).toBe(false);
  });
});
