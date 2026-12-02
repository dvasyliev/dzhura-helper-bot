import type { Api } from "grammy";
import type { Message } from "grammy/types";
import { HTML } from "../text/format.ts";

/**
 * Sends `text` (HTML), with `extra` send options, and returns the sent message; a failed status message must not stop
 * the book, so it is logged and gives undefined.
 */
export async function notify(
  api: Api,
  chatId: number,
  text: string,
  extra: Parameters<Api["sendMessage"]>[2] = {},
): Promise<Message.TextMessage | undefined> {
  try {
    return await api.sendMessage(chatId, text, { ...HTML, ...extra });
  } catch (error) {
    console.error(`sendMessage to chat ${chatId} failed:`, error);
    return undefined;
  }
}
