import path from "node:path";
import type { Bot } from "grammy";
import { statOrUndefined } from "../fs/absent.ts";
import { queueBusy } from "../jobs/jobs.ts";
import { loadState } from "../library/state.ts";
import { onTopicSynced } from "../library/topic/topic.ts";
import { appInput, cleanInbox, FeatureFailed } from "./app-input.ts";
import { recordOutgoing, type MessageChange } from "./outgoing.ts";
import { fromAppSchema, type MirrorFile, type ToApp } from "./protocol.ts";
import { ChatRecord } from "./record.ts";
import { setShowFiles } from "./show.ts";
import { TopicRecord } from "./topics.ts";

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const AUDIO = new Set([".mp3", ".m4a", ".wav", ".ogg", ".opus", ".flac"]);
const VIDEO = new Set([".mp4", ".mov", ".mkv", ".webm"]);

/** A result file at `file`, as the app shows it. */
function resultFile(file: string): MirrorFile {
  const extension = path.extname(file).toLowerCase();
  const kind = PHOTO.has(extension)
    ? "photo"
    : AUDIO.has(extension)
      ? "audio"
      : VIDEO.has(extension)
        ? "video"
        : "document";
  return { path: path.resolve(file), name: path.basename(file), kind };
}

/** What the owner sees when an action from the app fails, by the action's type. */
const FAILED = {
  text: "Message not sent",
  file: "File not sent",
  press: "Button press failed",
} as const;

/** The same, when the message reached Telegram and the feature then failed on it. */
const FEATURE_FAILED = {
  text: "The bot failed on your message",
  file: "The bot failed on your file",
  press: "The bot failed on that button",
} as const;

/**
 * The owner's chat and the library topics for the Mac app, sent through `send`. Built before the bot, which takes its
 * `record` and `outgoing`; `attach` then starts it with the bot. `sync`: the /publish sync, run once in the background
 * when the topics were never saved and the library group is set. `dir`: where the mirror keeps its files.
 */
export function createMirror(
  ownerId: number,
  send: (m: ToApp) => void,
  sync?: () => Promise<void>,
  dir = "data/mirror",
) {
  const record = new ChatRecord(path.join(dir, "history.json"));
  const topicsFile = path.join(dir, "topics.json");
  const topics = new TopicRecord(topicsFile);
  /** The last command list the bot set and the last online status, sent again when the window reloads. */
  let commands: ToApp | undefined;
  let status: ToApp | undefined;

  /** Applies the bot's edit or delete of message `messageId` to its library topic, when `chatId` is the library group. */
  async function changeTopic(
    chatId: unknown,
    messageId: number,
    change: MessageChange,
  ): Promise<void> {
    if (chatId === undefined || chatId !== (await loadState()).chatId) return;
    const topic =
      change === "delete"
        ? topics.delete(messageId)
        : topics.patch(messageId, change);
    if (topic) send({ type: "topic", topic });
  }

  const outgoing = recordOutgoing(
    record,
    ownerId,
    (m) => {
      if (m.type === "commands") commands = m;
      if (m.type === "status") status = m;
      send(m);
    },
    path.join(dir, "media"),
    changeTopic,
  );

  /** Everything a fresh window needs: the chat, the topics, the commands and whether the bot reaches Telegram. */
  function sendAll(): void {
    send({ type: "history", messages: record.all() });
    send({ type: "topics", topics: topics.all() });
    if (commands) send(commands);
    if (status) send(status);
  }

  /** Runs the first /publish sync when there are no saved topics and the group is set; a failure is only logged. */
  async function firstSync(noTopics: boolean): Promise<void> {
    if (!sync || !noTopics) return;
    if ((await loadState()).chatId === undefined) return;
    await sync();
  }

  async function attach(bot: Bot) {
    const noTopics = (await statOrUndefined(topicsFile)) === undefined;
    await Promise.all([record.load(), topics.load()]);
    setShowFiles((messageId, paths) =>
      record.attach(messageId, paths.map(resultFile)),
    );
    onTopicSynced(({ key, name, items, posted }) =>
      send({ type: "topic", topic: topics.set(key, name, items, posted) }),
    );
    await cleanInbox(path.join(dir, "inbox"));
    sendAll();
    record.onChange(send);
    firstSync(noTopics).catch((error: unknown) =>
      console.error("mirror: the first library sync failed:", error),
    );

    const input = appInput(bot, record, ownerId, topics);
    /** Runs a message from the app; a failure is logged and shown in the window, never thrown. */
    async function handle(m: unknown): Promise<void> {
      const parsed = fromAppSchema.safeParse(m);
      if (!parsed.success) {
        console.error("mirror: invalid message from the app:", m);
        return;
      }
      const message = parsed.data;
      if (message.type === "queue") {
        send({
          type: "queue",
          requestId: message.requestId,
          busy: queueBusy(),
        });
        return;
      }
      if (message.type === "resend") {
        sendAll();
        return;
      }
      try {
        if (message.type === "text") await input.text(message.text);
        else if (message.type === "file")
          await input.file(message.path, message.name, message.sourceMtimeMs);
        else await input.press(message.messageId, message.data, message.topic);
      } catch (error) {
        console.error(`mirror: the app's ${message.type} failed:`, error);
        const reason = error instanceof Error ? error.message : String(error);
        const what = error instanceof FeatureFailed ? FEATURE_FAILED : FAILED;
        send({
          type: "toast",
          text: `${what[message.type]}: ${reason}`,
          alert: true,
        });
      }
    }
    return { handle };
  }

  return { record, outgoing, attach };
}
