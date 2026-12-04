import { fileURLToPath } from "node:url";
import { runClaude } from "../../lib/claude/claude.ts";
import type { Language } from "../../lib/book/language.ts";
import { stamp } from "../../lib/text/eta.ts";
import type { VideoInfo } from "../../lib/video/info.ts";
import { LEVEL_NAMES, videoUrl } from "../../lib/video/summary.ts";

/** «about» is the description in the message; «summary» is the one .md file (brief, contents, detailed) made on request. */
export type Level = "about" | "summary" | "brief" | "detailed";

/** What Claude gets: the language to write in when not Ukrainian, the video's title, channel and chapters, then the transcript. */
export function summaryInput(
  info: VideoInfo,
  transcript: string,
  language: Language = "uk",
): string {
  return [
    ...(language === "en" ? ["<language>English</language>"] : []),
    "<video>",
    `Title: ${info.title}`,
    ...(info.channel ? [`Channel: ${info.channel}`] : []),
    ...(info.chapters.length
      ? [
          "Chapters:",
          ...info.chapters.map((c) => `[${stamp(c.start)}] ${c.title}`),
        ]
      : []),
    "</video>",
    "<transcript>",
    transcript.trim(),
    "</transcript>",
  ].join("\n");
}

/** «[1:02:05]» → «[1:02:05](https://youtu.be/<id>?t=3725)»; a time already linked stays. */
export function linkTimes(md: string, id: string): string {
  return md.replace(/\[((?:\d+:)?\d+:\d\d)\](?!\()/g, (_, time: string) => {
    const seconds = time
      .split(":")
      .reduce((total, part) => total * 60 + Number(part), 0);
    return `[${time}](${videoUrl(id)}?t=${seconds})`;
  });
}

/** What is summarised: a YouTube video, or a sent recording (`source: "audio"`). */
type Source = VideoInfo & { source?: "audio" };

/** The title, then `heading`, then (for a video) the channel and link, then the reply with linked times; a recording has no link line and its times stay plain. */
function fileMarkdown(
  info: Source,
  id: string,
  reply: string,
  heading = "",
): string {
  const head = `# ${info.title}\n\n${heading}`;
  if (info.source === "audio") return `${head}${reply.trim()}\n`;
  const source = [info.channel, videoUrl(id)].filter(Boolean).join(" · ");
  return `${head}${source}\n\n${linkTimes(reply.trim(), id)}\n`;
}

/**
 * A level's .md file: title, level, channel and link, then Claude's reply with linked times. A recording has no link:
 * no link line, and its times stay plain.
 */
export function levelMarkdown(
  info: Source,
  id: string,
  level: keyof (typeof LEVEL_NAMES)["uk"],
  reply: string,
  language: Language = "uk",
): string {
  return fileMarkdown(
    info,
    id,
    reply,
    `## ${LEVEL_NAMES[language][level]}\n\n`,
  );
}

/** The summary's .md file: title, channel and link, then Claude's reply with linked times. A recording has no link line and its times stay plain. */
export function summaryMarkdown(
  info: Source,
  id: string,
  reply: string,
): string {
  return fileMarkdown(info, id, reply);
}

/** A recording's description from Claude: the title on its first line, then the paragraphs; no title in a single paragraph. */
export function splitTitle(reply: string): { title?: string; about: string } {
  const [first, ...rest] = reply.trim().split(/\n\s*\n/);
  const title = first
    ?.replace(/^#+\s*/, "")
    .replace(/^[«"'“]+|[»"'”]+$/g, "")
    .trim();
  if (!rest.length || !title) return { about: reply.trim() };
  return { title, about: rest.join("\n\n").trim() };
}

/** Asks Claude for one level of the summary of `transcript` in `language`; returns its reply. A recording's description also titles it. */
export function writeLevel(
  level: Level,
  info: Source,
  transcript: string,
  run: typeof runClaude = runClaude,
  language: Language = "uk",
): Promise<string> {
  const name =
    level === "about" && info.source === "audio" ? "about-audio" : level;
  const prompt = fileURLToPath(new URL(`prompt-${name}.md`, import.meta.url));
  return run(prompt, summaryInput(info, transcript, language));
}
