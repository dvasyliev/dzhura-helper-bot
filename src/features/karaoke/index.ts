import { Composer, InlineKeyboard, InputFile, type Context } from "grammy";
import { answerPress, clearButtons } from "../../lib/telegram/buttons.ts";
import path from "node:path";
import { ownerId } from "../../lib/telegram/owner.ts";
import {
  bold,
  code as codeHtml,
  escape,
  HTML,
  problem,
  quote,
} from "../../lib/text/format.ts";
import { startJob, stopKeyboard } from "../../lib/jobs/jobs.ts";
import { isMusic, videoInfo } from "../../lib/video/info.ts";
import { youtubeId } from "../../lib/video/link.ts";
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
import {
  estimate,
  expectedMinutes,
  friendly,
  problemsText,
} from "./messages.ts";
import {
  isSeparated,
  runKaraoke,
  type KaraokeEvent,
  type KaraokeJob,
} from "./pipeline.ts";
import { upload, uploading } from "./upload.ts";
import type { Version } from "../../lib/video/version.ts";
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
const NO_LYRICS = {
  not_found: `⚠️ ${bold("Couldn't find the lyrics of this song")}`,
  unreachable: `⚠️ ${bold("The lyrics service (LRCLIB) is unreachable")}`,
  mismatch: `⚠️ ${bold("The lyrics found don't match the singing")}`,
};
/** Telegram splits a long paste into several messages sent one right after another; they are joined. */
const PASTE_WAIT_MS = 1500;
/** Telegram's message limit is 4096 characters; a longer transcript goes as a file. */
const MAX_MESSAGE_CHARS = 4000;
const ANOTHER_SONG =
  "This button is from an earlier song. Send the link again.";
export { enableGenius } from "./pipeline.ts";
export { enableBunny, enableYoutube, youtubeOff } from "./upload.ts";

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

type Clip = { url: string; id: string };
/**
 * The last song that asked for lyrics, re-run with the owner's or the recognized lyrics. Set when it asks, not when a
 * job starts: a job from the queue may start right after it and must not take its lyrics.
 */
let awaiting: (Clip & { versions: Version[] }) | undefined;
/** What Whisper heard in that song. */
let heard = "";
/** Parts of a pasted text waiting for the rest. */
let paste: { parts: string[]; timer: NodeJS.Timeout } | undefined;

const composer = new Composer<Context>();

composer.on("message:text", async (ctx, next) => {
  const text = ctx.message.text;
  if (!awaiting || !(text.includes("\n") || paste)) return next();
  const song = awaiting;
  if (paste) clearTimeout(paste.timer);
  const parts = [...(paste?.parts ?? []), text];
  paste = {
    parts,
    timer: setTimeout(() => {
      paste = undefined;
      void start(ctx, { ...song, lyricsText: parts.join("\n") }).catch(
        console.error,
      );
    }, PASTE_WAIT_MS),
  };
});

const VERSIONS: Record<string, Version[]> = {
  music: ["music"],
  vocals: ["vocals"],
  both: ["music", "vocals"],
};

/** «Which version?» for the video `id`, with the forecast; each button carries the id, so every question keeps its own song. */
async function askVersion(ctx: Context, id: string) {
  const keyboard = new InlineKeyboard()
    .text("🎵 Karaoke", `karaoke:music:${id}`)
    .text("🎤 Vocals", `karaoke:vocals:${id}`)
    .text("🎵🎤 Both", `karaoke:both:${id}`);
  return ctx.reply(
    `❓ ${bold("Which version?")}\n\n${quote([estimate({ separated: await isSeparated(id), youtube: uploading() })])}`,
    { ...HTML, ...replyToOrigin(ctx.chat!.id), reply_markup: keyboard },
  );
}

// The card's «Karaoke» button.
composer.callbackQuery(/^karaoke:open:([\w-]{11})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await clearButtons(ctx);
  await askVersion(ctx, ctx.match[1]);
});

composer.callbackQuery(
  /^karaoke:(music|vocals|both)(?::([\w-]{11}))?$/,
  async (ctx) => {
    // A question sent before the buttons carried the id: the song is in the link it answers.
    const id =
      ctx.match[2] ??
      youtubeId(ctx.callbackQuery.message?.reply_to_message?.text ?? "");
    if (!id) return ctx.answerCallbackQuery("Send the link again.");
    await answerPress(ctx);
    // First: the queue's Cancel or the status's Stop button takes the question's place.
    await clearButtons(ctx);
    const chatId = ctx.chat!.id;
    const question =
      chatId === ownerId() ? ctx.callbackQuery.message?.message_id : undefined;
    await start(
      ctx,
      {
        url: `https://www.youtube.com/watch?v=${id}`,
        id,
        versions: VERSIONS[ctx.match[1]!]!,
      },
      chatId,
      undefined,
      question,
    );
  },
);

