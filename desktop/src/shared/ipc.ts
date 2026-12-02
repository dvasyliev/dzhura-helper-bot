import { z } from "zod";
// The bot owns the message shape: one schema for both sides, so they cannot drift.
import {
  messageSchema,
  type MirrorTopic,
  type ToApp,
} from "../../../src/lib/mirror/protocol";

/** The IPC channels between the window, the preload and main. */
export const CHANNELS = {
  toWindow: "bot:event",
  send: "app:send",
  pickFile: "app:pick-file",
  dropFile: "app:drop-file",
  openFile: "app:open-file",
  restart: "app:restart",
  settings: "app:settings",
} as const;

const topicSchema: z.ZodType<MirrorTopic> = z.object({
  key: z.string(),
  name: z.string(),
  book: z.boolean(),
  messages: z.array(messageSchema),
});

/** What the bot sends to the window: the `ToApp` union of `src/lib/mirror/protocol.ts`. */
export const toAppSchema: z.ZodType<ToApp> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("history"), messages: z.array(messageSchema) }),
  z.object({ type: z.literal("upsert"), message: messageSchema }),
  z.object({ type: z.literal("delete"), id: z.number() }),
  z.object({
    type: z.literal("commands"),
    commands: z.array(
      z.object({ command: z.string(), description: z.string() }),
    ),
  }),
  z.object({
    type: z.literal("status"),
    status: z.enum(["running", "offline"]),
  }),
  z.object({ type: z.literal("toast"), text: z.string(), alert: z.boolean() }),
  z.object({ type: z.literal("typing"), action: z.string() }),
  z.object({
    type: z.literal("queue"),
    requestId: z.string(),
    busy: z.boolean(),
  }),
  z.object({ type: z.literal("topics"), topics: z.array(topicSchema) }),
  z.object({ type: z.literal("topic"), topic: topicSchema }),
]);

/** What the window sends to main; a file is a dropped path. */
export const fromWindowSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("press"),
    messageId: z.number(),
    data: z.string(),
  }),
  z.object({ type: z.literal("file"), path: z.string(), name: z.string() }),
]);
