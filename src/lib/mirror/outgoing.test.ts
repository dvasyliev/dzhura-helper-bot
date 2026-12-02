import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { HttpError, InputFile, type Transformer } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ID_PREFIX, recordOutgoing, registerAppFile } from "./outgoing.ts";
import type { ToApp } from "./protocol.ts";
import { ChatRecord } from "./record.ts";

const OWNER = 42;
const LIBRARY = -1001;

type Reply = { ok: true; result: unknown } | { ok: false };
type Prev = (method: string, payload: object) => Promise<Reply>;

let dir: string;
let record: ChatRecord;
let emitted: ToApp[];
let prev: ReturnType<typeof vi.fn<Prev>>;
let transform: Transformer;
let nextId: number;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "outgoing-"));
  record = new ChatRecord(path.join(dir, "history.json"));
  emitted = [];
  nextId = 100;
  prev = vi.fn<Prev>(async (method) => {
    const base = { message_id: nextId++, date: 1700, chat: { id: OWNER } };
    switch (method) {
      case "sendMessage":
        return { ok: true, result: base };
      case "sendPhoto":
        return {
          ok: true,
          result: {
            ...base,
            photo: [{ file_id: "small" }, { file_id: "big" }],
          },
        };
      case "sendVideo":
        return { ok: true, result: { ...base, video: { file_id: "vid" } } };
      default:
        return { ok: true, result: true };
    }
  });
  transform = recordOutgoing(
    record,
    OWNER,
    (message) => emitted.push(message),
    path.join(dir, "media"),
  );
});

afterEach(async () => {
  await record.flush();
  await rm(dir, { recursive: true, force: true });
});

function call(method: string, payload: object, using: Prev = prev) {
  return transform(using as never, method as never, payload as never);
}

