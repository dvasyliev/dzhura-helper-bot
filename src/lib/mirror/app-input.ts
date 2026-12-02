import { createHash } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Bot } from "grammy";
import type { InlineKeyboardButton, Message, Update } from "grammy/types";
import { readdirOrEmpty, statOrUndefined } from "../fs/absent.ts";
import { loadState } from "../library/state.ts";
import { escape, HTML } from "../text/format.ts";
import { markFromApp } from "./incoming.ts";
import { APP_ID_PREFIX, APP_POST_PREFIX, registerAppFile } from "./outgoing.ts";
import type { MirrorFile, MirrorMessage } from "./protocol.ts";
import type { ChatRecord } from "./record.ts";
import type { TopicRecord } from "./topics.ts";

/** A feature failed on an update from the app; the message itself reached Telegram. */
export class FeatureFailed extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Update ids from the app start here, far above the ones Telegram counts, so the two never meet. */
const FIRST_UPDATE_ID = 2 ** 31;

/** Telegram's name for each kind of file the app can send, by extension. */
const MIME: Record<string, string> = {
  ".epub": "application/epub+zip",
  ".pdf": "application/pdf",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};
const OCTET_STREAM = "application/octet-stream";

function kindOf(mime: string): MirrorFile["kind"] {
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "document";
}

/** The inline keyboard of a recorded message, as Telegram would show it back to the bot. */
function keyboardOf(
  rows: NonNullable<MirrorMessage["buttons"]>,
): InlineKeyboardButton[][] {
  return rows.map((row) =>
    row.map((button) =>
      button.url !== undefined
        ? { text: button.text, url: button.url }
        : { text: button.text, callback_data: button.data ?? "" },
    ),
  );
}

/** A recorded message's text or caption and its keyboard, as Telegram would show them back to the bot. */
function contentOf(recorded: MirrorMessage | undefined) {
  const body = recorded?.html;
  return {
    ...(body !== undefined &&
      (recorded?.files?.length ? { caption: body } : { text: body })),
    ...(recorded?.buttons && {
      reply_markup: { inline_keyboard: keyboardOf(recorded.buttons) },
    }),
  };
}

/**
 * What the app does in the owner's chat. Each action is posted to Telegram, so the phone shows it, then fed to the bot as
 * an update from the owner, so the features run as if it came from the phone. `topics`: the library topics, whose
 * messages a press in a topic shows to the bot.
 */
