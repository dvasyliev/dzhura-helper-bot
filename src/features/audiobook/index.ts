import { Composer, InlineKeyboard, type Context } from "grammy";
import { bold, code, escape, HTML, quote } from "../../lib/text/format.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { pressedBook } from "../../lib/input/search.ts";
import { findFolder, folderKey } from "../../lib/book/folder-key.ts";
import type { Feature } from "../../lib/feature/types.ts";
import { audiobookName, voiceBook } from "./deliver.ts";
import {
  failureText,
  jobName,
  statusText,
  withLanguage,
} from "../../lib/text/status.ts";
import { clearButtons, replaceButtons } from "../../lib/telegram/buttons.ts";
import { spentText } from "../../lib/claude/ai-usage.ts";
import { notify } from "../../lib/telegram/notify.ts";
import { chapters, type Chapter } from "../../lib/book/tracks.ts";
import type { Book } from "../../lib/book/epub.ts";
import { unfinished } from "./library.ts";
import { getPending } from "../../lib/state/pending.ts";
import { shelf, type ShelfBook } from "../../lib/shelf/shelf.ts";
import { bookPaths, shelfLabel, parseNumbers } from "../../lib/shelf/names.ts";
import { card, voicingBooks } from "./card.ts";
import { extra, languageOf } from "./extra.ts";
import {
  estimate,
  clearPicking,
  currentNow,
  offer,
  pickedBook,
  remaining,
  rememberCurrent,
  SEND_AGAIN,
  voicedSoFar,
} from "./offer.ts";

export { offer, SEND_AGAIN };
import {
  VOICES,
  removeAudio,
  voiceLabel,
  voicesFor,
  type Voice,
} from "../../lib/tts/voice.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";

const ONLY_LANGUAGES = `⚠️ ${bold("I voice only Ukrainian and English books")}`;

/** The highest track number, skipped tracks included: typed numbers are track numbers. */
const lastNumber = (book: Book) => chapters(book, true).length;

/** A reminder when some tracks are not voiced by number. */
const skippedHint = (book: Book) =>
  chapters(book, true).some((c) => c.skipped)
    ? "\nContents, notes, index and sources are voiced with the button on the book's card."
    : "";

const composer = new Composer<Context>();
composer.use(extra);
composer.use(card);

// Voice chosen: the whole rest of the book is voiced.
composer.callbackQuery(/^voice:(.+)$/, async (ctx) => {
  const book = await pickedBook();
  const voice = VOICES.find((v) => v.id === ctx.match[1]);
  if (!book || !voice) {
    await ctx.answerCallbackQuery();
    return ctx.reply(SEND_AGAIN, { ...HTML, ...replyToOrigin(ctx.chat!.id) });
  }
  const todo = await remaining(book, voice);
  if (todo.length) return start(ctx, book, voice, todo);
  await ctx.answerCallbackQuery();
  await clearButtons(ctx);
  rememberCurrent(book, voice);
  await ctx.reply(
    `✅ ${bold(`«${escape(book.title)}» is already voiced by «${voiceLabel(voice.name)}»`)}\nTo re-voice a chapter: /regen 5`,
    HTML,
  );
});

composer.command("regen", async (ctx) => {
  const current = await currentNow();
  if (!current && getPending("current"))
    return ctx.reply(SEND_AGAIN, { ...HTML, ...replyToOrigin(ctx.chat!.id) });
  if (!current)
    return ctx.reply(
      `🎧 ${bold("Re-voice chapters")}\nRe-voices chapters of the book being voiced. First send a book and pick a voice, then /regen with chapter numbers: /regen 5 or /regen 5-7.`,
      HTML,
    );
  const { book, voice } = current;
  const all = chapters(book);
  const numbers = parseNumbers(ctx.match);
  const todo = all.filter((c) => numbers.includes(c.index + 1));
  if (!todo.length)
    return ctx.reply(
      `❓ ${bold(`Which chapters of «${escape(book.title)}» to re-voice with «${voiceLabel(voice.name)}»?`)}\nSend /regen with numbers from 1 to ${lastNumber(book)}: /regen 5 or /regen 5-7.${skippedHint(book)}`,
      HTML,
    );
  const { audioDir } = bookPaths(book.folder, voice.name);
  const chatId = ctx.chat.id;
  const regen = async () => {
    await notify(
      ctx.api,
      chatId,
      `🎧 ${bold("Re-voicing")} ${todo.map((c) => `«${escape(c.name)}»`).join(", ")} with «${voiceLabel(voice.name)}»`,
    );
    for (const c of todo) await removeAudio(audioDir, c.name);
    const started = Date.now();
    await voiceBook(ctx.api, chatId, book, voice, todo, "regen", {
      done: 0,
      total: todo.length,
    });
    await notify(
      ctx.api,
      chatId,
      `${statusText(
        "done",
        withLanguage("Audiobook Chapters", voice.language),
        book.title,
      )}\n\n${spentText({ ms: Date.now() - started })}`,
    );
  };
  startJob(
    ctx.api,
    jobName(withLanguage("Audiobook Chapters", voice.language), book.title),
    regen,
    (error) =>
      notify(
        ctx.api,
        chatId,
        failureText(audiobookName(voice), error, book.title),
        replyToOrigin(chatId),
      ),
  );
});

