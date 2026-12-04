import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowEvent } from "../../shared/types";

// The real module is Electron itself, which only runs inside Electron.
const electron = vi.hoisted(() => ({
  ipcMain: { on: vi.fn(), handle: vi.fn() },
}));
vi.mock("electron", () => electron);
vi.mock("../queue", () => ({ restartBot: vi.fn() }));

const { isAppFrame, wireRelay } = await import("./index");

type Handler = (event: { senderFrame: unknown }, ...args: unknown[]) => void;

const CHATS_EVENT: WindowEvent = { type: "chats", entries: [], open: "42" };

function setup() {
  const mainFrame = { id: "main" };
  const sidebar = { mainFrame, send: vi.fn(), isDestroyed: () => false };
  const bot = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    state: "running",
    local: false,
    log: () => [] as string[],
  });
  const chats = {
    event: vi.fn(() => CHATS_EVENT),
    update: vi.fn(),
    select: vi.fn(),
  };
  const token = {
    stored: vi.fn(async () => false),
    save: vi.fn(async () => {}),
  };
  wireRelay(sidebar as never, bot as never, chats, token);
  const handler = (channel: string): Handler => {
    const call = electron.ipcMain.on.mock.calls.find((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1] as Handler;
  };
  const invoker = (channel: string) => {
    const call = electron.ipcMain.handle.mock.calls.find(
      (c) => c[0] === channel,
    );
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1] as (e: { senderFrame: unknown }, ...a: unknown[]) => unknown;
  };
  return { sidebar, bot, chats, token, mainFrame, handler, invoker };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("isAppFrame", () => {
  it("is true only for the sidebar's main frame", () => {
    const { sidebar, mainFrame } = setup();
    expect(isAppFrame(mainFrame as never, sidebar as never)).toBe(true);
    expect(isAppFrame({ id: "ad" } as never, sidebar as never)).toBe(false);
    expect(isAppFrame(null, sidebar as never)).toBe(false);
  });
});

describe("the select channel", () => {
  it("opens the chat the sidebar picked", () => {
    const { chats, mainFrame, handler } = setup();
    handler("app:select")({ senderFrame: mainFrame }, "-1001_16");
    expect(chats.select).toHaveBeenCalledWith("-1001_16");
  });

  it("ignores another frame and a payload that is not a string", () => {
    const { chats, mainFrame, handler } = setup();
    handler("app:select")({ senderFrame: { id: "ad" } }, "42");
    handler("app:select")({ senderFrame: mainFrame }, { hash: "42" });
    expect(chats.select).not.toHaveBeenCalled();
  });
});

describe("the ready channel", () => {
  it("answers with the process state and the chats, and asks a running bot to resend", () => {
    const { sidebar, bot, mainFrame, handler } = setup();
    handler("app:ready")({ senderFrame: mainFrame });
    expect(sidebar.send).toHaveBeenCalledWith("app:event", {
      type: "process",
      state: "running",
      local: false,
    });
    expect(sidebar.send).toHaveBeenCalledWith("app:event", CHATS_EVENT);
    expect(bot.send).toHaveBeenCalledWith({ type: "resend" });
  });

  it("does not ask a bot that is still starting: it reports by itself once it is up", () => {
    const { bot, mainFrame, handler } = setup();
    bot.state = "starting";
    handler("app:ready")({ senderFrame: mainFrame });
    expect(bot.send).not.toHaveBeenCalled();
  });
});

describe("the bot's chats", () => {
  it("are kept and sent to the sidebar", () => {
    const { sidebar, bot, chats } = setup();
    const reported = { type: "chats", botId: 42, topics: [] };
    bot.emit("message", reported);
    expect(chats.update).toHaveBeenCalledWith(reported);
    expect(sidebar.send).toHaveBeenCalledWith("app:event", CHATS_EVENT);
  });

  it("an invalid message and a queue answer change nothing", () => {
    const { sidebar, bot, chats } = setup();
    bot.emit("message", { type: "chats", botId: "42" });
    bot.emit("message", { type: "queue", requestId: "r", busy: false });
    expect(chats.update).not.toHaveBeenCalled();
    expect(sidebar.send).not.toHaveBeenCalled();
  });
});

