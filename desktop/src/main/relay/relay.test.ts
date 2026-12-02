import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowEvent } from "../../shared/types";

// The real module is Electron itself, which only runs inside Electron.
const electron = vi.hoisted(() => ({ ipcMain: { on: vi.fn() } }));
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
  wireRelay(sidebar as never, bot as never, chats);
  const handler = (channel: string): Handler => {
    const call = electron.ipcMain.on.mock.calls.find((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1] as Handler;
  };
  return { sidebar, bot, chats, mainFrame, handler };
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
