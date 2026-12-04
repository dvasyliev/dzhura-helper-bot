import {
  Composer,
  InlineKeyboard,
  type CallbackQueryContext,
  type Context,
} from "grammy";
import { bold, escape, HTML } from "../../lib/text/format.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { findFolder } from "../../lib/book/folder-key.ts";
import {
  failureText,
  jobName,
  statusText,
  withLanguage,
} from "../../lib/text/status.ts";
import {
  answerPress,
  clearButtons,
  replaceButton,
} from "../../lib/telegram/buttons.ts";
import { spentText } from "../../lib/claude/ai-usage.ts";
import { notify } from "../../lib/telegram/notify.ts";
import type { Book } from "../../lib/book/epub.ts";
import { chapters } from "../../lib/book/tracks.ts";
import { shelf, tryLoadBook, type ShelfBook } from "../../lib/shelf/shelf.ts";
import { bookPaths } from "../../lib/shelf/names.ts";
import { bookLanguage, type BookLanguage } from "../../lib/book/language.ts";
import {
  VOICES,
  isVoiced,
  voiceLabel,
  voicesFor,
} from "../../lib/tts/voice.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";
import { audiobookName, voiceBook } from "./deliver.ts";
import { SEND_AGAIN } from "./offer.ts";

export function languageOf(book: Book): BookLanguage | undefined {
  return bookLanguage(book.chapters.map((c) => c.text).join("\n"));
}

/** Loads the book of the button's folder key; tells the owner to send it again when it is gone or not Ukrainian or English. */
export async function loadVoiceable(
  ctx: CallbackQueryContext<Context>,
): Promise<{ book: ShelfBook; language: "uk" | "en" } | undefined> {
  const folder = findFolder(ctx.match[1], await shelf());
  const book = folder ? await tryLoadBook(folder) : undefined;
  const language = book && languageOf(book);
  if (book && (language === "uk" || language === "en"))
    return { book, language };
  await ctx.reply(SEND_AGAIN, { ...HTML, ...replyToOrigin(ctx.chat!.id) });
}

export const extra = new Composer<Context>();

/** Books whose notes and index are being voiced, queued or running: a second press does not start another job. */
const voicingExtra = new Set<string>();
/** Books whose «Which voice?» question for the notes and index is being asked: a double tap does not ask twice. */
const asking = new Set<string>();

/** The card's «Voice notes and index too» button turns into «⏳ …» and asks which voice. */
extra.callbackQuery(/^voice-extra:([0-9a-f]+)$/, async (ctx) => {
  const key = ctx.match[1]!;
  // Set before any await, so a double tap sees it.
  if (asking.has(key) || voicingExtra.has(key))
    return ctx.answerCallbackQuery("Already voicing");
  asking.add(key);
  try {
    await answerPress(ctx);
    const found = await loadVoiceable(ctx);
    if (!found) return;
    const { book, language } = found;
    await replaceButton(ctx, `voice-extra:${key}`, {
      text: "⏳ Notes and index",
      callback_data: `voice-extra-busy:${key}`,
    });
    const keyboard = new InlineKeyboard();
    for (const voice of voicesFor(language))
      keyboard.text(
        voiceLabel(voice.name),
        `voice-extra-voice:${key}:${voice.id}`,
      );
    await ctx.reply(
      `❓ ${bold("Which voice for the notes and index?")}\n${escape(book.title)}`,
      { ...HTML, ...replyToOrigin(ctx.chat!.id), reply_markup: keyboard },
    );
  } finally {
    asking.delete(key);
  }
});

// The «⏳» buttons: still working, or finished and the button goes.
extra.callbackQuery(/^voice-extra-busy:([0-9a-f]+)$/, async (ctx) => {
  const key = ctx.match[1]!;
  if (asking.has(key) || voicingExtra.has(key))
    return ctx.answerCallbackQuery("Already voicing");
  await answerPress(ctx);
  await clearButtons(ctx);
});

// Voices every skipped track (notes, index, contents, sources) the voice has not voiced yet.
extra.callbackQuery(/^voice-extra-voice:([0-9a-f]+):(.+)$/, async (ctx) => {
  const key = ctx.match[1]!;
  const voice = VOICES.find((v) => v.id === ctx.match[2]);
  // Set before any await, so a double tap sees it; the job clears it when it ends or is cancelled.
  if (voicingExtra.has(key)) return ctx.answerCallbackQuery("Already voicing");
  voicingExtra.add(key);
  let queued = false;
  try {
    const folder = findFolder(key, await shelf());
    const book = folder ? await tryLoadBook(folder) : undefined;
    if (!book || !voice) return ctx.answerCallbackQuery("Send the book again.");
    const { audioDir } = bookPaths(book.folder, voice.name);
    const extras = chapters(book, true).filter((c) => c.skipped);
    const voiced = await Promise.all(
      extras.map((c) => isVoiced(audioDir, c.name)),
    );
    const todo = extras.filter((_, i) => !voiced[i]);
    if (!todo.length) return ctx.answerCallbackQuery("Already voiced");
    const chatId = ctx.chat!.id;
    const name = withLanguage("Audiobook Chapters", voice.language);
    const release = async () => void voicingExtra.delete(key);
    const job = async () => {
      try {
        const started = Date.now();
        await voiceBook(ctx.api, chatId, book, voice, todo, "new", {
          done: 0,
          total: todo.length,
        });
        await notify(
          ctx.api,
          chatId,
          `${statusText("done", name, book.title)}\n\n${spentText({ ms: Date.now() - started })}`,
        );
      } finally {
        await release();
      }
    };
    startJob(
      ctx.api,
      jobName(name, book.title),
      job,
      (error) =>
        notify(
          ctx.api,
          chatId,
          failureText(audiobookName(voice), error, book.title),
          replyToOrigin(chatId),
        ),
      release,
    );
    queued = true;
    await answerPress(ctx);
    await replaceButton(ctx, ctx.callbackQuery.data, {
      text: `⏳ ${voiceLabel(voice.name)}`,
      callback_data: `voice-extra-busy:${key}`,
    });
  } finally {
    if (!queued) voicingExtra.delete(key);
  }
});
