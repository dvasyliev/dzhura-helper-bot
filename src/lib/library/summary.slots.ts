import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { statOrUndefined } from "../fs/absent.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { safeFilename } from "../shelf/names.ts";
import { bold, escape } from "../text/format.ts";
import { stamp } from "../text/eta.ts";
import { statusText } from "../text/status.ts";
import { summaryVoices } from "../tts/voice.ts";
import { PART_HEADINGS } from "../video/summary.ts";
import type { Item } from "./reconcile.ts";
import {
  partMarkdown,
  PARTS,
  partAudioFile,
  summaryFile,
  type Part,
} from "./summary.parts.ts";
import { partName, summaryName, type Shown } from "./summary.shown.ts";

/** Keys (`<id>/summary`, `<id>/audio-brief`) of the slots being made now, each with what it shows meanwhile; in memory, so a restart clears them. */
const making = new Map<string, string>();

/** Marks slot `key` as being made (its placeholder reads «⏳ `label`…»), or no longer. */
export function setMaking(key: string, on: boolean, label = ""): void {
  if (on) making.set(key, label);
  else making.delete(key);
}

/** Whether slot `key` is being made now. */
export function isMaking(key: string): boolean {
  return making.has(key);
}

/** «<part> - <Voice>.json» next to the audio: each section's title and the second of the audio its heading starts at. */
function timecodesFile(dir: string, part: Part, voice: string): string {
  return path.join(dir, `${part} - ${voice}.json`);
}

const TIMECODES = z.array(z.object({ title: z.string(), start: z.number() }));
export type Timecode = z.infer<typeof TIMECODES>[number];

/** Saves the sections of the audio of `part` voiced by `voice`; none removes the file. */
export async function writeTimecodes(
  dir: string,
  part: Part,
  voice: string,
  timecodes: Timecode[],
): Promise<void> {
  const file = timecodesFile(dir, part, voice);
  if (timecodes.length)
    await writeFile(file, JSON.stringify(timecodes, null, 1));
  else await rm(file, { force: true });
}

/** Telegram's limit on a caption, in characters of its text without the HTML tags. */
const MAX_CAPTION = 1024;

/**
 * The caption's first line, then «<b>3:15</b> — Title» per section as long as the caption fits, in a quote shown collapsed:
 * a contents of the audio to seek by hand (Telegram makes times links for videos only).
 */
function withTimecodes(caption: string, timecodes: Timecode[]): string {
  let visible = caption.replace(/<[^>]+>/g, "").length;
  const lines: string[] = [];
  for (const { title, start } of timecodes) {
    const time = stamp(start);
    const length = `${time} — ${title}`.length;
    if (visible + 1 + length > MAX_CAPTION) break;
    lines.push(`${bold(time)} — ${escape(title)}`);
    visible += 1 + length;
  }
  return lines.length
    ? `${caption}\n<blockquote expandable>${lines.join("\n")}</blockquote>`
    : caption;
}

/** The slot's text while it is made («⏳ Processing: …»), else its own. */
function placeholder(key: string, text: string, busy: string): Item {
  return {
    key,
    kind: "text",
    text: making.has(key)
      ? statusText("processing", making.get(key) || busy)
      : text,
  };
}

const IDLE: Record<Part, string> = {
  brief: "🎧 Brief audio",
  detailed: "🎧 Detailed audio",
};

/**
 * The video's slots: the shown summary's document, then the audio of each of its parts, each a placeholder until
 * made, «⏳» while made; the file takes the placeholder's message, so nothing below it moves.
 */
export async function slotItems(
  dir: string,
  info: { id: string; title: string; channel?: string },
  shown: Shown | undefined,
): Promise<Item[]> {
  const summaryKey = `${info.id}/summary`;
  const md = shown && summaryFile(dir, shown.language);
  const mdStats = md && (await statOrUndefined(md));
  const text = md && mdStats ? await readFile(md, "utf8") : undefined;
  if (!shown || !md || !mdStats || text === undefined)
    return [
      placeholder(summaryKey, "📝 Summary", "Summary"),
      ...PARTS.map((part) =>
        placeholder(`${info.id}/audio-${part}`, IDLE[part], "Audio"),
      ),
    ];
  // The colon stays: Telegram and macOS take it in a file name.
  const base = safeFilename(info.title);
  const document: Item = {
    key: summaryKey,
    kind: "document",
    file: md,
    name: `Summary: ${base}.md`,
    size: mdStats.size,
    mtime: mdStats.mtimeMs,
    caption: making.has(summaryKey)
      ? statusText("processing", making.get(summaryKey) || "Summary")
      : `📝 ${bold(summaryName(shown.language))}`,
  };
  const voice = summaryVoices(shown.language).find(
    (v) => v.name === shown.voice,
  );
  const audio: Item[] = [];
  for (const part of PARTS) {
    if (partMarkdown(text, part) === undefined) continue;
    const key = `${info.id}/audio-${part}`;
    const name = partName(part, shown.language, "Audio");
    const label = PART_HEADINGS.en[part];
    const mp3 = voice && partAudioFile(dir, part, voice.name);
    const mp3Stats = mp3 && (await statOrUndefined(mp3));
    if (!voice || !mp3 || !mp3Stats) {
      audio.push(placeholder(key, IDLE[part], name));
      continue;
    }
    audio.push({
      key,
      kind: "audio",
      file: mp3,
      name: `${label}: ${base}.mp3`,
      title: `${label}: ${info.title}`,
      performer: info.channel ?? info.title,
      size: mp3Stats.size,
      mtime: mp3Stats.mtimeMs,
      caption: making.has(key)
        ? statusText("processing", making.get(key) || name)
        : withTimecodes(
            `🎧 ${bold(name)}`,
            (await readJsonOrUndefined(
              timecodesFile(dir, part, voice.name),
              TIMECODES,
            )) ?? [],
          ),
    });
  }
  return [document, ...audio];
}
