import { z } from "zod";

/** A library topic the Mac app lists. */
type AppTopic = {
  /** The library.json key: "summary", "audio-summary", "karaoke" or a book folder. */
  key: string;
  name: string;
  threadId: number;
  book: boolean;
};

/** What the bot sends to the Mac app. */
export type ToApp =
  /** The chats the app shows: the bot's own and, with a library group, its topics. */
  | { type: "chats"; botId: number; groupId?: number; topics: AppTopic[] }
  /** The answer to a `queue` question: whether a job runs or waits. */
  | { type: "queue"; requestId: string; busy: boolean }
  /** The one-time code the owner sends to the bot (`/start <code>`) to bind it; a new one replaces it after wrong tries. */
  | { type: "pairing"; code: string }
  /** The owner is bound: the app hides the code. Sent once, at the binding. */
  | { type: "paired" };

/** What the Mac app sends to the bot. */
export const fromAppSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("queue"), requestId: z.string() }),
  z.object({ type: z.literal("resend") }),
]);
