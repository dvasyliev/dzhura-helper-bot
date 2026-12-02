import { basename, isAbsolute, join } from "node:path";
import {
  dialog,
  ipcMain,
  Notification,
  type BrowserWindow,
  type IpcMainEvent,
  type WebFrameMain,
} from "electron";
import { z } from "zod";
import { CHANNELS } from "../../shared/channels";
import { fromWindowSchema, toAppSchema } from "../../shared/ipc";
import type { WindowEvent } from "../../shared/types";
import type { BotProcess } from "../bot-process";
import { copyToInbox, openFile } from "../files";
import { restartBot } from "../queue";

const absolutePath = z.string().refine(isAbsolute);
const openFileArgs = z.tuple([z.string(), z.boolean()]);

/** Whether `frame` is the app's own page: the only sender main listens to. */
export function isAppFrame(
  frame: WebFrameMain | null,
  window: BrowserWindow,
): boolean {
  return frame !== null && frame === window.webContents.mainFrame;
}

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&amp;": "&",
};

/** The bot's HTML as plain text: `<br>` is a line break, other tags go, the four entities Telegram HTML uses are decoded. */
function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity] ?? entity);
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? ""
  );
}

/**
 * Connects the window and the bot: window requests go to the bot (after the
 * frame and Zod checks), bot events and the process state go to the window,
 * and a new bot message while the window is not focused shows a notification.
 */
export function wireRelay(
  window: BrowserWindow,
  bot: BotProcess,
  projectDir: string,
): void {
  const dataDir = join(projectDir, "data");
  /** Ids of the bot messages already shown, so an edit (also an `upsert`) is not a new message. */
  const seen = new Set<number>();

  const toWindow = (e: WindowEvent) => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.toWindow, e);
  };
  const sendState = () => {
    toWindow({
      type: "process",
      state: bot.state,
      ...(bot.state === "crashed" ? { log: bot.log() } : {}),
      local: bot.local,
    });
  };

  /** Registers a window-to-main channel: the frame is checked first, then `handle` gets the arguments. */
  const listen = (
    channel: string,
    handle: (...args: unknown[]) => void | Promise<void>,
  ) => {
    ipcMain.on(channel, (event: IpcMainEvent, ...args: unknown[]) => {
      if (!isAppFrame(event.senderFrame, window)) {
        console.warn(`relay: ${channel} from another frame ignored`);
        return;
      }
      Promise.resolve(handle(...args)).catch((error: unknown) =>
        console.error(`relay: ${channel} failed:`, error),
      );
    });
  };

  const shareFile = async (path: string) => {
    try {
      const copy = await copyToInbox(projectDir, path);
      bot.send({
        type: "file",
        path: copy.path,
        name: basename(path),
        sourceMtimeMs: copy.sourceMtimeMs,
      });
    } catch (error) {
      console.error(`relay: sharing ${path} failed:`, error);
      toWindow({ type: "toast", text: "Could not send the file", alert: true });
    }
  };

  listen(CHANNELS.send, (payload) => {
    const m = fromWindowSchema.safeParse(payload);
    if (!m.success) {
      console.warn("relay: invalid message from the window ignored");
    } else if (m.data.type === "file") {
      console.warn("relay: files come through the drop and pick channels");
    } else {
      bot.send(m.data);
    }
  });
  listen(CHANNELS.dropFile, async (path) => {
    const parsed = absolutePath.safeParse(path);
    if (!parsed.success) {
      console.warn("relay: invalid dropped path ignored");
      return;
    }
    await shareFile(parsed.data);
  });
  listen(CHANNELS.pickFile, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ["openFile"],
    });
    const [path] = filePaths;
    if (!canceled && path) await shareFile(path);
  });
  listen(CHANNELS.openFile, async (...args) => {
    const parsed = openFileArgs.safeParse(args);
    if (!parsed.success) {
      console.warn("relay: invalid openFile arguments ignored");
      return;
    }
    await openFile(dataDir, parsed.data[0], parsed.data[1]);
  });
  listen(CHANNELS.restart, () => restartBot(bot));
  // The window has subscribed (at its first load or after a reload): it gets the state, and a running bot sends the
  // chat, topics and commands again. A bot still starting sends them by itself once it is up.
  listen(CHANNELS.ready, () => {
    sendState();
    if (bot.state === "running") bot.send({ type: "resend" });
  });

  bot.on("message", (raw: unknown) => {
    const m = toAppSchema.safeParse(raw);
    if (!m.success) {
      console.warn("relay: invalid message from the bot ignored");
      return;
    }
    const event = m.data;
    if (event.type === "history") {
      for (const { id } of event.messages) seen.add(id);
    } else if (event.type === "upsert") {
      const { message } = event;
      const isNew = message.from === "bot" && !seen.has(message.id);
      seen.add(message.id);
      if (isNew && !window.isFocused()) notify(window, message);
    }
    toWindow(event);
  });
  bot.on("state", sendState);
}

function notify(
  window: BrowserWindow,
  message: { html?: string; files?: { name: string }[] },
): void {
  const body =
    firstLine(plain(message.html ?? "")) ||
    message.files?.[0]?.name ||
    "New message";
  const notification = new Notification({ title: "Джура", body });
  notification.on("click", () => {
    window.show();
    window.focus();
  });
  notification.show();
}
