import {
  ipcMain,
  type IpcMainEvent,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { z } from "zod";
import { CHANNELS } from "../../shared/channels";
import { toAppSchema, type Chats } from "../../shared/ipc";
import type { WindowEvent } from "../../shared/types";
import type { BotProcess } from "../bot-process";
import { restartBot } from "../queue";

/** Whether `frame` is the sidebar's own page: the only sender main listens to. */
export function isAppFrame(
  frame: WebFrameMain | null,
  sidebar: WebContents,
): boolean {
  return frame !== null && frame === sidebar.mainFrame;
}

/** What the relay needs from the chats Telegram shows. */
export type ChatsControl = {
  /** The sidebar's `chats` event: the entries and the open one. */
  event(): WindowEvent;
  /** The bot reported its chats. */
  update(chats: Chats): void;
  /** The owner picked chat `hash` in the sidebar. */
  select(hash: string): void;
};

/**
 * Connects the sidebar and the bot: sidebar requests go to main (after the frame and Zod checks), the bot's chats and
 * the process state go to the sidebar. `sendChats` sends the chats again, after Telegram opened another one.
 */
export function wireRelay(
  sidebar: WebContents,
  bot: BotProcess,
  chats: ChatsControl,
): { sendChats(): void } {
  const toWindow = (e: WindowEvent) => {
    if (!sidebar.isDestroyed()) sidebar.send(CHANNELS.toWindow, e);
  };
  const sendState = () => {
    toWindow({
      type: "process",
      state: bot.state,
      ...(bot.state === "crashed" ? { log: bot.log() } : {}),
      local: bot.local,
    });
  };
  const sendChats = () => toWindow(chats.event());

  /** Registers a sidebar-to-main channel: the frame is checked first, then `handle` gets the arguments. */
  const listen = (
    channel: string,
    handle: (...args: unknown[]) => void | Promise<void>,
  ) => {
    ipcMain.on(channel, (event: IpcMainEvent, ...args: unknown[]) => {
      if (!isAppFrame(event.senderFrame, sidebar)) {
        console.warn(`relay: ${channel} from another frame ignored`);
        return;
      }
      Promise.resolve(handle(...args)).catch((error: unknown) =>
        console.error(`relay: ${channel} failed:`, error),
      );
    });
  };

  listen(CHANNELS.select, (hash) => {
    const parsed = z.string().safeParse(hash);
    if (parsed.success) chats.select(parsed.data);
    else console.warn("relay: invalid chat to select ignored");
  });
  listen(CHANNELS.restart, () => restartBot(bot));
  // The sidebar has subscribed (at its first load or after a reload): it gets the state and the chats, and a running
  // bot reports its chats again. A bot still starting reports them by itself once it is up.
  listen(CHANNELS.ready, () => {
    sendState();
    sendChats();
    if (bot.state === "running") bot.send({ type: "resend" });
  });

  bot.on("message", (raw: unknown) => {
    const m = toAppSchema.safeParse(raw);
    if (!m.success) {
      console.warn("relay: invalid message from the bot ignored");
      return;
    }
    if (m.data.type !== "chats") return; // a queue answer is for the busy check
    chats.update(m.data);
    sendChats();
  });
  bot.on("state", sendState);
  return { sendChats };
}