export function appInput(
  bot: Bot,
  record: ChatRecord,
  ownerId: number,
  topics?: TopicRecord,
) {
  const chat = { id: ownerId, type: "private" as const, first_name: "Owner" };
  const from = { id: ownerId, is_bot: false, first_name: "Owner" };
  let counter = 0;

  /** Feeds `update` to the bot, marked so the incoming recorder does not record it a second time. A failure is a `FeatureFailed`. */
  async function feed(update: Omit<Update, "update_id">): Promise<void> {
    const updateId = FIRST_UPDATE_ID + counter++;
    markFromApp(updateId);
    try {
      await bot.handleUpdate({ update_id: updateId, ...update });
    } catch (error) {
      throw new FeatureFailed(error);
    }
  }

  /**
   * Posts `html` (it starts with `APP_POST_PREFIX`, so the outgoing recorder leaves it alone) to the owner's chat and
   * records it as the owner's message from the Mac, not as an edit.
   */
  async function post(
    html: string,
    row: Pick<MirrorMessage, "text" | "files">,
  ): Promise<Message> {
    const message = await bot.api.sendMessage(ownerId, html, HTML);
    record.upsert({
      id: message.message_id,
      date: message.date,
      from: "owner",
      via: "mac",
      ...row,
    });
    return message;
  }

  return {
    async text(text: string): Promise<void> {
      const message = await post(`${APP_POST_PREFIX}${escape(text)}`, {
        text,
      });
      await feed({
        message: {
          message_id: message.message_id,
          date: message.date,
          from,
          chat,
          text,
          ...(text.startsWith("/") && {
            entities: [
              {
                type: "bot_command" as const,
                offset: 0,
                length: text.split(/\s/)[0]?.length ?? text.length,
              },
            ],
          }),
        },
      });
    },

    /**
     * `filePath` is in the inbox already; the feature that downloads it takes the file away. `sourceMtimeMs`: the dropped
     * file's own mtime, so the same file dropped twice gets the same id (each inbox copy has a new mtime).
     */
    async file(
      filePath: string,
      name: string,
      sourceMtimeMs: number,
    ): Promise<void> {
      const info = await stat(filePath);
      const mime = MIME[path.extname(name).toLowerCase()] ?? OCTET_STREAM;
      const megabytes = (info.size / (1024 * 1024)).toFixed(1);
      const message = await post(
        `${APP_POST_PREFIX}file from Mac: ${escape(name)}, ${megabytes} MB`,
        { files: [{ path: filePath, name, kind: kindOf(mime) }] },
      );
      const fileId = `${APP_ID_PREFIX}${counter}`;
      registerAppFile(fileId, filePath);
      // No file_size: the cloud Bot API's 20 MB limit does not apply to a file that is already on this Mac.
      await feed({
        message: {
          message_id: message.message_id,
          date: message.date,
          from,
          chat,
          document: {
            file_id: fileId,
            file_unique_id: createHash("sha256")
              .update(`${name}|${info.size}|${sourceMtimeMs}`)
              .digest("hex")
              .slice(0, 16),
            file_name: name,
            mime_type: mime,
          },
        },
      });
    },

    /** `topic`: the library topic key of a group message; its group chat and thread come from the library state. */
    async press(
      messageId: number,
      data: string,
      topic?: string,
    ): Promise<void> {
      if (topic !== undefined) {
        await feed({
          callback_query: {
            id: `${APP_ID_PREFIX}${counter}`,
            from,
            chat_instance: "app",
            data,
            message: await topicMessage(
              messageId,
              topic,
              topics?.message(messageId),
            ),
          },
        });
        return;
      }
      const recorded = record.get(messageId);
      await feed({
        callback_query: {
          id: `${APP_ID_PREFIX}${counter}`,
          from,
          chat_instance: "app",
          data,
          message: {
            message_id: messageId,
            date: recorded?.date ?? 0,
            chat,
            ...contentOf(recorded),
            ...(recorded?.replyTo !== undefined && {
              reply_to_message: {
                message_id: recorded.replyTo,
                date: 0,
                chat,
                reply_to_message: undefined,
              },
            }),
          },
        },
      });
    },
  };
}

/** Message `messageId` of library topic `topic` in the library group, as the bot would get it with a pressed button. */
async function topicMessage(
  messageId: number,
  topic: string,
  recorded: MirrorMessage | undefined,
) {
  const state = await loadState();
  const threadId = state.topics[topic]?.threadId;
  if (state.chatId === undefined || threadId === undefined)
    throw new Error(`The library topic "${topic}" is not in the group`);
  return {
    message_id: messageId,
    date: recorded?.date ?? 0,
    chat: { id: state.chatId, type: "supergroup" as const, title: "Library" },
    ...contentOf(recorded),
    message_thread_id: threadId,
    is_topic_message: true as const,
  };
}

/** Removes the inbox files nobody took within `maxAgeMs`. */
export async function cleanInbox(
  dir = "data/mirror/inbox",
  maxAgeMs = 86_400_000,
): Promise<void> {
  const cutoff = Date.now() - maxAgeMs;
  for (const name of await readdirOrEmpty(dir)) {
    const file = path.join(dir, name);
    const info = await statOrUndefined(file); // taken by a feature since the listing
    if (info && info.mtimeMs < cutoff) await rm(file, { force: true });
  }
}
