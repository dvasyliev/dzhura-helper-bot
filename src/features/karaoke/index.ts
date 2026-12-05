import { Composer, InputFile, type Context } from "grammy";
import {
  answerPress,
  clearButtons,
  replaceButton,
} from "../../lib/telegram/buttons.ts";
import path from "node:path";
import { ownerId } from "../../lib/telegram/owner.ts";
import {
  bold,
  code as codeHtml,
  escape,
  HTML,
  problem,
} from "../../lib/text/format.ts";
import { startJob, stopKeyboard } from "../../lib/jobs/jobs.ts";
import { isMusic, videoInfo } from "../../lib/video/info.ts";
import { isMaking, setMaking, syncKaraoke } from "../../lib/library/karaoke.ts";
import type { Feature } from "../../lib/feature/types.ts";
import { leftText } from "../../lib/text/eta.ts";
import { spentText } from "../../lib/claude/ai-usage.ts";
import {
  counter,
  failureText,
  jobName,
  statusText,
  withLanguage,
} from "../../lib/text/status.ts";
import { expectedMinutes, friendly, problemsText } from "./messages.ts";
import {
  isSeparated,
  runKaraoke,
  type KaraokeEvent,
  type KaraokeJob,
} from "./pipeline.ts";
import { upload, uploading } from "./upload.ts";
import type { Version } from "../../lib/video/version.ts";
import { getPending, setPending } from "../../lib/state/pending.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";

const STEPS = {
  download: "Downloading the clip",
  separate: "Separating the vocals",
  listen: "Recognising the singing",
  lyrics: "Looking for the lyrics",
  align: "Fitting the words to the singing",
  render: "Building the video",
  review: "Checking the video",
  upload: "Uploading the video",
} satisfies Record<
  Extract<KaraokeEvent, { step: string }>["step"] | "upload",
  string
>;
/** Telegram shows «sending video…» at the top of the chat for 5 s after each chat action. */
const ACTION_EVERY_MS = 4000;
/** Telegram splits a long paste into several messages sent one right after another; they are joined. */
const PASTE_WAIT_MS = 1500;
/** Telegram's message limit is 4096 characters; a longer transcript goes as a file. */
const MAX_MESSAGE_CHARS = 4000;
export { enableGenius } from "./pipeline.ts";
export { enableBunny, enableYoutube } from "./upload.ts";

/** What a job is called in the statuses: «Karaoke Music (EN)», «Karaoke Music + Vocals (EN)». */
type Named = { what: string; title?: string; language?: string };

/** «Karaoke Music + Vocals (EN)»: the versions a job or one of its videos has. */
function karaokeWhat(versions: Version[], language?: string): string {
  const names = versions.map((v) => (v === "vocals" ? "Vocals" : "Music"));
  return withLanguage(`Karaoke ${names.join(" + ")}`, language);
}

/** The step's number and the number of steps: no upload step without Bunny or YouTube. */
function stepNumber(step: keyof typeof STEPS): [number, number] {
  const steps = Object.keys(STEPS).filter((s) => uploading() || s !== "upload");
  return [steps.indexOf(step) + 1, steps.length];
}

/** «⏳ Processing: Karaoke Music (EN) - Title», then «3/7 · Recognising the singing · ≈2 min left»; without YouTube there is no upload step. */
function stepText(
  step: keyof typeof STEPS,
  minutesLeft: number,
  { what, title }: Named,
): string {
  const [n, of] = stepNumber(step);
  return `${statusText("processing", what, title)}\n${counter(n, of, "steps")} · ${STEPS[step]} · ${leftText(minutesLeft)}`;
}

/** The job's name and the song's title, read from YouTube. */
async function named(job: KaraokeJob): Promise<Named> {
  const info = await videoInfo(job.id);
  return {
    what: karaokeWhat(job.versions, info?.language),
    title: info?.title,
    language: info?.language,
  };
}

/** Parts of a pasted text waiting for the rest. */
let paste: { parts: string[]; timer: NodeJS.Timeout } | undefined;

const composer = new Composer<Context>();

composer.on("message:text", async (ctx, next) => {
  const text = ctx.message.text;
  const song = getPending("awaiting");
  if (!song || !(text.includes("\n") || paste)) return next();
  if (paste) clearTimeout(paste.timer);
  const parts = [...(paste?.parts ?? []), text];
  paste = {
    parts,
    timer: setTimeout(() => {
      paste = undefined;
      setPending("awaiting", undefined);
      void start(ctx, { ...song, lyricsText: parts.join("\n") }).catch(
        console.error,
      );
    }, PASTE_WAIT_MS),
  };
});

/** Makes both versions of the video `id` at once; each press carries its own id, so every song keeps its own job. */
async function makeBoth(ctx: Context, id: string): Promise<void> {
  try {
    await start(ctx, {
      url: `https://www.youtube.com/watch?v=${id}`,
      id,
      versions: ["music", "vocals"],
    });
  } catch (error) {
    pending.delete(id); // nothing was queued
    throw error;
  }
}

