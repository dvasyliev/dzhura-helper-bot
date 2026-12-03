import path from "node:path";
import { z } from "zod";
import { readdirEntriesOrEmpty, statOrUndefined } from "../../lib/fs/absent.ts";
import { readJsonOrUndefined } from "../../lib/fs/json.ts";
import { KARAOKE_META } from "../../lib/library/karaoke.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";
import { runPython } from "../../lib/python/python.ts";
import type { Version } from "../../lib/video/version.ts";
import { reviewStoryboard, type ReviewProblem } from "./review.ts";

export type KaraokeJob = {
  url: string;
  /** YouTube id; the song's folder is found by it, so a re-sent link reuses finished steps. */
  id: string;
  /** Which karaoke to make, in this order: music only, with the singer's voice, or both. */
  versions: Version[];
  /** Lyrics typed by the owner, one line per line. */
  lyricsText?: string;
  /** Build the karaoke from what Whisper heard. */
  useTranscript?: boolean;
  /** A version made before is not made again (its video is only uploaded). */
  reuse?: boolean;
};

/** What dzhura_helper_bot.karaoke.karaoke prints; `need_lyrics` is read as `needLyrics`. */
const KARAOKE_EVENT = z.union([
  z.object({
    step: z.enum([
      "download",
      "separate",
      "listen",
      "lyrics",
      "align",
      "render",
      "review",
    ]),
  }),
  /** The contact sheets of the first rendered video, for the review; the bot does not pass it on. */
  z.object({
    storyboard: z.object({ sheets: z.array(z.string()), expected: z.string() }),
  }),
  z.object({
    video: z.string(),
    /** The same video in full quality, for YouTube; equals `video` when it fits Telegram. */
    full: z.string(),
    /** Problems the checks measured and could not fix, «m:ss.ss text»; a re-used video has none. */
    problems: z.array(z.string()).optional(),
    // The bot does not read these; Python's Meta may leave them None.
    title: z.string().nullish(),
    duration: z.number().nullish(),
    width: z.number().nullish(),
    height: z.number().nullish(),
  }),
  z
    .object({
      need_lyrics: z.enum(["not_found", "mismatch", "unreachable"]),
      transcript: z.string(),
    })
    .transform(({ need_lyrics, transcript }) => ({
      needLyrics: need_lyrics,
      transcript,
    })),
  z.object({ error: z.string() }),
]);
export type KaraokeEvent = Exclude<
  z.infer<typeof KARAOKE_EVENT>,
  { storyboard: unknown }
>;
type VideoEvent = Extract<KaraokeEvent, { video: string }>;

const DATA_DIR = "data/karaoke";

/** Whether the clip's vocals were split off before: then the karaoke takes about a minute instead of 2–3. */
export async function isSeparated(
  id: string,
  dataDir = DATA_DIR,
): Promise<boolean> {
  for (const folder of await readdirEntriesOrEmpty(dataDir)) {
    if (!folder.isDirectory()) continue;
    const song = path.join(dataDir, folder.name);
    if (!(await statOrUndefined(path.join(song, "stems", "vocals.wav"))))
      continue;
    const meta = await readJsonOrUndefined(
      path.join(song, "meta.json"),
      KARAOKE_META,
    );
    if (meta?.id === id) return true;
  }
  return false;
}

let geniusToken: string | undefined;

/** Lets the karaoke ask Genius who sings, for the duet colours; the entry calls it when the settings have the token. */
export function enableGenius(token: string): void {
  geniusToken = token;
}

/** One run of the Python module dzhura_helper_bot.karaoke.karaoke through uv, yielding what it prints. */
function runPythonJob(job: KaraokeJob, oneColour: boolean) {
  const input = {
    url: job.url,
    id: job.id,
    versions: job.versions,
    data_dir: DATA_DIR,
    lyrics_text: job.lyricsText ?? null,
    use_transcript: job.useTranscript ?? false,
    reuse: job.reuse ?? false,
    genius_token: geniusToken ?? null,
    one_colour: oneColour,
  };
  return runPython("dzhura_helper_bot.karaoke.karaoke", input, {
    schema: KARAOKE_EVENT,
    background: true,
  });
}

/**
 * Makes the videos and has Claude review a storyboard of the first one. The videos are held until the review is done,
 * and then carry what it found in `problems`. When it finds the colours wrong, the videos are made once more with every
 * line in one colour (not reviewed again), and the other findings go with those videos. A review that fails never stops the videos.
 */
export async function* runKaraoke(
  job: KaraokeJob,
): AsyncGenerator<KaraokeEvent> {
  let storyboard: { sheets: string[]; expected: string } | undefined;
  const videos: VideoEvent[] = [];
  for await (const event of runPythonJob(job, false)) {
    if ("storyboard" in event) storyboard = event.storyboard;
    else if ("video" in event) videos.push(event);
    else yield event;
  }
  let found: ReviewProblem[] = [];
  if (storyboard) {
    yield { step: "review" };
    try {
      found = await reviewStoryboard(storyboard.sheets, storyboard.expected);
    } catch (error) {
      if (error instanceof StoppedError) throw error;
      // The review is a bonus: the videos go out with the problems the checks measured.
      console.error("Storyboard review failed:", error);
    }
  }
  // Only the colours change in a re-render, so the times of the other findings still hold.
  const notes = found
    .filter((p) => p.kind !== "colours")
    .map((p) => `${p.at} «${p.line}» ${p.note}`);
  let final = videos;
  const colours = found.find((p) => p.kind === "colours");
  if (colours) {
    const remade: VideoEvent[] = [];
    try {
      for await (const event of runPythonJob({ ...job, reuse: false }, true)) {
        if ("video" in event) remade.push(event);
        else if ("step" in event) yield event;
        else if ("error" in event)
          console.error(`One-colour remake of ${job.id} failed:`, event.error);
        else if ("needLyrics" in event)
          console.error(
            `One-colour remake of ${job.id} asked for lyrics:`,
            event.needLyrics,
          );
      }
    } catch (error) {
      if (error instanceof StoppedError) throw error;
      console.error(`One-colour remake of ${job.id} failed:`, error);
    }
    if (remade.length) final = remade;
    else
      // The first videos are good apart from the colours; the owner is told they may be wrong.
      notes.push(
        `${colours.at} «${colours.line}» ${colours.note} (the colours may be wrong: the one-colour remake failed)`,
      );
  }
  for (const video of final)
    yield notes.length
      ? { ...video, problems: [...(video.problems ?? []), ...notes] }
      : video;
}
