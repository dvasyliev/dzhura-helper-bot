import { AsyncLocalStorage } from "node:async_hooks";
import type { Context } from "grammy";
import type { ReplyParameters } from "grammy/types";

/** The user's message that the bot's answers refer to. */
export type Origin = { chatId: number; messageId: number };

const storage = new AsyncLocalStorage<Origin | undefined>();

/**
 * The message of the update: a message is its own origin; a button points to the message its message
 * answers (the link or book sent), else to the message it sits under.
 */
export function originOf(ctx: Context): Origin | undefined {
  if (ctx.message)
    return { chatId: ctx.message.chat.id, messageId: ctx.message.message_id };
  const pressed = ctx.callbackQuery?.message;
  if (!pressed) return undefined;
  const target = pressed.reply_to_message ?? pressed;
  return { chatId: target.chat.id, messageId: target.message_id };
}

/** Runs `fn` so that `origin()` inside it (and in what it starts) is `origin`. */
export function withOrigin<T>(origin: Origin | undefined, fn: () => T): T {
  return storage.run(origin, fn);
}

export function origin(): Origin | undefined {
  return storage.getStore();
}

/** Send options that make a message a reply to the origin; none outside an update. */
export function replyToOrigin(): { reply_parameters?: ReplyParameters } {
  const current = origin();
  if (!current) return {};
  return {
    reply_parameters: {
      message_id: current.messageId,
      chat_id: current.chatId,
      allow_sending_without_reply: true,
    },
  };
}
