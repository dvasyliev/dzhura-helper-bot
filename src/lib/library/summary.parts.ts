import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Language } from "../book/language.ts";
import { readFileOrUndefined, statOrUndefined } from "../fs/absent.ts";
import { PART_HEADINGS } from "../video/summary.ts";

/** The parts of a summary that can be shown or voiced on their own; the contents list is never one. */
export const PARTS = ["brief", "detailed"] as const;
export type Part = (typeof PARTS)[number];

/** The summary of a video in `language`: «summary.md» in Ukrainian, «summary.en.md» in English. */
export function summaryFile(dir: string, language: Language): string {
  return path.join(dir, language === "uk" ? "summary.md" : "summary.en.md");
}

/** The audio of `part` voiced by `voiceName`: «<part> - <Voice>.mp3» (voice.py writes «.part» first). */
export function partAudioFile(
  dir: string,
  part: Part,
  voiceName: string,
): string {
  return path.join(dir, `${part} - ${voiceName}.mp3`);
}

const HEADING = /^(#{1,6})\s+(.*?)\s*$/;

/** The text of `lines` that start with `level` hashes, up to the next heading of that level or a shallower one. */
function sectionOf(lines: string[], from: number, level: number): string[] {
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((line) => {
    const match = HEADING.exec(line);
    return !!match && match[1].length <= level;
  });
  return end === -1 ? rest : rest.slice(0, end);
}

/** The title and the `##` section of `part` (in either language); undefined when the file has no such section. */
export function partMarkdown(md: string, part: Part): string | undefined {
  const lines = md.split("\n");
  const title = lines.find((line) => /^# /.test(line));
  const names: readonly string[] = [
    PART_HEADINGS.uk[part],
    PART_HEADINGS.en[part],
  ];
  const start = lines.findIndex((line) => {
    const match = HEADING.exec(line);
    return match?.[1] === "##" && names.includes(match[2]);
  });
  if (start === -1) return undefined;
  const body = sectionOf(lines, start, 2).join("\n").trim();
  if (!body) return undefined;
  return `${title ? `${title}\n\n` : ""}${body}\n`;
}

/** A legacy level file split into its title, source line and the text after them. */
function splitLegacy(text: string) {
  const lines = text.split("\n");
  const title = lines.find((line) => /^# /.test(line));
  const levelAt = lines.findIndex((line) => /^## /.test(line));
  const body =
    levelAt === -1
      ? lines.filter((line) => line !== title)
      : lines.slice(levelAt + 1);
  const firstTopic = body.findIndex((line) => /^### /.test(line));
  const head = firstTopic === -1 ? body : body.slice(0, firstTopic);
  const sourceAt = head.findIndex((line) => line.trim() !== "");
  const source = sourceAt === -1 ? undefined : head[sourceAt];
  // The prose between the source line and the first topic stays with the topics.
  const intro = sourceAt === -1 ? [] : head.slice(sourceAt + 1);
  const topics = [
    ...intro,
    ...(firstTopic === -1 ? [] : body.slice(firstTopic)),
  ];
  return { title, source, topics };
}

/** Joins the legacy «brief» and «detailed» files of `language` into one summary text; undefined when neither exists. */
async function legacySummary(
  dir: string,
  language: Language,
): Promise<string | undefined> {
  const suffix = language === "uk" ? "" : `.${language}`;
  const brief = await readFileOrUndefined(path.join(dir, `brief${suffix}.md`));
  const detailed = await readFileOrUndefined(
    path.join(dir, `detailed${suffix}.md`),
  );
  if (brief === undefined && detailed === undefined) return undefined;
  const headings = PART_HEADINGS[language];
  const briefParts = brief === undefined ? undefined : splitLegacy(brief);
  const detailedParts =
    detailed === undefined ? undefined : splitLegacy(detailed);
  const first = briefParts ?? detailedParts;
  const blocks = [first?.title, first?.source].filter(
    (block): block is string => !!block,
  );
  const briefText = briefParts?.topics.join("\n").trim();
  if (briefText) blocks.push(`## ${headings.brief}`, briefText);
  if (detailedParts) {
    const topics = detailedParts.topics;
    const contentsAt = topics.findIndex((line) =>
      /^###\s+(Зміст|Contents)\s*$/.test(line),
    );
    const contents = contentsAt === -1 ? [] : sectionOf(topics, contentsAt, 3);
    const rest =
      contentsAt === -1
        ? topics
        : [
            ...topics.slice(0, contentsAt),
            ...topics.slice(contentsAt + 1 + contents.length),
          ];
    if (contents.length > 0) {
      blocks.push(`## ${headings.contents}`, contents.join("\n").trim());
    }
    const detailedText = rest.join("\n").trim();
    if (detailedText) blocks.push(`## ${headings.detailed}`, detailedText);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** Writes «summary.md» / «summary.en.md» from the old «brief» and «detailed» files where it is missing; the old files stay. */
export async function migrateLegacyFiles(dir: string): Promise<void> {
  for (const language of ["uk", "en"] as const) {
    const target = summaryFile(dir, language);
    try {
      if (await statOrUndefined(target)) continue;
      const text = await legacySummary(dir, language);
      if (text !== undefined) await writeFile(target, text);
    } catch (error) {
      console.error(`Could not migrate the summary in ${dir}:`, error);
    }
  }
}
