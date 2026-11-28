import type { Api } from "grammy";
import { HTML } from "../text/format.ts";

/** Sends `text` (HTML), with `extra` send options; a failed status message must not stop the book. */
export async function notify(
  api: Api,
  chatId: number,
  text: string,
  extra: Parameters<Api["sendMessage"]>[2] = {},
): Promise<void> {
  try {
    await api.sendMessage(chatId, text, { ...HTML, ...extra });
  } catch (error) {
    console.error("sendMessage failed:", error);
  }
}
