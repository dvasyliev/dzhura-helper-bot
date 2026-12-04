import { GrammyError, type Context } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";

/** Telegram's answers that mean «nothing is left to change»: the buttons are already so, or the message is gone. */
const HARMLESS = ["message is not modified", "message to edit not found"];

/** Whether `error` is one of Telegram's «nothing left to change» answers (see HARMLESS). */
export function isHarmless(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    HARMLESS.some((text) => error.description.includes(text))
  );
}

/** Removes the buttons under the message `ctx` came from. A failure is logged, never thrown. */
export async function clearButtons(ctx: Context): Promise<void> {
  await editButtons(() => ctx.editMessageReplyMarkup());
}

/** Swaps the button with callback data `data` under the message `ctx` came from for `button`, the others stay. */
export async function replaceButton(
  ctx: Context,
  data: string,
  button: InlineKeyboardButton.CallbackButton,
): Promise<void> {
  const rows = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard ?? [];
  const inline_keyboard = rows.map((row) =>
    row.map((b) =>
      "callback_data" in b && b.callback_data === data ? button : b,
    ),
  );
  await editButtons(() =>
    ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard } }),
  );
}

/** Replaces all the buttons under the message `ctx` came from with one row of `buttons`. */
export async function replaceButtons(
  ctx: Context,
  buttons: InlineKeyboardButton.CallbackButton[],
): Promise<void> {
  await editButtons(() =>
    ctx.editMessageReplyMarkup({
      reply_markup: { inline_keyboard: [buttons] },
    }),
  );
}

async function editButtons(edit: () => Promise<unknown>): Promise<void> {
  try {
    await edit();
  } catch (error) {
    if (isHarmless(error)) return;
    console.error("Removing the buttons failed:", error);
  }
}

/**
 * Answers the button press, so Telegram stops its spinner; `text` shows as a toast. Telegram takes the
 * answer only within seconds of the press: a late one is logged, never thrown, so the work still goes on.
 */
export async function answerPress(ctx: Context, text?: string): Promise<void> {
  try {
    await ctx.answerCallbackQuery(text);
  } catch (error) {
    console.error("Answering the button press failed:", error);
  }
}
