/**
 * The bot's side of the Mac app: it tells the app which chats to show (the bot's own and the library topics) and
 * answers whether a job is running, so the app can warn before a quit or a restart.
 */
import { queueBusy } from "../jobs/jobs.ts";
import {
  LIBRARY_FILE,
  loadState,
  type LibraryState,
} from "../library/state.ts";
import { onTopicSynced } from "../library/topic/topic.ts";
import { fromAppSchema, type ToApp } from "./protocol.ts";

/** The topics every library has; the rest are books. */
const FIXED_TOPICS = new Set(["summary", "audio-summary", "karaoke"]);

/** The chats of bot `botId` with library `state`: without a group, only the bot's own. */
export function chatsMessage(botId: number, state: LibraryState): ToApp {
  if (state.chatId === undefined) return { type: "chats", botId, topics: [] };
  return {
    type: "chats",
    botId,
    groupId: state.chatId,
    topics: Object.entries(state.topics).map(([key, topic]) => ({
      key,
      name: topic.name ?? key,
      threadId: topic.threadId,
      book: !FIXED_TOPICS.has(key),
    })),
  };
}

/** Links bot `botId` to the app through `send`; `start` sends the chats and follows topic syncs. */
export function createAppLink(
  botId: number,
  send: (m: ToApp) => void,
  libraryFile = LIBRARY_FILE,
  /** The pairing code while no owner is bound, else undefined: a resend repeats it for an app that missed it. */
  pairingCode: () => string | undefined = () => undefined,
) {
  /** A broken library file must not keep the bot from starting: the app then lists only the bot's own chat. */
  const sendChats = async () => {
    let state: LibraryState = { topics: {} };
    try {
      state = await loadState(libraryFile);
    } catch (error) {
      console.error(`app link: reading ${libraryFile} failed:`, error);
    }
    send(chatsMessage(botId, state));
  };
  const sendChatsLogged = () => {
    sendChats().catch((error: unknown) =>
      console.error("app link: sending the chats failed:", error),
    );
  };

  return {
    /** The owner just bound: tells the app to hide the code. */
    paired(): void {
      send({ type: "paired" });
    },
    async start(): Promise<void> {
      onTopicSynced(sendChatsLogged);
      await sendChats();
    },
    /** Answers a message from the app; an unknown one is logged and dropped. */
    async handle(m: unknown): Promise<void> {
      const parsed = fromAppSchema.safeParse(m);
      if (!parsed.success) {
        console.error("app link: invalid message from the app:", m);
        return;
      }
      const message = parsed.data;
      if (message.type === "queue")
        send({
          type: "queue",
          requestId: message.requestId,
          busy: queueBusy(),
        });
      else {
        const code = pairingCode();
        if (code !== undefined) send({ type: "pairing", code });
        await sendChats();
      }
    },
  };
}