const TOKEN = "123456:ABCdef_ghi-JKLmnopQRSTuvwxyz0123456789";
const CHATS = { type: "chats", botId: 1, topics: [] };

describe("the token channels", () => {
  it("saves a valid token", async () => {
    const { token, mainFrame, invoker } = setup();
    const answer = await invoker("token:save")(
      { senderFrame: mainFrame },
      TOKEN,
    );
    expect(answer).toEqual({ ok: true });
    expect(token.save).toHaveBeenCalledWith(TOKEN);
  });

  it("refuses a malformed token and another frame", async () => {
    const { token, mainFrame, invoker } = setup();
    expect(
      await invoker("token:save")({ senderFrame: mainFrame }, "nope"),
    ).toMatchObject({ ok: false });
    expect(
      await invoker("token:save")({ senderFrame: {} }, TOKEN),
    ).toMatchObject({ ok: false });
    expect(token.save).not.toHaveBeenCalled();
  });

  it("never puts the token in the error or the log when saving fails", async () => {
    const { token, mainFrame, invoker } = setup();
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    token.save.mockRejectedValue(new Error("no encryption"));
    const answer = await invoker("token:save")(
      { senderFrame: mainFrame },
      TOKEN,
    );
    expect(JSON.stringify([answer, logged.mock.calls])).not.toContain(TOKEN);
    expect(answer).toMatchObject({ ok: false });
  });

  it("reports whether a token is stored", async () => {
    const { token, mainFrame, invoker } = setup();
    token.stored.mockResolvedValue(true);
    expect(await invoker("token:status")({ senderFrame: mainFrame })).toEqual({
      stored: true,
    });
  });

  it("tells the sidebar the bot needs a token when it crashed for want of one", () => {
    const { sidebar, bot } = setup();
    bot.state = "crashed";
    bot.log = () => ["Error: Missing the bot token (set DZHURA_BOT_TOKEN)"];
    bot.emit("state");
    expect(sidebar.send).toHaveBeenCalledWith(
      "app:event",
      expect.objectContaining({ state: "crashed", needsToken: true }),
    );
  });
});

function expectCodeKept(sidebar: { send: unknown }) {
  expect(sidebar.send).not.toHaveBeenCalledWith("app:event", {
    type: "pairing",
  });
}

describe("the pairing code", () => {
  it("goes to the sidebar and is hidden by `paired`", () => {
    const { sidebar, bot } = setup();
    bot.emit("message", { type: "pairing", code: "abc" });
    expect(sidebar.send).toHaveBeenCalledWith("app:event", {
      type: "pairing",
      code: "abc",
    });
    bot.emit("message", { type: "paired" });
    expect(sidebar.send).toHaveBeenLastCalledWith("app:event", {
      type: "pairing",
    });
  });

  it("stays when an unrelated chats message comes while unbound", () => {
    const { sidebar, bot, mainFrame, handler } = setup();
    bot.emit("message", { type: "pairing", code: "abc" });
    handler("app:ready")({ senderFrame: mainFrame }); // a resend is out
    bot.emit("message", CHATS);
    expectCodeKept(sidebar);
  });

  it("is hidden when the bot restarts", () => {
    const { sidebar, bot } = setup();
    bot.emit("message", { type: "pairing", code: "abc" });
    bot.state = "starting";
    bot.emit("state");
    expect(sidebar.send).toHaveBeenCalledWith("app:event", { type: "pairing" });
  });

  it("stays while the answer to our resend brings the code again", () => {
    const { sidebar, bot, mainFrame, handler } = setup();
    bot.emit("message", { type: "pairing", code: "abc" });
    handler("app:ready")({ senderFrame: mainFrame });
    bot.emit("message", { type: "pairing", code: "abc" });
    bot.emit("message", CHATS);
    expectCodeKept(sidebar);
  });

  it("is not hidden by the chats the bot sends at its start", () => {
    const { sidebar, bot } = setup();
    bot.emit("message", CHATS);
    bot.emit("message", { type: "pairing", code: "abc" });
    bot.emit("message", CHATS);
    expectCodeKept(sidebar);
  });
});
