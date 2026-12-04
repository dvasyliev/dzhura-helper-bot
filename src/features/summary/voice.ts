import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Language } from "../../lib/book/language.ts";
import { showSummary, writeTimecodes } from "../../lib/library/summary.ts";
import {
  partMarkdown,
  type Part,
  summaryFile,
} from "../../lib/library/summary.parts.ts";
import { voiceChapters, type Voice } from "../../lib/tts/voice.ts";
import { speech } from "./speech.ts";

/**
 * Voices `part` of the summary in `language` with `voice` into «<part> - <Voice>.mp3» at the voice's summary tempo,
 * saves when each of its sections starts, and shows it.
 */
export async function speak(
  dir: string,
  language: Language,
  part: Part,
  voice: Voice,
): Promise<void> {
  const speechDir = path.join(dir, "speech");
  const md = partMarkdown(
    await readFile(summaryFile(dir, language), "utf8"),
    part,
  );
  if (md === undefined) throw new Error(`The summary has no ${part} part`);
  const { text, sections } = speech(md);
  const name = `${part} - ${voice.name}`;
  // voice.py keeps a prepared text it finds; an old one may lack lines of this text, so the times would not match.
  await rm(path.join(speechDir, `${name}.txt`), { force: true });
  await writeTimecodes(dir, part, voice.name, []);
  let starts: number[] = [];
  for await (const event of voiceChapters({
    voice,
    textDir: speechDir,
    audioDir: dir,
    dictionary: path.join(speechDir, "dictionary.txt"),
    chapters: [{ index: 0, name, text }],
    tempo: voice.summaryTempo,
    oneFile: true,
  })) {
    if ("error" in event && event.error) throw new Error(event.error);
    if ("starts" in event && event.starts) starts = event.starts;
  }
  await writeTimecodes(
    dir,
    part,
    voice.name,
    sections.flatMap(({ title, line }) =>
      starts[line] === undefined ? [] : [{ title, start: starts[line] }],
    ),
  );
  await showSummary(dir, { language, voice: voice.name });
}
