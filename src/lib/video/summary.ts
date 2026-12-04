import { bold, escape } from "../text/format.ts";

/** The heading of each file's level, in the language of its text. */
export const LEVEL_NAMES = {
  uk: { brief: "Стисло", detailed: "Детально" },
  en: { brief: "Brief", detailed: "Detailed" },
} as const;

/** The headings of the summary file's three parts, in the language of its text. */
export const PART_HEADINGS = {
  uk: { brief: "Коротко", contents: "Зміст", detailed: "Детально" },
  en: { brief: "Brief", contents: "Contents", detailed: "Detailed" },
} as const;

/** Telegram's limit for a message's text. */
const MAX_MESSAGE = 4096;

export function videoUrl(id: string): string {
  return `https://youtu.be/${id}`;
}

/** The message: title, the video's link (a sent recording, without `id`, has none) and as many of the description's paragraphs as fit. */
export function aboutMessage(
  title: string,
  about: string,
  id?: string,
): string {
  let text = id
    ? `📝 ${bold(escape(title))}\n${videoUrl(id)}`
    : `🎙 ${bold(escape(title))}`;
  for (const paragraph of about.split(/\n\s*\n/)) {
    const part = `\n\n${escape(paragraph.trim())}`;
    if (!paragraph.trim()) continue;
    if (text.length + part.length > MAX_MESSAGE) break;
    text += part;
  }
  return text;
}