composer.callbackQuery(/^karaoke:mytext:(.+)$/, async (ctx) => {
  if (awaiting?.id !== ctx.match[1])
    return ctx.answerCallbackQuery(ANOTHER_SONG);
  await ctx.answerCallbackQuery();
  await clearButtons(ctx);
  await ctx.reply(
    `🎤 ${bold("Send the lyrics")}\nEach line on a new line.`,
    HTML,
  );
});

composer.callbackQuery(/^karaoke:transcript:(.+)$/, async (ctx) => {
  if (!awaiting || awaiting.id !== ctx.match[1])
    return ctx.answerCallbackQuery(ANOTHER_SONG);
  const text = heard;
  await answerPress(ctx);
  await start(ctx, { ...awaiting, useTranscript: true });
  await clearButtons(ctx);
  const intro = `🎤 ${bold("The recognised lyrics")}\nFix them and send them back, and I'll redo the video.`;
  // Collapsed: the lyrics are long, the message stays short until opened.
  const shown = `<blockquote expandable>${escape(text)}</blockquote>`;
  if (shown.length <= MAX_MESSAGE_CHARS)
    return ctx.reply(`${intro}\n\n${shown}`, HTML);
  await ctx.replyWithDocument(
    new InputFile(Buffer.from(text), "transcript.txt"),
    { ...HTML, caption: intro },
  );
});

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
  id: "karaoke",
  title: "🎤 Generate karaoke",
  needs: ["libass"],
  hint: `🎤 ${bold("Generate karaoke")}\nSend a YouTube clip link and I'll make a karaoke video of it.`,
  composer,
  actions: async (input) => {
    if (input.kind !== "youtube") return;
    // A video known not to be music gets a summary instead.
    const info = await videoInfo(input.id);
    if (info && !isMusic(info)) return;
    return {
      buttons: [{ text: "🎤 Karaoke", data: `karaoke:open:${input.id}` }],
      ask: (ctx) => askVersion(ctx, input.id),
    };
  },
};

/**
 * Runs the job in the background in `chatId` (now or after the jobs queued before it), editing one status
 * message, and sends the result or asks for lyrics; `onCancel` runs if it is cancelled while waiting. `question` (a
 * message in the owner's chat) becomes the «In queue» message and then the status, instead of new messages.
 */
async function start(
  ctx: Context,
  job: KaraokeJob,
  chatId = ctx.chat!.id,
  onCancel?: () => Promise<void>,
  question?: number,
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
      question,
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
  startJob(
    ctx.api,
    jobName(name.what, name.title),
    work,
    stopped,
    onCancel,
    question,
  );
}

/** The job's status message with its Stop button: the `question` turned into it, else (none, or it can't be edited) a new one. */
async function showStatus(
  ctx: Context,
  chatId: number,
  text: string,
  question: number | undefined,
): Promise<number> {
  const extra = { ...HTML, reply_markup: stopKeyboard() };
  if (question !== undefined) {
    try {
      await ctx.api.editMessageText(chatId, question, text, extra);
      return question;
    } catch (error) {
      console.error(
        "Karaoke: turning the question into the status failed:",
        error,
      );
    }
  }
  return (await ctx.api.sendMessage(chatId, text, extra)).message_id;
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
  for await (const event of runKaraoke(job)) {
    if ("step" in event) {
      await status(event.step);
    } else if ("needLyrics" in event) {
      awaiting = { url: job.url, id: job.id, versions: job.versions };
      heard = event.transcript;
      const keyboard = new InlineKeyboard()
        .text("✍️ I'll send the lyrics", `karaoke:mytext:${job.id}`)
        .text("🤖 Use the recognised lyrics", `karaoke:transcript:${job.id}`);
      await ctx.api.sendMessage(chatId, NO_LYRICS[event.needLyrics], {
        ...HTML,
        ...replyToOrigin(chatId),
        reply_markup: keyboard,
      });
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
      const spent = `\n\n${spentText({ ms: Date.now() - started })}`;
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
