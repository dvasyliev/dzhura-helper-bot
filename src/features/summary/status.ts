import type { Api } from "grammy";
import { stopKeyboard } from "../../lib/jobs/jobs.ts";
import { showFiles } from "../../lib/mirror/show.ts";
import { ownerId } from "../../lib/telegram/owner.ts";
import { escape, HTML } from "../../lib/text/format.ts";
import { statusText, type Status } from "../../lib/text/status.ts";

/**
 * The owner's chat line for a job: «⏳ Processing: Detailed Summary (UA) - Title», edited as the job goes on. A finished
 * part stays as «✅ Done: …» with the title linked to the result and what it spent under it, and the next part starts a
 * new line. The title is linked to the video's card in the library group until then. A step carries the job's
 * «⏹ Stop» button; a finished line does not.
 */
export async function status(api: Api, title?: string, card?: string) {
  const chatId = ownerId();
  let messageId: number | undefined;
  let name = title;
  const post = async (text: string, final = false) => {
    const extra = { ...HTML, reply_markup: final ? undefined : stopKeyboard() };
    if (messageId === undefined)
      messageId = (await api.sendMessage(chatId, text, extra)).message_id;
    else
      await api.editMessageText(chatId, messageId, text, extra).catch(() => {}); // a missed status edit is shown by the next one
  };
  const line = (kind: Status, what: string, link = card) =>
    statusText(kind, what, name, link);
  return {
    title: (text: string) => {
      name = text;
    },
    /** A step of the job: what is made, and the icon of the step. */
    step: (what: string, detail?: string) =>
      post(`${line("processing", what)}${detail ? `\n${escape(detail)}` : ""}`),
    /** «✅ Done: …», what the part `spent` under it, and the result `files` shown under it in the Mac app. */
    finish: async (
      what: string,
      link: string | undefined,
      spent: string,
      files: string[] = [],
    ) => {
      await post(`${line("done", what, link)}\n\n${spent}`, true);
      if (messageId !== undefined && files.length > 0)
        showFiles(messageId, files);
      messageId = undefined;
    },
    /** Removes a line left over when the job failed or was stopped. */
    done: async () => {
      if (messageId !== undefined)
        await api.deleteMessage(chatId, messageId).catch(() => {}); // a leftover status line is harmless
      messageId = undefined;
    },
  };
}

export type Line = Awaited<ReturnType<typeof status>>;
