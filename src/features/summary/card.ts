import { InlineKeyboard, type Api, type Context } from "grammy";
import {
  cardButtons,
  findVideo,
  isMaking,
  shownSummary,
  videoLanguages,
} from "../../lib/library/summary.ts";
import { isHarmless } from "../../lib/telegram/buttons.ts";

/** A YouTube video's id (11 characters), or a sent recording's Telegram file_unique_id; callback data holds 64 bytes. */
export const ID = "([\\w-]{11,39})";

export type Button = { text: string; data: string };

/** Puts `rows` in place of the buttons of message `messageId`; a failure other than «nothing to change» is logged. */
async function setButtons(
  api: Api,
  chatId: number,
  messageId: number,
  rows: Button[][],
): Promise<void> {
  const markup = InlineKeyboard.from(
    rows.map((row) => row.map((b) => InlineKeyboard.text(b.text, b.data))),
  );
  await api
    .editMessageReplyMarkup(chatId, messageId, { reply_markup: markup })
    .catch((error: unknown) => {
      if (!isHarmless(error))
        console.error("Editing the summary buttons failed:", error);
    });
}

/** Puts `rows` in place of the pressed message's buttons: a menu, or back to the card's. */
export async function showButtons(
  ctx: Context,
  rows: Button[][],
): Promise<void> {
  const message = ctx.callbackQuery?.message;
  if (message)
    await setButtons(ctx.api, message.chat.id, message.message_id, rows);
}

/** The video's folder, metadata and shown summary; undefined before it is described. */
export async function video(id: string) {
  const found = await findVideo(id);
  return (
    found && { ...found, shown: await shownSummary(found.dir, found.info) }
  );
}

const starting = new Set<string>();

/** Whether video `id` has a job starting or a slot being made: another press now would start the same work twice. */
export const busy = (id: string): boolean =>
  starting.has(id) ||
  isMaking(`${id}/summary`) ||
  isMaking(`${id}/audio-brief`) ||
  isMaking(`${id}/audio-detailed`);

/**
 * Runs `start` (a press that may start a job) unless video `id` is busy; `id` counts as busy from this call on, so a
 * second press during `start`'s awaits is refused. The slots take over the mark before `start` returns.
 */
export async function exclusive(
  ctx: Context,
  id: string,
  start: () => Promise<unknown>,
): Promise<unknown> {
  if (busy(id)) return ctx.answerCallbackQuery("Already working on it");
  starting.add(id);
  try {
    return await start();
  } finally {
    starting.delete(id);
  }
}

/** The card message a button was pressed under, and which button it was. */
export type Card = {
  chatId: number;
  messageId: number;
  pressed: "summary" | "en" | "audio";
};

const PRESSED_LABEL = { summary: "Summary", en: "EN", audio: "Audio" };

/** The card's buttons: the pressed one is «⏳ …» while its work runs (`working`), else all as usual. */
export async function markCard(
  api: Api,
  card: Card | undefined,
  id: string,
  working: boolean,
): Promise<void> {
  const found = card && (await video(id));
  if (!card || !found) return;
  const pressedData = {
    summary: `summary:text:${id}`,
    en: `summary:text:${id}:en`,
    audio: `summary:audio:${id}`,
  }[card.pressed];
  const buttons = cardButtons(
    id,
    !!found.shown,
    videoLanguages(found.info),
  ).map((b) =>
    working && b.data === pressedData
      ? {
          text: `⏳ ${PRESSED_LABEL[card.pressed]}`,
          data: `summary:busy:${id}`,
        }
      : b,
  );
  await setButtons(api, card.chatId, card.messageId, [buttons]);
}

/** The card message the pressed button is under. */
export function cardOf(
  ctx: Context,
  pressed: Card["pressed"],
): Card | undefined {
  const message = ctx.callbackQuery?.message;
  return (
    message && {
      chatId: message.chat.id,
      messageId: message.message_id,
      pressed,
    }
  );
}
