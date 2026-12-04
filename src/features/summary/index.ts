import { Composer, type Api, type Context } from "grammy";
import { statOrUndefined } from "../../lib/fs/absent.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { spentText } from "../../lib/claude/ai-usage.ts";
import { ownerId } from "../../lib/telegram/owner.ts";
import { bold, problem } from "../../lib/text/format.ts";
import { jobName, statusText, withLanguage } from "../../lib/text/status.ts";
import { jobSignal, startJob } from "../../lib/jobs/jobs.ts";
import { notify } from "../../lib/telegram/notify.ts";
import { summaryVoices, VOICES, type Voice } from "../../lib/tts/voice.ts";
import type { Language } from "../../lib/book/language.ts";
import {
  ABOUT_MD,
  audioMenu,
  audioOf,
  findVideo,
  partName,
  setMaking,
  showSummary,
  summaryName,
  syncSummaries,
  videoLanguages,
  type Shown,
} from "../../lib/library/summary.ts";
import {
  partAudioFile,
  partMarkdown,
  PARTS,
  summaryFile,
  type Part,
} from "../../lib/library/summary.parts.ts";
import { LimitError } from "../../lib/claude/claude.ts";
import type { Feature } from "../../lib/feature/types.ts";
import { isMusic, videoInfo } from "../../lib/video/info.ts";
import {
  busy,
  exclusive,
  cardOf,
  ID,
  markCard,
  showButtons,
  video,
  type Card,
} from "./card.ts";
import { deliver, deliverLater, type Delivered } from "./deliver.ts";
import { status } from "./status.ts";
import { speak } from "./voice.ts";
import { AUDIO_DESCRIPTION, DESCRIPTION, write } from "./write.ts";
import { isHarmless, replaceButton } from "../../lib/telegram/buttons.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";

const composer = new Composer<Context>();

// On the card: the summary in Ukrainian, or in English, and the audio menu.
composer.callbackQuery(new RegExp(`^summary:text:${ID}(?::(en))?$`), (ctx) => {
  const id = ctx.match[1]!;
  const language: Language = ctx.match[2] ? "en" : "uk";
  return exclusive(ctx, id, async () => {
    const found = await video(id);
    if (!found) return ctx.answerCallbackQuery();
    if (!videoLanguages(found.info).includes(language))
      return ctx.answerCallbackQuery("Unknown language");
    await ctx.answerCallbackQuery();
    await show(
      ctx.api,
      id,
      { language },
      cardOf(ctx, language === "en" ? "en" : "summary"),
    );
  });
});

composer.callbackQuery(new RegExp(`^summary:audio:${ID}$`), async (ctx) => {
  const id = ctx.match[1]!;
  if (busy(id)) return ctx.answerCallbackQuery("Already working on it");
  const found = await video(id);
  if (!found?.shown) return ctx.answerCallbackQuery("Make a summary first");
  await ctx.answerCallbackQuery();
  await showButtons(ctx, audioMenu(found.info.id, found.shown));
});

composer.callbackQuery(new RegExp(`^summary:back:${ID}$`), async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = ctx.match[1]!;
  await markCard(ctx.api, cardOf(ctx, "summary"), id, busy(id));
});

// The card's «⏳» button: still working, or finished and the buttons go back to normal.
composer.callbackQuery(new RegExp(`^summary:busy:${ID}$`), async (ctx) => {
  const id = ctx.match[1]!;
  if (busy(id)) return ctx.answerCallbackQuery("Already working on it");
  await ctx.answerCallbackQuery();
  await markCard(ctx.api, cardOf(ctx, "summary"), id, false);
});

// In the audio menu: a voice for the shown summary; the menu closes at once, the work goes on.
composer.callbackQuery(
  new RegExp(`^summary:voice:${ID}:(\\w+)$`),
  async (ctx) => {
    const id = ctx.match[1]!;
    const voice = VOICES.find((v) => v.summaryTempo && v.name === ctx.match[2]);
    if (!voice) return ctx.answerCallbackQuery("Unknown voice");
    return exclusive(ctx, id, async () => {
      const found = await video(id);
      if (!found?.shown) return ctx.answerCallbackQuery("Make a summary first");
      await ctx.answerCallbackQuery();
      await show(ctx.api, id, { voice }, cardOf(ctx, "audio"));
    });
  },
);

// From the link's card: the description.
const describing = new Set<string>();

