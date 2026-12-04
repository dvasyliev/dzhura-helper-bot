import {
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { z } from "zod";
import { CHANNELS } from "../../shared/channels";
import { toAppSchema, tokenSchema, type Chats } from "../../shared/ipc";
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

/** What the relay needs from the stored bot token. */
export type TokenControl = {
  stored(): Promise<boolean>;
  /** Stores the token and starts the bot with it. */
  save(token: string): Promise<void>;
};

/** The line the bot prints when it has no token anywhere. */
const NO_TOKEN = "Missing the bot token";
/** How often the relay asks the bot whether it still wants the code: a bound owner is told by silence. */
const PAIRING_POLL_MS = 3000;

/**
 * Connects the sidebar and the bot: sidebar requests go to main (after the frame and Zod checks), the bot's chats and
 * the process state go to the sidebar. `sendChats` sends the chats again, after Telegram opened another one.
 */
export function wireRelay(
  sidebar: WebContents,
  bot: BotProcess,
  chats: ChatsControl,
  token: TokenControl,
): { sendChats(): void } {
  const toWindow = (e: WindowEvent) => {
    if (!sidebar.isDestroyed()) sidebar.send(CHANNELS.toWindow, e);
  };
  const sendState = () => {
    const log = bot.state === "crashed" ? bot.log() : undefined;
    toWindow({
      type: "process",
      state: bot.state,
      ...(log ? { log } : {}),
      ...(log?.some((line) => line.includes(NO_TOKEN))
        ? { needsToken: true }
        : {}),
      local: bot.local,
    });
  };

  // The owner is not bound while the bot sends a code. The bot sends none after the binding, so a `resend` that
  // brings chats without a code means the owner is bound.
  let code: string | undefined;
  let asked = false;
  let poll: NodeJS.Timeout | undefined;
  const showCode = (next: string | undefined) => {
    code = next;
    toWindow({ type: "pairing", ...(next ? { code: next } : {}) });
    if (next && !poll) {
      poll = setInterval(() => {
        asked = true;
        bot.send({ type: "resend" });
      }, PAIRING_POLL_MS);
    } else if (!next && poll) {
      clearInterval(poll);
      poll = undefined;
    }
  };
  const sendChats = () => toWindow(chats.event());

  /** Registers a sidebar-to-main request with an answer: the frame is checked first. */
  const serve = (
    channel: string,
    handle: (arg: unknown) => Promise<unknown>,
  ) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, arg: unknown) => {
      if (!isAppFrame(event.senderFrame, sidebar)) {
        console.warn(`relay: ${channel} from another frame ignored`);
        return { ok: false, error: "Not allowed" };
      }
      return handle(arg);
    });
  };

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
  serve(CHANNELS.tokenStatus, async () => ({ stored: await token.stored() }));
  serve(CHANNELS.tokenSave, async (value) => {
    const parsed = tokenSchema.safeParse(value);
    if (!parsed.success)
      return { ok: false, error: "Це не схоже на токен від BotFather" };
    try {
      await token.save(parsed.data);
      return { ok: true };
    } catch (error) {
      // The message never holds the token: it comes from our own code.
      console.error("relay: saving the token failed:", error);
      return { ok: false, error: "Не вдалося зберегти токен" };
    }
  });
  listen(CHANNELS.restart, () => restartBot(bot));
  // The sidebar has subscribed (at its first load or after a reload): it gets the state and the chats, and a running
  // bot reports its chats again. A bot still starting reports them by itself once it is up.
  listen(CHANNELS.ready, () => {
    sendState();
    sendChats();
    if (code) toWindow({ type: "pairing", code });
    if (bot.state === "running") bot.send({ type: "resend" });
  });

  bot.on("message", (raw: unknown) => {
    const m = toAppSchema.safeParse(raw);
    if (!m.success) {
      console.warn("relay: invalid message from the bot ignored");
      return;
    }
    if (m.data.type === "pairing") {
      asked = false;
      showCode(m.data.code);
      return;
    }
    if (m.data.type !== "chats") return; // a queue answer is for the busy check
    if (code && asked) showCode(undefined); // asked for the code, none came: the owner is bound
    chats.update(m.data);
    sendChats();
  });
  bot.on("state", () => {
    if (bot.state !== "running" && code) showCode(undefined); // a new start brings a new code
    sendState();
  });
  return { sendChats };
}
