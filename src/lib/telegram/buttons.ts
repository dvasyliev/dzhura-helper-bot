import { GrammyError, type Context } from "grammy";

/** Telegram's answers that mean «nothing left to remove»: the buttons are already gone or the message is. */
const HARMLESS = ["message is not modified", "message to edit not found"];

/** Removes the buttons under the message `ctx` came from. A failure is logged, never thrown. */
export async function clearButtons(ctx: Context): Promise<void> {
  try {
    await ctx.editMessageReplyMarkup();
  } catch (error) {
    if (
      error instanceof GrammyError &&
      HARMLESS.some((text) => error.description.includes(text))
    )
      return;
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