composer.callbackQuery(new RegExp(`^summary:${ID}$`), async (ctx) => {
  const id = ctx.match[1]!;
  if (describing.has(id))
    return ctx.answerCallbackQuery("Already working on it");
  describing.add(id);
  const message = ctx.callbackQuery.message;
  const rows = message?.reply_markup?.inline_keyboard;
  const release = async () => {
    describing.delete(id);
    if (message && rows)
      await ctx.api
        .editMessageReplyMarkup(message.chat.id, message.message_id, {
          reply_markup: { inline_keyboard: rows },
        })
        .catch((error: unknown) => {
          if (!isHarmless(error))
            console.error("Restoring the summary button failed:", error);
        });
  };
  try {
    await ctx.answerCallbackQuery();
    await replaceButton(ctx, `summary:${id}`, {
      text: "⏳ Summary",
      callback_data: `summary:${id}`,
    });
    await describe(ctx.api, id, release);
  } catch (error) {
    await release();
    throw error;
  }
});

// Buttons of earlier layouts, still under old messages in the chat.
composer.callbackQuery(/^summary:/, (ctx) =>
  ctx.answerCallbackQuery("This button is outdated"),
);

export const summary: Feature = {
  id: "summary",
  title: "📝 YouTube summary",
  needs: ["claude", "ffmpeg"],
  hint: `📝 ${bold("YouTube summary")}\nSend a YouTube link (not a music clip) and I'll describe it in Ukrainian; a summary and its audio are a button away.`,
  composer,
  actions: async (input) => {
    if (input.kind !== "youtube") return;
    // A music clip gets karaoke instead.
    const info = await videoInfo(input.id);
    if (info && isMusic(info)) return;
    return {
      buttons: [{ text: "📝 Summary", data: `summary:${input.id}` }],
      ask: async (ctx) => {
        if (describing.has(input.id)) {
          await ctx.reply("Already working on it");
          return;
        }
        describing.add(input.id);
        const release = async () => {
          describing.delete(input.id);
        };
        try {
          await describe(ctx.api, input.id, release);
        } catch (error) {
          await release();
          throw error;
        }
      },
    };
  },
};

/** Runs `work` as a job (now or after the jobs queued before it), telling the owner when it fails; `undo` also on a stop. */
async function run(
  api: Api,
  work: () => Promise<void>,
  undo: () => Promise<void> = async () => {},
  failing: { what: string; title?: string } = { what: DESCRIPTION },
): Promise<void> {
  const chatId = ownerId();
  const failed = async (error: unknown) => {
    await undo();
    await notify(
      api,
      chatId,
      error instanceof LimitError
        ? `⚠️ ${bold("Hit the Claude usage limit")}\nTry again after ${error.resetAt.toTimeString().slice(0, 5)}.`
        : `${statusText("failed", failing.what, failing.title)}\n${problem(error)}`,
      replyToOrigin(chatId),
    );
  };
  const job = () =>
    work().catch(async (error: unknown) => {
      if (jobSignal()?.aborted) await undo(); // the queue says it stopped
      throw error;
    });
  startJob(api, jobName(failing.what, failing.title), job, failed, undo);
}

/**
 * Describes video or recording `id` (its card), unless it is described already: then the card is delivered again. A
 * recording's folder (see audio_summary) is made before.
 */
export async function describe(
  api: Api,
  id: string,
  release: () => Promise<void> = async () => {},
): Promise<void> {
  const found = await findVideo(id);
  if (found && (await statOrUndefined(path.join(found.dir, ABOUT_MD)))) {
    await release();
    return deliverLater(api, id, ["about"]);
  }
  const audio = found?.info.source === "audio";
  await run(
    api,
    async () => {
      const line = await status(api);
      try {
        await write(api, id, "about", "uk", line);
      } finally {
        await line.done();
        await release();
      }
    },
    release,
    audio
      ? { what: AUDIO_DESCRIPTION, title: found.info.title }
      : { what: DESCRIPTION },
  );
}

/** The parts of the summary `text` has that `voice` has not voiced yet. */
async function missing(
  dir: string,
  text: string,
  voice: Voice,
): Promise<Part[]> {
  const todo: Part[] = [];
  for (const part of PARTS)
    if (
      partMarkdown(text, part) !== undefined &&
      !(await statOrUndefined(partAudioFile(dir, part, voice.name)))
    )
      todo.push(part);
  return todo;
}

