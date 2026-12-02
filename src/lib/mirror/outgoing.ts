import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError, InputFile, type Transformer } from "grammy";
import type { InlineKeyboardButton, Message } from "grammy/types";
import type {
  MirrorButton,
  MirrorFile,
  MirrorMessage,
  ToApp,
} from "./protocol.ts";
import type { ChatRecord } from "./record.ts";

/** How the owner's text or file from the Mac starts in Telegram; the app input records those posts as the owner's itself. */
export const APP_POST_PREFIX = "💻 ";

/** Ids of Telegram objects that only exist in the app (a pressed button, an uploaded file). They never go to Telegram. */
export const APP_ID_PREFIX = "app:";

const appFiles = new Map<string, string>();

/** Remembers where the app's file `id` is on disk, so `getFile` can answer for it. */
export function registerAppFile(id: string, filePath: string): void {
  appFiles.set(id, filePath);
}

export function appFile(id: string): string | undefined {
  return appFiles.get(id);
}

const isAppId = (id: unknown): id is string =>
  typeof id === "string" && id.startsWith(APP_ID_PREFIX);

/** The send method, the payload field holding the file, and the kind of file. */
const SEND_FILE = {
  sendPhoto: { field: "photo", kind: "photo" },
  sendAudio: { field: "audio", kind: "audio" },
  sendVideo: { field: "video", kind: "video" },
  sendDocument: { field: "document", kind: "document" },
} as const;

type SendFileMethod = keyof typeof SEND_FILE;

const isSendFile = (method: string): method is SendFileMethod =>
  method in SEND_FILE;

/** A change the bot made to one of its messages: the new parts, or `"delete"`. */
export type MessageChange = Partial<MirrorMessage> | "delete";

/** What the bot's reply to the app looks like when Telegram was never asked. */
const answered = (result: unknown) => ({ ok: true, result }) as never;

function buttonsOf(markup: unknown): MirrorButton[][] | undefined {
  if (typeof markup !== "object" || markup === null) return undefined;
  if (!("inline_keyboard" in markup)) return undefined;
  const rows = markup.inline_keyboard as InlineKeyboardButton[][];
  return rows.map((row) =>
    row.map((button) => ({
      text: button.text,
      ...("callback_data" in button && { data: button.callback_data }),
      ...("url" in button && { url: button.url }),
    })),
  );
}

/** What edit `method` changes in a message; undefined for a call that edits no text, caption or keyboard. */
function editChange(
  method: string,
  args: Record<string, unknown>,
): Partial<MirrorMessage> | undefined {
  const buttons = buttonsOf(args.reply_markup); // an edit without a keyboard removes it
  if (method === "editMessageText")
    return { html: args.text as string, buttons };
  if (method === "editMessageCaption")
    return { html: args.caption as string | undefined, buttons };
  if (method === "editMessageMedia")
    return { html: (args.media as { caption?: string }).caption, buttons };
  if (method === "editMessageReplyMarkup") return { buttons };
  return undefined;
}

function fileIdOf(
  message: Message,
  kind: MirrorFile["kind"],
): string | undefined {
  if (kind === "photo") return message.photo?.at(-1)?.file_id;
  return message[kind]?.file_id;
}

/**
 * Records what the bot sends to the owner's chat and answers the app's own ids (`app:...`) without Telegram. `mediaDir`:
 * where a file sent from memory is saved, so the app can open it. `otherChat`: told of each edit or delete the bot makes
 * in another chat (the library group); a failure there is logged, the bot's call still succeeds.
 */
