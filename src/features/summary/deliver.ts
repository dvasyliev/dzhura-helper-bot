import { InputFile, type Api } from "grammy";
import path from "node:path";
import {
  findVideo,
  SUMMARY_DIR,
  summaryItems,
  syncSummaries,
} from "../../lib/library/summary.ts";
import { keyboard, textOptions } from "../../lib/library/topic/topic.ts";
import { notify } from "../../lib/telegram/notify.ts";
import { ownerId } from "../../lib/telegram/owner.ts";
import { bold, escape, HTML, problem } from "../../lib/text/format.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";

/** What of a video is delivered: its card or one of its slots. */
export type Delivered = "about" | "summary" | "audio";

/** Delivers `what` of video `id` without waiting: a button's answer must not wait for the topic's sync. */
export function deliverLater(api: Api, id: string, what: Delivered[]): void {
  void (async () => {
    for (const part of what) await deliver(api, ownerId(), id, part);
  })().catch((error: unknown) =>
    console.error(`Delivering summary ${id} failed:`, error),
  );
}

/**
 * With a library group: `Done → <link>` to the message of `what` in the Summary topic. Without one it comes here:
 * the card with its buttons, or the slot's file. Returns its link in the topic, if any, and the slot's result files;
 * without `announce` the caller says it is done and shows those files under its own «Done».
 */
export async function deliver(
  api: Api,
  chatId: number,
  id: string,
  what: Delivered,
  root?: string,
  announce = true,
): Promise<{ link?: string; files: string[] }> {
  const key = `${id}/${what}`;
  const synced = await syncSummaries(api);
  /** The slot's items (a placeholder has nothing to send); without `root`, from the root of the video or recording `id`. */
  const ownItems = async () => {
    const found = root ? undefined : await findVideo(id);
    const items = await summaryItems(
      root ?? (found ? path.dirname(found.dir) : SUMMARY_DIR),
      undefined,
      found?.info.source,
    );
    return items.filter(
      (i) => i.key === key && (what === "about" || i.kind !== "text"),
    );
  };
  if (synced) {
    const link = synced.link(key);
    if (!link) return { files: [] };
    const files = (await ownItems()).flatMap((i) =>
      i.kind === "text" ? [] : [i.file],
    );
    if (announce)
      await notify(
        api,
        chatId,
        `✅ ${bold("Done")} → ${escape(link)}`,
        {},
        files,
      );
    return { link, files };
  }
  const own = await ownItems();
  for (const item of own)
    if (item.kind === "text")
      await api
        .sendMessage(chatId, item.text, textOptions(item))
        .catch(console.error);
    else
      await (
        item.kind === "audio"
          ? api.sendAudio(chatId, new InputFile(item.file, item.name), {
              title: item.title,
              performer: item.performer,
              ...(item.caption === undefined
                ? {}
                : { ...HTML, caption: item.caption }),
              reply_markup: keyboard(item),
            })
          : api.sendDocument(chatId, new InputFile(item.file, item.name), {
              reply_markup: keyboard(item),
            })
      ).catch((error) =>
        notify(
          api,
          chatId,
          `⚠️ ${bold("Couldn't send the summary")}\n${problem(error)}`,
          replyToOrigin(chatId),
        ),
      );
  return { files: [] }; // the files went here as messages, which show them
}
