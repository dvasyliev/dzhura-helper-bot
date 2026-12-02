import { z } from "zod";

export type MirrorFile = {
  path: string;
  name: string;
  kind: "photo" | "audio" | "video" | "document";
};

export type MirrorButton = { text: string; data?: string; url?: string };

export type MirrorMessage = {
  id: number;
  date: number;
  from: "bot" | "owner";
  via?: "phone" | "mac";
  /** Bot text or caption, HTML. */
  html?: string;
  /** Owner text, plain. */
  text?: string;
  replyTo?: number;
  buttons?: MirrorButton[][];
  /** Absolute paths. */
  files?: MirrorFile[];
  edited?: boolean;
};

export type MirrorTopic = {
  /** The library.json topic key: "karaoke", "summary", "audio-summary" or a book folder. */
  key: string;
  /** As in the group. */
  name: string;
  book: boolean;
  /** From the topic's Items: id = group message id, from "bot". */
  messages: MirrorMessage[];
};

/** What the bot sends to the app. */
export type ToApp =
  | { type: "history"; messages: MirrorMessage[] }
  | { type: "upsert"; message: MirrorMessage }
  | { type: "delete"; id: number }
  | { type: "commands"; commands: { command: string; description: string }[] }
  | { type: "status"; status: "running" | "offline" }
  | { type: "toast"; text: string; alert: boolean }
  | { type: "typing"; action: string }
  | { type: "queue"; requestId: string; busy: boolean }
  | { type: "topics"; topics: MirrorTopic[] }
  | { type: "topic"; topic: MirrorTopic };

/**
 * What the app sends to the bot. `file`: `path` is the inbox copy, `sourceMtimeMs` the dropped file's own mtime. `topic` on
 * a press: the topic key of a group message. `resend`: the window reloaded and needs the history, topics and commands again.
 */
export type FromApp =
  | { type: "text"; text: string }
  | { type: "file"; path: string; name: string; sourceMtimeMs: number }
  | { type: "press"; messageId: number; data: string; topic?: string }
  | { type: "queue"; requestId: string }
  | { type: "resend" };

const fileSchema = z.object({
  path: z.string(),
  name: z.string(),
  kind: z.enum(["photo", "audio", "video", "document"]),
});

const buttonSchema = z.object({
  text: z.string(),
  data: z.string().optional(),
  url: z.string().optional(),
});

/** One message as saved in the chat record. */
export const messageSchema: z.ZodType<MirrorMessage> = z.object({
  id: z.number(),
  date: z.number(),
  from: z.enum(["bot", "owner"]),
  via: z.enum(["phone", "mac"]).optional(),
  html: z.string().optional(),
  text: z.string().optional(),
  replyTo: z.number().optional(),
  buttons: z.array(z.array(buttonSchema)).optional(),
  files: z.array(fileSchema).optional(),
  edited: z.boolean().optional(),
});

/** A press on a button; the app's window sends the same shape to its main process. */
export const pressSchema = z.object({
  type: z.literal("press"),
  messageId: z.number(),
  data: z.string(),
  topic: z.string().optional(),
});

/** Checks what comes from the app: it is outside the code. */
export const fromAppSchema: z.ZodType<FromApp> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("file"),
    path: z.string(),
    name: z.string(),
    sourceMtimeMs: z.number(),
  }),
  pressSchema,
  z.object({ type: z.literal("queue"), requestId: z.string() }),
  z.object({ type: z.literal("resend") }),
]);
