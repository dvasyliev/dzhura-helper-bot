import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Api } from "grammy";
import { aiMeter, reportAi, spentText } from "../../lib/claude/ai-usage.ts";
import { runClaude } from "../../lib/claude/claude.ts";
import type { Language } from "../../lib/book/language.ts";
import {
  ABOUT_MD,
  renameVideoDir,
  setMaking,
  showSummary,
  summaryName,
} from "../../lib/library/summary.ts";
import { partMarkdown, summaryFile } from "../../lib/library/summary.parts.ts";
import { ownerId } from "../../lib/telegram/owner.ts";
import { deliver } from "./deliver.ts";
import { proofread } from "./proofread.ts";
import type { Line } from "./status.ts";
import {
  splitTitle,
  summaryMarkdown,
  writeLevel,
  type Level,
} from "./summarize.ts";
import { prepare } from "./transcript.ts";

/** The description's name in the status; a summary's comes from its language (see summaryName). */
export const DESCRIPTION = "Video Description";
export const AUDIO_DESCRIPTION = "Audio Description";

/** How an operation is named in the AI usage history. */
const OPERATIONS: Record<Level, string> = {
  about: "📝 Video description",
  summary: "📝 Summary",
};

/** Writes the description or the summary of video `id` with Claude, shows and delivers it, and records the AI usage. */
export async function write(
  api: Api,
  id: string,
  what: Level,
  language: Language,
  line: Line,
): Promise<void> {
  const meter = aiMeter();
  let title = id;
  let name = what === "about" ? DESCRIPTION : summaryName(language);
  let operation = OPERATIONS[what];
  try {
    const prepared = await prepare(id, line);
    const { info, transcript } = prepared;
    let { dir } = prepared;
    const audio = info.source === "audio";
    if (audio && what === "about") {
      name = AUDIO_DESCRIPTION;
      operation = "📝 Audio description";
    }
    title = info.title;
    await line.step(name);
    const run: typeof runClaude = (prompt, input, _onUsage, options) =>
      runClaude(prompt, input, meter.add, options);
    let reply = await writeLevel(what, info, transcript, run, language);
    // Misheard names and terms are fixed before the text is published or voiced.
    reply = await proofread(info, transcript, reply, run);
    if (what === "summary" && partMarkdown(reply, "brief") === undefined)
      throw new Error("Claude's summary has no «Коротко» section");
    if (audio && what === "about") {
      // The recording is titled from what it says; its folder takes the title.
      const split = splitTitle(reply);
      reply = split.about;
      if (split.title) {
        title = split.title;
        line.title(title);
        dir = await renameVideoDir(dir, { ...info, title });
      }
    }
    await writeFile(
      what === "about" ? path.join(dir, ABOUT_MD) : summaryFile(dir, language),
      what === "about" ? `${reply.trim()}\n` : summaryMarkdown(info, id, reply),
    );
    if (what === "summary") await showSummary(dir, { language });
  } finally {
    setMaking(`${id}/summary`, false);
  }
  const { link } = await deliver(api, ownerId(), id, what, undefined, false);
  const label = language === "uk" ? "" : ` (${language.toUpperCase()})`;
  const record = meter.record(`${operation}${label} · ${title}`, link);
  await line.finish(name, link, spentText(record));
  await reportAi(record, { message: false });
}