describe("recordOutgoing", () => {
  it("sendMessage to the owner chat is sent, then recorded with the result's message_id and the inline keyboard as buttons", async () => {
    const response = await call("sendMessage", {
      chat_id: OWNER,
      text: "<b>hi</b>",
      reply_parameters: { message_id: 7 },
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Go", callback_data: "go" },
            { text: "Site", url: "https://x.y" },
          ],
        ],
      },
    });
    expect(response.ok).toBe(true);
    expect(prev).toHaveBeenCalledTimes(1);
    expect(record.get(100)).toEqual({
      id: 100,
      date: 1700,
      from: "bot",
      html: "<b>hi</b>",
      replyTo: 7,
      buttons: [
        [
          { text: "Go", data: "go" },
          { text: "Site", url: "https://x.y" },
        ],
      ],
    });
  });

  it("sendMessage to the library group (-1001) is sent and not recorded", async () => {
    await call("sendMessage", { chat_id: LIBRARY, text: "x" });
    expect(prev).toHaveBeenCalledTimes(1);
    expect(record.all()).toEqual([]);
  });

  it("an edit or delete in another chat goes to otherChat; its failure is logged and the call still succeeds", async () => {
    const otherChat = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("broken library.json"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    transform = recordOutgoing(record, OWNER, () => {}, dir, otherChat);
    await call("editMessageReplyMarkup", {
      chat_id: LIBRARY,
      message_id: 5,
      reply_markup: { inline_keyboard: [[{ text: "A", callback_data: "a" }]] },
    });
    const response = await call("deleteMessage", {
      chat_id: LIBRARY,
      message_id: 6,
    });
    await call("sendMessage", { chat_id: LIBRARY, text: "x" });
    expect(otherChat.mock.calls).toEqual([
      [LIBRARY, 5, { buttons: [[{ text: "A", data: "a" }]] }],
      [LIBRARY, 6, "delete"],
    ]);
    expect(response).toEqual({ ok: true, result: true });
    expect(log).toHaveBeenCalledWith(
      "mirror: deleteMessage of message 6 not recorded:",
      expect.any(Error),
    );
    log.mockRestore();
  });

  it('sendVideo with new InputFile("data/x/song.mp4") records an absolute path ending data/x/song.mp4, kind "video"', async () => {
    await call("sendVideo", {
      chat_id: OWNER,
      video: new InputFile("data/x/song.mp4"),
      caption: "clip",
    });
    const message = record.get(100);
    expect(message?.html).toBe("clip");
    const file = message?.files?.[0];
    expect(file?.kind).toBe("video");
    expect(file?.name).toBe("song.mp4");
    expect(path.isAbsolute(file?.path ?? "")).toBe(true);
    expect(file?.path.endsWith("data/x/song.mp4")).toBe(true);
  });

  it("sendPhoto with a Buffer writes <mediaDir>/<id>-<name> and records that path", async () => {
    await call("sendPhoto", {
      chat_id: OWNER,
      photo: new InputFile(Buffer.from("pixels"), "pic.png"),
    });
    const expected = path.join(dir, "media", "100-pic.png");
    expect(record.get(100)?.files).toEqual([
      { path: expected, name: "pic.png", kind: "photo" },
    ]);
    expect(await readFile(expected, "utf8")).toBe("pixels");
  });

  it("a file id sent again reuses the path an earlier send recorded", async () => {
    await call("sendVideo", {
      chat_id: OWNER,
      video: new InputFile("data/x/song.mp4"),
    });
    await call("sendVideo", { chat_id: OWNER, video: "vid" });
    expect(record.get(101)?.files).toEqual(record.get(100)?.files);
  });

  it("editMessageText patches html; deleteMessage deletes", async () => {
    await call("sendMessage", { chat_id: OWNER, text: "one" });
    await call("editMessageText", {
      chat_id: OWNER,
      message_id: 100,
      text: "two",
    });
    expect(record.get(100)).toMatchObject({ html: "two", edited: true });
    await call("deleteMessage", { chat_id: OWNER, message_id: 100 });
    expect(record.get(100)).toBeUndefined();
  });

  it("a failed call (prev returns ok: false) records nothing", async () => {
    await call("sendMessage", { chat_id: OWNER, text: "x" }, async () => ({
      ok: false,
    }));
    expect(record.all()).toEqual([]);
  });

  it('answerCallbackQuery with id "app:5" never calls prev and emits a toast; with show_alert emits alert: true', async () => {
    const plain = await call("answerCallbackQuery", {
      callback_query_id: `${APP_ID_PREFIX}5`,
      text: "Done",
    });
    await call("answerCallbackQuery", {
      callback_query_id: `${APP_ID_PREFIX}6`,
      text: "Careful",
      show_alert: true,
    });
    expect(plain).toEqual({ ok: true, result: true });
    expect(prev).not.toHaveBeenCalled();
    expect(emitted).toEqual([
      { type: "toast", text: "Done", alert: false },
      { type: "toast", text: "Careful", alert: true },
    ]);
  });

  it("getFile for a registered app file returns its absolute path without calling prev; an unknown app id throws", async () => {
    registerAppFile("app:file-1", "/inbox/a.epub");
    const response = await call("getFile", { file_id: "app:file-1" });
    expect(response).toEqual({
      ok: true,
      result: {
        file_id: "app:file-1",
        file_unique_id: "app:file-1",
        file_path: "/inbox/a.epub",
      },
    });
    await expect(call("getFile", { file_id: "app:nope" })).rejects.toThrow(
      "app:nope",
    );
    expect(prev).not.toHaveBeenCalled();
  });

  it('getUpdates failing twice with HttpError emits one "offline", then a success emits "running"', async () => {
    const down: Prev = async () => {
      throw new HttpError("down", new Error("net"));
    };
    const up: Prev = async () => ({ ok: true, result: [] });
    await expect(call("getUpdates", {}, down)).rejects.toBeInstanceOf(
      HttpError,
    );
    await expect(call("getUpdates", {}, down)).rejects.toBeInstanceOf(
      HttpError,
    );
    await call("getUpdates", {}, up);
    await call("getUpdates", {}, up);
    expect(emitted).toEqual([
      { type: "status", status: "offline" },
      { type: "status", status: "running" },
    ]);
  });

  it("setMyCommands emits the command list; sendChatAction emits typing", async () => {
    const commands = [{ command: "menu", description: "Menu" }];
    await call("setMyCommands", { commands });
    await call("sendChatAction", { chat_id: OWNER, action: "typing" });
    expect(emitted).toEqual([
      { type: "commands", commands },
      { type: "typing", action: "typing" },
    ]);
  });
});
