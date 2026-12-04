import { chapterName } from "../shelf/names.ts";
import type { VoiceJob } from "../tts/voice.ts";
import type { Book } from "./epub.ts";

/** A track; `title` is its first chapter's title as written in the book, for the audio's title. */
export type Chapter = VoiceJob["chapters"][number] & {
  title: string;
  /** Made only of contents, notes, index or sources: not voiced unless asked for. */
  skipped?: boolean;
};

/** About 10 minutes of HolosTTS audio (≈770 characters a minute). */
export const TRACK_CHARS = 7500;

/** About 2 minutes: a shorter chapter joins the track before it. */
export const MIN_TRACK_CHARS = 1500;

/** HolosTTS reads about this many characters a minute. */
export const CHARS_PER_MINUTE = 770;

type Section = {
  title: string;
  text: string;
  level?: number;
  skipped?: boolean;
};

const NUMBER =
  "\\d+|[ivxlcіхс]+|перш\\p{L}*|друг\\p{L}*|трет\\p{L}*|четверт\\p{L}*|п.ят\\p{L}*|шост\\p{L}*|сьом\\p{L}*|восьм\\p{L}*|дев.ят\\p{L}*|десят\\p{L}*";
/** Roman numerals may be typed with Cyrillic І, Х, С. «Chapter 2», «CHAPTER II», «Part 3», «Розділ 12», «Частина друга», «Книга перша», also «Chapter 1 | X». */
const NAMED_CHAPTER = new RegExp(
  `^(chapter|part|book|розділ|глава|частина|книга)\\s+(${NUMBER})(?![\\p{L}\\d])`,
  "iu",
);
/** «1. X», «1 | X», «1: X»; counts only inside a run 1, 2, 3, …, so numbered questions do not. */
const NUMBERED_TITLE = /^(\d+)\s*[.:|]/;
const MIN_NUMBERED_RUN = 3;
/** What follows the last chapter of a book. */
const BACK_MATTER =
  /^(afterword|epilogue|acknowledg(e)?ments?|about the author|copyright|appendix|bibliography|notes|післямова|епілог|подяки|про автора|копірайт|додаток|примітки|бібліографія)(?![\p{L}\d])/iu;

/** Back matter that is not voiced. */
const SKIPPED_TITLE =
  /^(contents|table of contents|notes|index|sources|references|bibliography|illustration credits|зміст|примітки|покажчик|джерела|джерела ілюстрацій|список літератури|бібліографія)(?![\p{L}\d])/iu;

const isSkippedTitle = (title: string) => SKIPPED_TITLE.test(title.trim());

/**
 * Tracks follow the book's chapters. A top-level chapter is one track, however long, with all its sections. What
 * comes before the first one (about the book, introduction) is one track, and so is the back matter (afterword,
 * acknowledgements, about the author, copyright). A track under MIN_TRACK_CHARS joins the one before it. Top-level chapters are those on the highest level when the book
 * has levels, else those whose titles say so («Chapter 2», «3. Title», «Розділ XII»). With none found, short
 * chapters are joined up to TRACK_CHARS and a longer chapter is a track of its own.
 *
 * A joined chapter's text starts with its title on a line of its own (unless the text already does), which the
 * voice reads with the same pause as any heading.
 */
export function groupChapters(chapters: Section[]): Section[] {
  const { top, nested } = topLevel(chapters);
  const firstTop = top.indexOf(true);
  if (firstTop < 0) return finishTracks(joinShort(chapters));

  const tracks: Part[][] = [];
  let inBackMatter = false;
  let skipping = false;
  chapters.forEach((chapter, i) => {
    const title = chapter.title.trim();
    const back =
      i > firstTop &&
      (top[i] || !nested) &&
      (BACK_MATTER.test(title) || SKIPPED_TITLE.test(title));
    const starts = i === 0 || (back ? !inBackMatter : top[i]);
    if (back) inBackMatter = true;
    else if (top[i]) inBackMatter = false;
    if (starts || back || i < firstTop) skipping = isSkippedTitle(title);
    const part = { chapter, skipped: skipping };
    const last = tracks.at(-1);
    if (last && !starts) last.push(part);
    else tracks.push([part]);
  });
  return finishTracks(joinTiny(tracks));
}

type Part = { chapter: Section; skipped: boolean };

/** The track as it is voiced if nothing is skipped: the first part's text, then each next part with its title. */
function fullText(parts: Part[]): Section {
  const track: Section = {
    title: parts[0]!.chapter.title,
    text: parts[0]!.chapter.text,
  };
  for (const { chapter } of parts.slice(1)) append(track, chapter);
  return track;
}

/**
 * A track under MIN_TRACK_CHARS (counting every part, skipped or not, so the numbering never depends on what is
 * skipped) joins the one before it.
 */
function joinTiny(tracks: Part[][]): Part[][] {
  const joined: { parts: Part[]; whole: Section }[] = [];
  for (const parts of tracks) {
    const whole = fullText(parts);
    const last = joined.at(-1);
    if (last && whole.text.length < MIN_TRACK_CHARS) {
      append(last.whole, whole);
      last.parts.push(...parts);
    } else joined.push({ parts: [...parts], whole });
  }
  return joined.map((j) => j.parts);
}

/**
 * The finished tracks, then one extra skipped track for each run of skipped parts that sits inside a voiced track
 * (an epilogue followed by notes), so the card's button can still voice it. The extra ones come last: the index and
 * name of every other track stay what they were.
 */