// A book from the «Not finished» list of the menu.
composer.callbackQuery(/^book:(.+)$/, async (ctx) =>
  pressedBook(ctx, findFolder(ctx.match[1]!, await shelf()), (book) => {
    const language = languageOf(book);
    if (language !== "uk" && language !== "en")
      return ctx.reply(ONLY_LANGUAGES, {
        ...HTML,
        ...replyToOrigin(ctx.chat!.id),
      });
    return offer(ctx, book, language);
  }),
);

export const audiobook: Feature = {
  needs: ["py-audiobook"],
  open: openMenu,
  commands: [
    {
      command: "regen",
      description: "🔁 Re-voice chapters",
    },
  ],
  composer,
  actions: async (input) => {
    if (input.kind !== "book") return;
    const { folder, language } = input;
    if (language !== "uk" && language !== "en") return;
    const book = { ...input.book, folder };
    const key = folderKey(folder);
    return {
      buttons: [
        { text: "🎧 Voice", data: `voice-book:${key}` },
        ...(chapters(book, true).some((c) => c.skipped)
          ? [
              {
                text: "📑 Voice notes and index too",
                data: `voice-extra:${key}`,
              },
            ]
          : []),
      ],
      lines: await voicedSoFar(book, chapters(book), voicesFor(language)),
      ask: (ctx) => offer(ctx, book, language),
    };
  },
};

/** Voices `todo` in the background (now or after the jobs queued before it), the whole rest of the book. */
async function start(
  ctx: Context,
  book: ShelfBook,
  voice: Voice,
  todo: Chapter[],
) {
  const chatId = ctx.chat!.id;
  const key = folderKey(book.folder);
  if (voicingBooks.has(key)) {
    if (ctx.callbackQuery) await ctx.answerCallbackQuery("Already voicing");
    else
      await ctx.reply("🎧 Already voicing this book", {
        ...replyToOrigin(chatId),
      });
    return;
  }
  voicingBooks.add(key);
  const release = async () => void voicingBooks.delete(key);
  const total = chapters(book).length;
  const range =
    todo.length > 1
      ? `from «${escape(todo[0].name)}» to «${escape(todo.at(-1)!.name)}»`
      : `«${escape(todo[0].name)}»`;
  const voiceNow = async () => {
    // Set when the job starts, not when it is queued: /regen re-voices the book being voiced.
    rememberCurrent(book, voice);
    // From the job, so it comes before the status message voiceBook sends.
    await notify(
      ctx.api,
      chatId,
      `🎧 ${bold(`Voicing with «${voiceLabel(voice.name)}»`)}\n${range}\n\n${quote(estimate(todo, voice))}`,
    );
    const started = Date.now();
    await voiceBook(ctx.api, chatId, book, voice, todo, "new", {
      done: total - (await remaining(book, voice)).length,
      total,
    });
    const left = (await remaining(book, voice)).length;
    if (!left)
      return notify(
        ctx.api,
        chatId,
        `${statusText("done", audiobookName(voice), book.title)}\nFiles: ${code(escape(bookPaths(book.folder, voice.name).audioDir))}\n\n${spentText({ ms: Date.now() - started })}`,
      );
  };
  const voiceTodo = async () => {
    try {
      await voiceNow();
    } finally {
      await release();
    }
  };
  const stopped = (error: unknown) =>
    notify(
      ctx.api,
      chatId,
      `${failureText(audiobookName(voice), error, book.title)}\n\nTo continue from here, send the book again or type its title.`,
      replyToOrigin(chatId),
    );
  startJob(
    ctx.api,
    jobName(audiobookName(voice), book.title),
    voiceTodo,
    stopped,
    release,
  );
  clearPicking();
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery();
    // The voice buttons turn into one ⏳; the card's «⏳» handler answers a press.
    await replaceButtons(ctx, [
      {
        text: `⏳ ${voiceLabel(voice.name)}`,
        callback_data: `voice-book-busy:${key}`,
      },
    ]);
  }
}

/** The Books menu button: the most recently touched books that are not voiced to the end. */
async function openMenu(ctx: Context) {
  const books = await unfinished();
  if (!books.length) return;
  const keyboard = InlineKeyboard.from(
    books.map((b) => [
      InlineKeyboard.text(
        `${shelfLabel(b.folder)} · ${b.done}/${b.total}`,
        `book:${folderKey(b.folder)}`,
      ),
    ]),
  );
  await ctx.reply("Not finished audiobooks:", {
    ...HTML,
    reply_markup: keyboard,
  });
}
