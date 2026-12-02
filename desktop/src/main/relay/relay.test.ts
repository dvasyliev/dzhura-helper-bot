import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real module is Electron itself, which only runs inside Electron.
const electron = vi.hoisted(() => {
  type Shown = {
    options: { title: string; body: string };
    show: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
  };
  const notifications: Shown[] = [];
  class Notification {
    show = vi.fn();
    on = vi.fn();
    constructor(public options: { title: string; body: string }) {
      notifications.push(this);
    }
  }
  return {
    ipcMain: { on: vi.fn() },
    dialog: { showOpenDialog: vi.fn() },
    Notification,
    notifications,
  };
});
vi.mock("electron", () => electron);
vi.mock("../files", () => ({ copyToInbox: vi.fn(), openFile: vi.fn() }));
vi.mock("../queue", () => ({ restartBot: vi.fn() }));

const { copyToInbox } = await import("../files");
const { isAppFrame, wireRelay } = await import("./index");

type Handler = (event: { senderFrame: unknown }, ...args: unknown[]) => void;

function setup() {
  const mainFrame = { id: "main" };
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {
      mainFrame,
      send: vi.fn(),
    }),
    isFocused: vi.fn(() => false),
    isDestroyed: () => false,
    show: vi.fn(),
    focus: vi.fn(),
  });
  const bot = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    state: "running",
    local: false,
    log: () => [] as string[],
  });
  wireRelay(win as never, bot as never, "/proj");
  const handler = (channel: string): Handler => {
    const call = electron.ipcMain.on.mock.calls.find((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1] as Handler;
  };
  return { win, bot, mainFrame, handler };
}

const upsert = (id: number, html: string, from = "bot") => ({
  type: "upsert",
  message: { id, date: 1, from, html },
});

beforeEach(() => {
  vi.clearAllMocks();
  electron.notifications.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("isAppFrame", () => {
  it("is true for the window's main frame", () => {
    const { win, mainFrame } = setup();
    expect(isAppFrame(mainFrame as never, win as never)).toBe(true);
  });

  it("is false for another frame", () => {
    const { win } = setup();
    expect(isAppFrame({ id: "ad" } as never, win as never)).toBe(false);
    expect(isAppFrame(null, win as never)).toBe(false);
  });
});

describe("the send channel", () => {
  it("a message from another frame is ignored", () => {
    const { bot, handler } = setup();
    handler("app:send")(
      { senderFrame: { id: "ad" } },
      { type: "text", text: "hi" },
    );
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("an invalid payload is ignored", () => {
    const { bot, mainFrame, handler } = setup();
    handler("app:send")({ senderFrame: mainFrame }, { type: "text", text: 5 });
    handler("app:send")({ senderFrame: mainFrame }, "nonsense");
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("a valid text message reaches bot.send", () => {
    const { bot, mainFrame, handler } = setup();
    handler("app:send")(
      { senderFrame: mainFrame },
      { type: "text", text: "hi" },
    );
    expect(bot.send).toHaveBeenCalledWith({ type: "text", text: "hi" });
  });
});

describe("the drop channel", () => {
  it("sends the inbox copy with the source's mtime to the bot", async () => {
    vi.mocked(copyToInbox).mockResolvedValue({
      path: "/proj/data/mirror/inbox/u-book.epub",
      sourceMtimeMs: 1234,
    });
    const { bot, mainFrame, handler } = setup();
    handler("app:drop-file")({ senderFrame: mainFrame }, "/Users/me/book.epub");
    await vi.waitFor(() =>
      expect(bot.send).toHaveBeenCalledWith({
        type: "file",
        path: "/proj/data/mirror/inbox/u-book.epub",
        name: "book.epub",
        sourceMtimeMs: 1234,
      }),
    );
  });
});

describe("the ready channel", () => {
  it("answers with the process state and asks a running bot to resend", () => {
    const { win, bot, mainFrame, handler } = setup();
    handler("app:ready")({ senderFrame: mainFrame });
    expect(win.webContents.send).toHaveBeenCalledWith("bot:event", {
      type: "process",
      state: "running",
      local: false,
    });
    expect(bot.send).toHaveBeenCalledWith({ type: "resend" });
  });

  it("does not ask a bot that is still starting: it sends everything once it is up", () => {
    const { bot, mainFrame, handler } = setup();
    bot.state = "starting";
    handler("app:ready")({ senderFrame: mainFrame });
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("ignores another frame", () => {
    const { win, bot, handler } = setup();
    handler("app:ready")({ senderFrame: { id: "ad" } });
    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(bot.send).not.toHaveBeenCalled();
  });
});

describe("notifications", () => {
  it("a bot upsert while unfocused shows a notification with the first plain line", () => {
    const { bot, win } = setup();
    bot.emit("message", { type: "history", messages: [] });
    bot.emit("message", upsert(7, "<b>Done</b> &amp; ready<br>second line"));
    expect(electron.notifications).toHaveLength(1);
    expect(electron.notifications[0]?.options).toEqual({
      title: "Джура",
      body: "Done & ready",
    });
    expect(electron.notifications[0]?.show).toHaveBeenCalled();
    expect(win.webContents.send).toHaveBeenCalledWith(
      "bot:event",
      expect.objectContaining({ type: "upsert" }),
    );
  });

  it("no notification when the window is focused, for an edit, or for the owner", () => {
    const { bot, win } = setup();
    bot.emit("message", {
      type: "history",
      messages: [upsert(1, "old").message],
    });
    bot.emit("message", upsert(1, "edited"));
    bot.emit("message", upsert(2, "mine", "owner"));
    win.isFocused.mockReturnValue(true);
    bot.emit("message", upsert(3, "new"));
    expect(electron.notifications).toHaveLength(0);
  });
});
