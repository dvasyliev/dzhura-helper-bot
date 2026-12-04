import { InlineKeyboard, type Context } from "grammy";
import { bold, escape, HTML, quote } from "../../lib/text/format.ts";
import { bookName, bookPaths } from "../../lib/shelf/names.ts";
import { tryLoadBook, type ShelfBook } from "../../lib/shelf/shelf.ts";
import { getPending, setPending } from "../../lib/state/pending.ts";
import type { Language } from "../../lib/book/language.ts";
import {
  VOICES,
  isVoiced,
  voiceLabel,
  voicesFor,
  type Voice,
} from "../../lib/tts/voice.ts";
import { chapters, type Chapter } from "../../lib/book/tracks.ts";
import { voicedCount } from "./library.ts";
import { forecast } from "./text.ts";

export const SEND_AGAIN = `⚠️ ${bold("This book is no longer here")}\nSend it again.`;

/** The last book sent, waiting for its voice; kept across restarts. Undefined when none or its folder is gone. */
export async function pickedBook(): Promise<ShelfBook | undefined> {
  const saved = getPending("picking");
  return saved && (await tryLoadBook(saved.folder));
}

/** The book being voiced or voiced last with its voice, for /regen; kept across restarts. */
export async function currentNow(): Promise<
  { book: ShelfBook; voice: Voice } | undefined
> {
  const saved = getPending("current");
  const voice = VOICES.find((v) => v.id === saved?.voice);
  const book = saved && (await tryLoadBook(saved.folder));
  return book && voice ? { book, voice } : undefined;
}

export function rememberCurrent(book: ShelfBook, voice: Voice) {
  setPending("current", { folder: book.folder, voice: voice.id });
}

export function clearPicking() {
  setPending("picking", undefined);
}

export async function remaining(
  book: ShelfBook,
  voice: Voice,
): Promise<Chapter[]> {
  const { audioDir } = bookPaths(book.folder, voice.name);
  const all = chapters(book);
  const voiced = await Promise.all(all.map((c) => isVoiced(audioDir, c.name)));
  return all.filter((_, i) => !voiced[i]);
}

/** What is already voiced, the forecast and the buttons with the voices of the book's language; an English book can also be translated. */
export async function offer(ctx: Context, book: ShelfBook, language: Language) {
  setPending("picking", { folder: book.folder });
  const all = chapters(book);
  const voices = voicesFor(language);
  const resume = (
    await Promise.all(
      voices.map(async (v) => {
        const left = (await remaining(book, v)).length;
        return left && left < all.length;
      }),
    )
  ).some(Boolean);
  const text = [
    `❓ ${bold("Which voice?")}\n${escape(bookName(book))}`,
    quote([
      `${all.length} chapters`,
      ...(await voicedSoFar(book, all, voices)),
      ...estimate(all, voices[0]),
    ]),
    ...(resume ? ["Pick the same voice to continue where it stopped."] : []),
  ].join("\n\n");
  const keyboard = new InlineKeyboard();
  for (const voice of voices)
    keyboard.text(voiceLabel(voice.name), `voice:${voice.id}`);
  await ctx.reply(text, { ...HTML, reply_markup: keyboard });
}

/** «Already voiced by «👩 Woman (UA)»: 12 of 71» (HTML) for each voice that has audio of this book. */
export async function voicedSoFar(
  book: ShelfBook,
  all: Chapter[],
  voices: Voice[],
): Promise<string[]> {
  const done = (
    await Promise.all(
      voices.map(async (voice) => ({
        voice,
        count: await voicedCount(book, voice, all),
      })),
    )
  ).filter((d) => d.count);
  return done.map(
    (d) =>
      `Already voiced by «${voiceLabel(d.voice.name)}»: ${d.count} of ${all.length}`,
  );
}

/** The forecast's lines, for a quote. */
export function estimate(todo: Chapter[], voice: Voice): string[] {
  return forecast(
    todo.map((c) => c.text.length),
    voice.provider,
  ).split("\n");
}
