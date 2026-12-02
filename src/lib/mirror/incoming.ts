import type { Context, MiddlewareFn } from "grammy";
import type { Message, Update } from "grammy/types";
import type { MirrorFile } from "./protocol.ts";
import type { ChatRecord } from "./record.ts";

/** Updates the app made itself: the app records its own messages, so the recorder skips them. */
const fromApp = new Set<number>();

export function markFromApp(updateId: number): void {
  fromApp.add(updateId);
}

export function isFromApp(update: Update): boolean {
  return fromApp.has(update.update_id);
}

/** The file of a message from the phone. It has no path: the file is in Telegram, not on this Mac. */
function fileOf(message: Message): MirrorFile | undefined {
  if (message.document)
    return {
      path: "",
      name: message.document.file_name ?? "document",
      kind: "document",
    };
  if (message.audio)
    return {
      path: "",
      name: message.audio.file_name ?? "audio",
      kind: "audio",
    };
  if (message.video)
    return {
      path: "",
      name: message.video.file_name ?? "video",
      kind: "video",
    };
  if (message.voice) return { path: "", name: "voice.ogg", kind: "audio" };
  if (message.photo) return { path: "", name: "photo.jpg", kind: "photo" };
  if (message.sticker) return { path: "", name: "sticker", kind: "photo" };
  if (message.video_note)
    return { path: "", name: "video note", kind: "video" };
  return undefined;
}

/** Records what the owner sends or edits in the private chat from the phone, then lets the update through. */
export function recordIncoming(record: ChatRecord): MiddlewareFn<Context> {
  return async (ctx, next) => {
    const { update } = ctx;
    const message = update.message ?? update.edited_message;
    if (message?.chat.type === "private" && !isFromApp(update)) {
      const text = message.text ?? message.caption;
      if (update.edited_message) {
        if (text !== undefined) record.patch(message.message_id, { text });
      } else {
        const file = fileOf(message);
        record.upsert({
          id: message.message_id,
          date: message.date,
          from: "owner",
          via: "phone",
          ...(text !== undefined && { text }),
          ...(file && { files: [file] }),
        });
      }
    }
    await next();
  };
}
