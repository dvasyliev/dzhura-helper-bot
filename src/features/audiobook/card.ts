import { Composer, type Context } from "grammy";
import {
  answerPress,
  clearButtons,
  replaceButton,
} from "../../lib/telegram/buttons.ts";
import { loadVoiceable } from "./extra.ts";
import { offer } from "./offer.ts";

/** Folder keys of the books whose voicing is queued or running: a second press does not start another job. */
export const voicingBooks = new Set<string>();
/** Folder keys of the books whose voice question is being asked: a double tap does not ask twice. */
const opening = new Set<string>();

export const card = new Composer<Context>();

const busy = (key: string) => voicingBooks.has(key) || opening.has(key);

// The card's «Voice» button turns into «⏳ Voice» and asks which voice.
card.callbackQuery(/^voice-book:([0-9a-f]+)$/, async (ctx) => {
  const key = ctx.match[1]!;
  // Set before any await, so a double tap sees it.
  if (busy(key)) return ctx.answerCallbackQuery("Already voicing");
  opening.add(key);
  try {
    await answerPress(ctx);
    const found = await loadVoiceable(ctx);
    if (!found) return;
    await replaceButton(ctx, `voice-book:${key}`, {
      text: "⏳ Voice",
      callback_data: `voice-book-busy:${key}`,
    });
    await offer(ctx, found.book, found.language);
  } finally {
    opening.delete(key);
  }
});

// The «⏳ Voice» button: still working, or finished and the button goes.
card.callbackQuery(/^voice-book-busy:([0-9a-f]+)$/, async (ctx) => {
  if (busy(ctx.match[1]!)) return ctx.answerCallbackQuery("Already voicing");
  await answerPress(ctx);
  await clearButtons(ctx);
});
