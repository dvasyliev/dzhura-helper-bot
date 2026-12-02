import type { Api } from "grammy";
import type { Message } from "grammy/types";
import { showFiles } from "../mirror/show.ts";
import { HTML } from "../text/format.ts";

/**
 * Sends `text` (HTML), with `extra` send options, and returns the sent message; a failed status message must not stop
 * the book, so it is logged and gives undefined. `files` (paths of result files) are shown under the sent message in the app.
 */
export async function notify(
  api: Api,
  chatId: number,
  text: string,
  extra: Parameters<Api["sendMessage"]>[2] = {},
  files: string[] = [],
): Promise<Message.TextMessage | undefined> {
  let sent: Message.TextMessage;
  try {
    sent = await api.sendMessage(chatId, text, { ...HTML, ...extra });
  } catch (error) {
    console.error(`sendMessage to chat ${chatId} failed:`, error);
    return undefined;
  }
  if (files.length) showFiles(sent.message_id, files);
  return sent;
}