/**
 * Makes video `id` show the summary in `target.language` (written first when it is not) and/or voice it with
 * `target.voice`, both parts one after the other; what is on disk shows at once, the rest is written and voiced in
 * the background with ⏳ in its slots and on the pressed button of `card`. The audio follows a switch of language: the
 * new summary's audio of the same kind of voice, else a voicing of it (Telegram cannot turn an audio back into a
 * placeholder) when audio was shown, else the placeholders.
 */
async function show(
  api: Api,
  id: string,
  target: { language?: Language; voice?: Voice },
  card?: Card,
): Promise<void> {
  const found = await video(id);
  const language = target.language ?? found?.shown?.language;
  if (!found || !language) return;
  const { dir, shown: before } = found;
  const text = await readFile(summaryFile(dir, language), "utf8").catch(
    () => undefined, // not written yet
  );
  const written = text !== undefined;
  const playing = summaryVoices(before?.language ?? "uk").find(
    (v) => v.name === before?.voice,
  );
  // The picked voice, else the new summary's audio of the kind playing now, else that kind to voice it.
  const existing = target.voice
    ? undefined
    : await audioOf(dir, language, playing?.gender);
  const toVoice =
    target.voice ??
    (!existing && language !== before?.language
      ? summaryVoices(language).find((v) => v.gender === playing?.gender)
      : undefined);
  const voice = toVoice ?? existing?.voice;
  const todo = !written
    ? [...PARTS]
    : toVoice
      ? await missing(dir, text, toVoice)
      : [];
  const audible: Part[] = [];
  for (const part of PARTS)
    if (
      voice &&
      written &&
      partMarkdown(text, part) !== undefined &&
      (await statOrUndefined(partAudioFile(dir, part, voice.name)))
    )
      audible.push(part);
  const next: Shown = {
    language,
    ...(audible.length ? { voice: voice?.name } : {}),
  };
  if (written && !todo.length) {
    await showSummary(dir, next);
    await markCard(api, card, id, false);
    const parts: Delivered[] = [
      ...(target.language ? (["summary"] as const) : []),
      ...audible.map((part) => `audio-${part}` as const),
    ];
    return deliverLater(api, id, parts);
  }
  const keys = [`${id}/summary`, ...PARTS.map((part) => `${id}/audio-${part}`)];
  // The slots and the button show ⏳ from the press on, also while the job waits in the queue.
  if (!written) setMaking(keys[0]!, true, summaryName(language));
  // A written summary shows (and is delivered) now, not when the job leaves the queue.
  if (written) {
    await showSummary(dir, next);
    if (target.language)
      deliverLater(api, id, [
        "summary",
        ...audible.map((part) => `audio-${part}` as const),
      ]);
  }
  // The audio slots are busy only when a voice will voice them.
  for (const part of toVoice ? (written ? todo : PARTS) : [])
    setMaking(`${id}/audio-${part}`, true, partName(part, language, "Audio"));
  await markCard(api, card, id, true);
  let produced = false;
  const work = async () => {
    const synced = await syncSummaries(api).catch(console.error);
    const line = await status(
      api,
      found.info.title,
      synced?.link(`${id}/about`),
    );
    try {
      if (!written) {
        await write(api, id, "summary", language, line);
        produced = true;
      }
      if (toVoice) {
        const parts = await missing(
          dir,
          await readFile(summaryFile(dir, language), "utf8"),
          toVoice,
        );
        // A part the summary has no text for is not made.
        for (const part of PARTS)
          if (!parts.includes(part)) setMaking(`${id}/audio-${part}`, false);
        for (const part of parts) {
          const name = partName(part, language, "Audio");
          await line.step(name);
          const started = Date.now();
          await speak(dir, language, part, toVoice);
          produced = true;
          setMaking(`${id}/audio-${part}`, false);
          const { link } = await deliver(
            api,
            ownerId(),
            id,
            `audio-${part}`,
            undefined,
            false,
          );
          await line.finish(
            name,
            link,
            spentText({ ms: Date.now() - started }),
          );
        }
      }
    } finally {
      for (const key of keys) setMaking(key, false);
      await line.done();
      await markCard(api, card, id, false);
    }
  };
  await run(
    api,
    work,
    async () => {
      // The slots show what they showed before, without ⏳, unless something was made.
      if (before && !produced) await showSummary(dir, before);
      for (const key of keys) setMaking(key, false);
      await markCard(api, card, id, false);
      await syncSummaries(api).catch(console.error);
    },
    {
      what: written
        ? withLanguage("Summary Audio", language)
        : summaryName(language),
      title: found.info.title,
    },
  );
}