/** Videos whose both-versions job was asked for and has not ended: set before any await, so a quick second tap sees it, and while the job still waits in the queue (isMaking only knows a started one). */
const pending = new Set<string>();

/** True while either version of the video `id` is asked for or made: a second press must not start the jobs again. */
function makingAny(id: string): boolean {
  return pending.has(id) || isMaking(id, "music") || isMaking(id, "vocals");
}

// The card's «Karaoke» button: it turns into «⏳ Karaoke» while the jobs run.
composer.callbackQuery(/^karaoke:open:([\w-]{11})$/, async (ctx) => {
  const id = ctx.match[1]!;
  if (makingAny(id)) return ctx.answerCallbackQuery("Being made");
  pending.add(id);
  await answerPress(ctx);
  await replaceButton(ctx, `karaoke:open:${id}`, {
    text: "⏳ Karaoke",
    callback_data: `karaoke:busy:${id}`,
  });
  await makeBoth(ctx, id);
});

// The «⏳ Karaoke» button: still working, or finished and the button goes.
composer.callbackQuery(/^karaoke:busy:([\w-]{11})$/, async (ctx) => {
  if (makingAny(ctx.match[1]!)) return ctx.answerCallbackQuery("Being made");
  await answerPress(ctx);
  await clearButtons(ctx);
});

/** Tells the owner the video is made from the recognised lyrics, and shows them to fix and send back. */
async function showGuessed(ctx: Context, chatId: number, text: string) {
  const intro = `⚠️ ${bold("Couldn't find the lyrics, using the recognised ones")}\nFix them and send them back, and I'll redo the video.`;
  // Collapsed: the lyrics are long, the message stays short until opened.
  const shown = `<blockquote expandable>${escape(text)}</blockquote>`;
  if (intro.length + shown.length + 2 <= MAX_MESSAGE_CHARS)
    return ctx.api.sendMessage(chatId, `${intro}\n\n${shown}`, {
      ...HTML,
      ...replyToOrigin(chatId),
    });
  return ctx.api.sendDocument(
    chatId,
    new InputFile(Buffer.from(text), "transcript.txt"),
    { ...HTML, ...replyToOrigin(chatId), caption: intro },
  );
}

// A library card's «Make» button, pressed in the group; the job reports in the private chat.
composer.callbackQuery(
  /^karaoke:make:([\w-]{11}):(music|vocals)$/,
  async (ctx) => {
    const id = ctx.match[1]!;
    // A second press before the card shows ⏳ would queue the same job again.
    if (isMaking(id, ctx.match[2] as Version))
      return ctx.answerCallbackQuery("Being made");
    const job: KaraokeJob = {
      url: `https://www.youtube.com/watch?v=${id}`,
      id,
      versions: [ctx.match[2] as Version],
      // The card offers «Make» also for a video made but not on YouTube: then it is only uploaded.
      reuse: true,
    };
    // Telegram takes the answer only within seconds; the card sync and the song's lookup below take longer.
    await answerPress(ctx, "Accepted, the progress is in the private chat.");
    // The card shows the first step at once (also while the job waits in the queue); looking the song up before the job starts takes a few seconds.
    await markMaking(ctx, job, "download");
    await start(ctx, job, ownerId(), () => markMaking(ctx, job, undefined));
  },
);

// A card's button of a version a job is making now.
composer.callbackQuery("karaoke:busy", (ctx) =>
  ctx.answerCallbackQuery("Being made"),
);

/** Shows the job's step («3/7») on its versions' buttons on the song's card; undefined: the job ended. */
async function markMaking(
  ctx: Context,
  job: KaraokeJob,
  step: keyof typeof STEPS | undefined,
): Promise<void> {
  const progress = step && stepNumber(step).join("/");
  for (const version of job.versions) setMaking(job.id, version, progress);
  await syncKaraoke(ctx.api).catch((error) => {
    console.error(`Karaoke: syncing the card of ${job.id} failed:`, error);
  });
}

export const karaoke: Feature = {
  needs: ["libass", "py-karaoke"],
  composer,
  actions: async (input) => {
    if (input.kind !== "youtube") return;
    // A video known not to be music gets a summary instead.
    const info = await videoInfo(input.id);
    if (info && !isMusic(info)) return;
    return {
      buttons: [{ text: "🎤 Karaoke", data: `karaoke:open:${input.id}` }],
      ask: async (ctx) => {
        if (makingAny(input.id)) return;
        pending.add(input.id);
        await makeBoth(ctx, input.id);
      },
    };
  },
};

/**
 * Runs the job in the background in `chatId` (now or after the jobs queued before it), editing one status
 * message, and sends the result or asks for lyrics; `onCancel` runs if it is cancelled while waiting.
 */