function finishTracks(tracks: Part[][]): Section[] {
  return [...tracks.map(finishTrack), ...tracks.flatMap(droppedRuns)];
}

/** The runs of skipped parts that finishTrack leaves out of a track that has voiced parts. */
function droppedRuns(parts: Part[]): Section[] {
  if (parts.every((p) => p.skipped)) return [];
  const runs: Part[][] = [];
  parts.forEach((part, i) => {
    if (!part.skipped) return;
    if (parts[i - 1]?.skipped) runs.at(-1)!.push(part);
    else runs.push([part]);
  });
  return runs.map((run) => {
    const track: Section = {
      title: run[0]!.chapter.title,
      text: withTitle(run[0]!.chapter),
      skipped: true,
    };
    for (const { chapter } of run.slice(1)) append(track, chapter);
    return track;
  });
}

/**
 * The track is named after its first part. Its text is its voiced parts; one made only of skipped parts keeps all
 * its text and is marked skipped.
 */
function finishTrack(parts: Part[]): Section {
  const voiced = parts.filter((p) => !p.skipped);
  const kept = voiced.length > 0 ? voiced : parts;
  const first = kept[0]!;
  const track: Section = {
    title: parts[0]!.chapter.title,
    text: first === parts[0] ? first.chapter.text : withTitle(first.chapter),
  };
  if (voiced.length === 0) track.skipped = true;
  for (const { chapter } of kept.slice(1)) append(track, chapter);
  return track;
}

/** Short chapters joined up to TRACK_CHARS; a longer chapter is a track of its own. */
function joinShort(chapters: Section[]): Part[][] {
  const tracks: { parts: Part[]; whole: Section }[] = [];
  for (const chapter of chapters) {
    const part = { chapter, skipped: isSkippedTitle(chapter.title) };
    const last = tracks.at(-1);
    if (
      last &&
      last.whole.text.length + 1 + withTitle(chapter).length <= TRACK_CHARS
    ) {
      append(last.whole, chapter);
      last.parts.push(part);
    } else
      tracks.push({
        parts: [part],
        whole: { title: chapter.title, text: chapter.text },
      });
  }
  return tracks.map((t) => t.parts);
}

/** Which chapters are top-level: the highest level when levels differ, else the ones whose titles say so. */
function topLevel(chapters: Section[]): { top: boolean[]; nested: boolean } {
  const levels = chapters.map((c) => c.level ?? 1);
  const highest = Math.min(...levels);
  if (levels.some((level) => level !== highest))
    return { top: levels.map((level) => level === highest), nested: true };
  return { top: guessTopLevel(chapters), nested: false };
}

function guessTopLevel(chapters: Section[]): boolean[] {
  const named = chapters.map((c) => NAMED_CHAPTER.test(c.title.trim()));
  // Numbered titles that continue the run 1, 2, 3, …
  const run: number[] = [];
  chapters.forEach((c, i) => {
    const number = Number(c.title.trim().match(NUMBERED_TITLE)?.[1]);
    if (number === run.length + 1) run.push(i);
  });
  if (run.length >= MIN_NUMBERED_RUN) for (const i of run) named[i] = true;
  return named;
}

function append(track: Section, chapter: Section): void {
  track.text += `\n${withTitle(chapter)}`;
}

/** The chapter's text with its title as the first line. */
function withTitle(chapter: Section): string {
  return startsWithTitle(chapter)
    ? chapter.text
    : `${chapter.title}\n${chapter.text}`;
}

/** «Частина друга», «PART II», «Книга третя» alone on a line: the start of one of the book's own parts. */
const BOOK_PART = new RegExp(
  `^(part|book|частина|книга)\\s+(${NUMBER})$`,
  "iu",
);

/**
 * The book's own part each track is in («Частина друга», «PART II», «Книга третя»): a part starts at a track whose
 * first line is its heading, and lasts until the next; undefined before the first, or in a book without parts.
 */
export function bookParts(tracks: { text: string }[]): (string | undefined)[] {
  let part: string | undefined;
  return tracks.map((track) => {
    const first = track.text.split("\n", 1)[0]!.trim();
    if (BOOK_PART.test(first)) part = first;
    return part;
  });
}

function startsWithTitle({ title, text }: Section): boolean {
  return text.split("\n", 1)[0].trim() === title.trim();
}

/** Removes web addresses (and the space before them) and lines left empty; sentence punctuation after one stays. */
export function stripUrls(text: string): string {
  const url =
    /[ \t]*(?:https?:\/\/|(?<![\p{L}\d])www\.)\S+?(?=[.,;:!?)»”"]*(?:\s|$))/giu;
  return text
    .split("\n")
    .flatMap((line) => {
      const cleaned = line.replace(url, "");
      if (cleaned === line) return [line];
      const tidy = cleaned.replace(/ {2,}/g, " ").replace(/^ +/, "");
      return tidy.replace(/^[.,;:!?)»”" ]+$/u, "").trim() ? [tidy] : [];
    })
    .join("\n");
}

/**
 * The book's tracks: short chapters joined up to about 10 minutes of audio each (see groupChapters). A track made
 * only of contents, notes, index or sources is left out unless `withSkipped`; `index` and `name` count every track.
 */
export function chapters(book: Book, withSkipped = false): Chapter[] {
  return groupChapters(book.chapters)
    .map((c, index) => ({
      index,
      name: chapterName(index + 1, c.title),
      text: stripUrls(c.text),
      title: c.title,
      skipped: c.skipped ?? false,
    }))
    .filter((c) => withSkipped || !c.skipped);
}
