import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { statOrUndefined } from "../../lib/fs/absent.ts";
import {
  findVideo,
  newVideoDir,
  renameVideoDir,
  type SummaryMeta,
} from "../../lib/library/summary.ts";
import { runPython } from "../../lib/python/python.ts";
import { videoInfo } from "../../lib/video/info.ts";
import type { Line } from "./status.ts";

const TRANSCRIPT = "transcript.txt";
/** What dzhura_helper_bot.summary.transcript prints: «whisper» before it listens, how far it has listened, then where
 * the text came from, with the language Whisper heard in a recording. */
const TRANSCRIPT_EVENT = z.union([
  z.object({ step: z.literal("whisper") }),
  z.object({ progress: z.number() }),
  z.object({ source: z.string(), language: z.string().nullish() }),
]);

/** The video's or recording's folder, metadata and transcript, read once into that folder. */
export async function prepare(
  id: string,
  line: Line,
): Promise<{ dir: string; info: SummaryMeta; transcript: string }> {
  const found = await findVideo(id);
  let dir = found?.dir;
  let info: SummaryMeta | undefined = found?.info;
  if (!dir || !info) {
    const read = await videoInfo(id);
    if (!read) throw new Error("Couldn't read the video on YouTube");
    info = { id, ...read };
    dir = await newVideoDir(id, read);
  }
  line.title(info.title);
  await line.step("Transcript");
  const audio = info.source === "audio";
  const listening = audio
    ? "Listening to the recording…"
    : "No subtitles, listening to the video…";
  if (!(await statOrUndefined(path.join(dir, TRANSCRIPT)))) {
    const source = audio
      ? (await readdir(dir)).find((name) => name.startsWith("source."))
      : undefined;
    if (audio && !source) throw new Error("The recording's file is missing");
    for await (const event of runPython(
      "dzhura_helper_bot.summary.transcript",
      source ? { file: path.join(dir, source), dir } : { id, dir },
      { schema: TRANSCRIPT_EVENT, background: true },
    ))
      if ("step" in event) await line.step("Transcript", listening);
      else if ("progress" in event)
        await line.step("Transcript", `${listening} ${event.progress}%`);
      else if (audio && event.language) {
        info = { ...info, language: event.language };
        await renameVideoDir(dir, info);
      }
  }
  return {
    dir,
    info,
    transcript: await readFile(path.join(dir, TRANSCRIPT), "utf8"),
  };
}