export function recordOutgoing(
  record: ChatRecord,
  ownerChatId: number,
  emit: (message: ToApp) => void,
  mediaDir = "data/mirror/media",
  otherChat?: (
    chatId: unknown,
    messageId: number,
    change: MessageChange,
  ) => Promise<void>,
): Transformer {
  /** Files sent so far by their Telegram id: a message sent again by id shows the same file. */
  const sentFiles = new Map<string, MirrorFile>();
  let offline = false;

  async function fileOf(
    kind: MirrorFile["kind"],
    source: unknown,
    messageId: number,
  ): Promise<MirrorFile | undefined> {
    if (typeof source === "string") return sentFiles.get(source);
    if (!(source instanceof InputFile)) return undefined;
    const name = path.basename(source.filename ?? kind);
    const data: unknown = Reflect.get(source, "fileData");
    if (typeof data === "string")
      return { path: path.resolve(data), name, kind };
    // A stream is not kept: reading it here would take the bytes away from Telegram.
    if (!(data instanceof Uint8Array)) return undefined;
    const saved = path.resolve(mediaDir, `${messageId}-${name}`);
    try {
      await mkdir(path.dirname(saved), { recursive: true });
      await writeFile(saved, data);
    } catch (error) {
      // the message was sent: log the lost file, keep the message
      console.error(`mirror: ${saved} not saved:`, error);
      return undefined;
    }
    return { path: saved, name, kind };
  }

  async function recordSent(
    method: string,
    args: Record<string, unknown>,
    message: Message,
  ): Promise<void> {
    const base = {
      id: message.message_id,
      date: message.date,
      from: "bot" as const,
      buttons: buttonsOf(args.reply_markup),
      replyTo: (args.reply_parameters as { message_id?: number } | undefined)
        ?.message_id,
    };
    if (method === "sendMessage") {
      const html = args.text as string;
      if (html.startsWith(APP_POST_PREFIX)) return; // the owner's, recorded by the app input
      record.upsert({ ...base, html });
      return;
    }
    if (!isSendFile(method)) return;
    const { field, kind } = SEND_FILE[method];
    const file = await fileOf(kind, args[field], message.message_id);
    const fileId = fileIdOf(message, kind);
    if (file && fileId) sentFiles.set(fileId, file);
    record.upsert({
      ...base,
      html: args.caption as string | undefined,
      ...(file && { files: [file] }),
    });
  }

  /** Tells `otherChat` of an edit or delete outside the owner's chat. */
  async function recordOther(
    method: string,
    args: Record<string, unknown>,
  ): Promise<void> {
    const change =
      method === "deleteMessage" ? "delete" : editChange(method, args);
    if (!otherChat || !change) return;
    const messageId = args.message_id as number;
    try {
      await otherChat(args.chat_id, messageId, change);
    } catch (error) {
      // Telegram took the call: only the app's copy is behind
      console.error(
        `mirror: ${method} of message ${messageId} not recorded:`,
        error,
      );
    }
  }

  return async (prev, method, payload, signal) => {
    const args: Record<string, unknown> = { ...payload };

    if (method === "getUpdates") {
      let response;
      try {
        response = await prev(method, payload, signal);
      } catch (error) {
        if (error instanceof HttpError && !offline) {
          offline = true;
          emit({ type: "status", status: "offline" });
        }
        throw error;
      }
      if (offline) {
        offline = false;
        emit({ type: "status", status: "running" });
      }
      return response;
    }

    if (method === "answerCallbackQuery" && isAppId(args.callback_query_id)) {
      if (typeof args.text === "string" && args.text !== "")
        emit({
          type: "toast",
          text: args.text,
          alert: args.show_alert === true,
        });
      return answered(true);
    }

    if (method === "getFile" && isAppId(args.file_id)) {
      const filePath = appFile(args.file_id);
      if (!filePath) throw new Error(`Unknown app file ${args.file_id}`);
      return answered({
        file_id: args.file_id,
        file_unique_id: args.file_id,
        file_path: filePath,
      });
    }

    const response = await prev(method, payload, signal);
    if (!response.ok) return response;

    if (method === "setMyCommands")
      emit({
        type: "commands",
        commands: args.commands as { command: string; description: string }[],
      });
    if (args.chat_id !== ownerChatId) {
      await recordOther(method, args);
      return response;
    }

    if (method === "sendChatAction")
      emit({ type: "typing", action: args.action as string });
    else if (method === "deleteMessage")
      record.delete(args.message_id as number);
    else if (method.startsWith("edit")) {
      const change = editChange(method, args);
      if (change) record.patch(args.message_id as number, change);
    } else if (method === "sendMessage" || isSendFile(method))
      await recordSent(method, args, response.result as Message);
    return response;
  };
}
