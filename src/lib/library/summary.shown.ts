import { writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Language } from "../book/language.ts";
import { statOrUndefined } from "../fs/absent.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { withLanguage } from "../text/status.ts";
import { summaryVoices, voiceLabel, type Voice } from "../tts/voice.ts";
import {
  migrateLegacyFiles,
  PARTS,
  partAudioFile,
  summaryFile,
  type Part,
} from "./summary.parts.ts";

/** The languages a summary of the video can be written and voiced in: Ukrainian, and English for an English video. */
export function videoLanguages(info: { language?: string }): Language[] {
  return info.language?.split("-")[0] === "en" ? ["uk", "en"] : ["uk"];
}

/** «Brief Audio (UA)», «Detailed Audio (EN)»: a part's audio named in the slot, the caption and the status. */
export function partName(
  part: Part,
  language: Language,
  kind: "Audio",
): string {
  return withLanguage(
    `${part === "brief" ? "Brief" : "Detailed"} ${kind}`,
    language,
  );
}

/** «Summary (UA)», «Summary (EN)». */
export const summaryName = (language: Language): string =>
  withLanguage("Summary", language);

/** The language the slots show, and the voice of the audio once voiced. */
export type Shown = { language: Language; voice?: string };

/** shown.json: what the slots show (every summary stays on disk). */
const SHOWN_JSON = "shown.json";
const SHOWN = z.object({
  language: z.enum(["uk", "en"]),
  voice: z.string().optional(),
});

/** Whether any part of the summary is voiced by `voice` already. */
async function voiced(dir: string, voice: string): Promise<boolean> {
  for (const part of PARTS)
    if (await statOrUndefined(partAudioFile(dir, part, voice))) return true;
  return false;
}

/** The summary voice of `language` voiced already (any part), the one of `gender` first. */
export async function audioOf(
  dir: string,
  language: Language,
  gender?: Voice["gender"],
): Promise<{ voice: Voice } | undefined> {
  const voices = summaryVoices(language).sort(
    (a, b) => Number(b.gender === gender) - Number(a.gender === gender),
  );
  for (const voice of voices)
    if (await voiced(dir, voice.name)) return { voice };
  return undefined;
}

/**
 * What the slots show: the language saved in shown.json while its summary is there, else the first language written
 * (an old folder's brief and detailed files are merged into the summary first), with its first audio; none before a
 * summary is written. A saved voice stays while some part is voiced by it.
 */
export async function shownSummary(
  dir: string,
  info: { language?: string },
): Promise<Shown | undefined> {
  await migrateLegacyFiles(dir);
  const saved = SHOWN.safeParse(
    await readJsonOrUndefined(path.join(dir, SHOWN_JSON), z.unknown()),
  );
  const written = (language: Language) =>
    statOrUndefined(summaryFile(dir, language));
  if (saved.success && (await written(saved.data.language))) {
    const { language, voice } = saved.data;
    return voice && (await voiced(dir, voice))
      ? { language, voice }
      : { language };
  }
  for (const language of videoLanguages(info))
    if (await written(language))
      return { language, voice: (await audioOf(dir, language))?.voice.name };
  return undefined;
}

/** Makes the slots show `shown`. */
export async function showSummary(dir: string, shown: Shown): Promise<void> {
  await writeFile(path.join(dir, SHOWN_JSON), JSON.stringify(shown, null, 1));
}

type Button = { text: string; data: string };

/** The card's row of buttons: the summary (and its English one for an English video), and the audio menu once a summary is shown. */
export function cardButtons(
  id: string,
  shown: boolean,
  languages: Language[],
): Button[] {
  return [
    { text: "📝 Summary", data: `summary:text:${id}` },
    ...(languages.includes("en")
      ? [{ text: "📝 EN", data: `summary:text:${id}:en` }]
      : []),
    ...(shown ? [{ text: "🎧 Audio", data: `summary:audio:${id}` }] : []),
  ];
}

/** The audio menu: the summary voices of the shown language but the one playing, as a woman or a man, then «← Back» to the card's buttons. */
export function audioMenu(id: string, shown: Shown): Button[][] {
  const voices = summaryVoices(shown.language)
    .filter((v) => v.name !== shown.voice)
    .map((v) => ({
      text: voiceLabel(v.name),
      data: `summary:voice:${id}:${v.name}`,
    }));
  return [
    ...(voices.length ? [voices] : []),
    [{ text: "← Back", data: `summary:back:${id}` }],
  ];
}
