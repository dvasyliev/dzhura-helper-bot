import { z } from "zod";
// The bot owns the message shape: one type for both sides, so they cannot drift.
import type { ToApp } from "../../../src/lib/app-link/protocol";

/** The chats the bot reports: its own id and, with a library group, the group and its topics. */
export const chatsSchema = z.object({
  type: z.literal("chats"),
  botId: z.number(),
  groupId: z.number().optional(),
  topics: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      threadId: z.number(),
      book: z.boolean(),
    }),
  ),
});

export type Chats = z.infer<typeof chatsSchema>;

/** What the bot sends to the app: the `ToApp` union of `src/lib/app-link/protocol.ts`. */
export const toAppSchema: z.ZodType<ToApp> = z.discriminatedUnion("type", [
  chatsSchema,
  z.object({
    type: z.literal("queue"),
    requestId: z.string(),
    busy: z.boolean(),
  }),
  z.object({ type: z.literal("pairing"), code: z.string() }),
  z.object({ type: z.literal("paired") }),
]);

/** A bot token as BotFather gives it: the bot's id, a colon, a secret. */
export const tokenSchema = z.string().regex(/^\d+:[\w-]{30,}$/);