async function start(
  ctx: Context,
  job: KaraokeJob,
  chatId = ctx.chat!.id,
  onCancel?: () => Promise<void>,
): Promise<void> {
  const expected = expectedMinutes({
    separated: await isSeparated(job.id),
    youtube: uploading(),
    versions: job.versions.length,
  });
  const name = await named(job);
  const work = async () => {
    await markMaking(ctx, job, "download");
    try {
      await run();
    } finally {
      pending.delete(job.id);
      await markMaking(ctx, job, undefined);
    }
  };
  const run = async () => {
    const started = Date.now();
    // Steps take very different times, so the time left is the estimate less the time gone.
    const left = () => Math.max(0, expected - (Date.now() - started) / 60_000);
    const statusId = await showStatus(
      ctx,
      chatId,
      stepText("download", left(), name),
    );
    const working = () =>
      void ctx.api.sendChatAction(chatId, "record_video").catch(() => {}); // only the «recording» hint; the job does not need it
    working();
    const ticker = setInterval(working, ACTION_EVERY_MS);
    try {
      await follow(ctx, chatId, statusId, job, left, name, started);
    } finally {
      clearInterval(ticker);
      await ctx.api.deleteMessage(chatId, statusId).catch(() => {}); // a leftover status line is harmless
    }
  };
  const stopped = (error: unknown) =>
    ctx.api
      .sendMessage(
        chatId,
        failureText(name.what, friendly(error), name.title),
        { ...HTML, ...replyToOrigin(chatId) },
      )
      .then(() => {}, console.error);
  const cancelled = async () => {
    pending.delete(job.id);
    await onCancel?.();
  };
  startJob(ctx.api, jobName(name.what, name.title), work, stopped, cancelled);
}

/** The job's status message with its Stop button. */
async function showStatus(
  ctx: Context,
  chatId: number,
  text: string,
): Promise<number> {
  return (
    await ctx.api.sendMessage(chatId, text, {
      ...HTML,
      reply_markup: stopKeyboard(),
    })
  ).message_id;
}

/** Edits the status message per step and sends each karaoke or the lyrics buttons. */
async function follow(
  ctx: Context,
  chatId: number,
  statusId: number,
  job: KaraokeJob,
  left: () => number,
  label: Named,
  started: number,
) {
  const status = async (step: keyof typeof STEPS) => {
    await ctx.api
      .editMessageText(chatId, statusId, stepText(step, left(), label), {
        ...HTML,
        reply_markup: stopKeyboard(),
      })
      .catch(() => {}); // a missed status edit is shown by the next step
    await markMaking(ctx, job, step);
  };
  // The videos come one per version, in the order of job.versions.
  let made = 0;
  let guessed = false; // the video is made from recognised lyrics, which no site confirmed
  for await (const event of runKaraoke(job)) {
    if ("step" in event) {
      await status(event.step);
    } else if ("guessedLyrics" in event) {
      guessed = true;
      // The last song made from the recognised lyrics, re-run with the lyrics the owner sends. Set when its lyrics are
      // guessed, not when a job starts: a job from the queue may start right after it and must not take its lyrics.
      setPending("awaiting", {
        url: job.url,
        id: job.id,
        versions: job.versions,
      });
      await showGuessed(ctx, chatId, event.guessedLyrics);
    } else if ("error" in event) {
      throw new Error(event.error);
    } else {
      const name = path.basename(event.video, ".mp4");
      const version = job.versions[made++];
      const what = version
        ? karaokeWhat([version], label.language)
        : label.what;
      const { link, notInPlaylist } = await upload(
        ctx,
        chatId,
        { file: event.full, title: name, original: job.url },
        () => status("upload"),
      );
      const spent = `${guessed ? "\n(lyrics recognised, not checked)" : ""}\n\n${spentText({ ms: Date.now() - started })}`;
      const inLibrary = (await syncKaraoke(ctx.api))?.link(
        `${path.basename(path.dirname(event.video))}/song`,
      );
      if (inLibrary) {
        await ctx.api.sendMessage(
          chatId,
          `${statusText("done", what, label.title, inLibrary)}${notInPlaylist ? "\n(not added to the playlist)" : ""}${spent}`,
          HTML,
        );
      } else if (link)
        await ctx.api.sendMessage(chatId, `${link}${spent}`, HTML);
      else await sendVideo(ctx, chatId, event);
      const unchecked = problemsText(event.problems ?? []);
      if (unchecked) await ctx.api.sendMessage(chatId, unchecked, HTML);
    }
  }
}

/** The video itself, when there is no YouTube link to send. */
async function sendVideo(
  ctx: Context,
  chatId: number,
  event: Extract<KaraokeEvent, { video: string }>,
) {
  const { video, title, duration, width, height } = event;
  try {
    await ctx.api.sendVideo(
      chatId,
      new InputFile(video, path.basename(video)),
      {
        ...HTML,
        caption: `🎤 ${bold(escape(title ?? path.parse(video).name))}`,
        duration: duration == null ? undefined : Math.round(duration),
        width: width ?? undefined,
        height: height ?? undefined,
        supports_streaming: true,
      },
    );
  } catch (error) {
    await ctx.api.sendMessage(
      chatId,
      `⚠️ ${bold("Couldn't send the video")}\n${problem(friendly(error))}\nFile: ${codeHtml(escape(video))}`,
      { ...HTML, ...replyToOrigin(chatId) },
    );
  }
}
