import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Chapter } from "../../lib/book/tracks.ts";
import { LimitError, runClaude } from "../../lib/claude/claude.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";

const CACHE = z.object({ hash: z.string(), text: z.string() });

/** Whether the text has a digit or a sign that is read as words. */
export function needsSpelling(text: string): boolean {
  return /[\d%°№$€£§]/.test(text);
}

/** Claude's reply is used only when it has no digit, keeps every line and is not cut short. */
export function acceptSpelled(original: string, reply: string): boolean {
  const lines = (s: string) => s.split("\n").length;
  return (
    !/\d/.test(reply) &&
    lines(reply) === lines(original) &&
    reply.length >= original.length * 0.95
  );
}

const hashOf = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function readCache(file: string, hash: string): string | undefined {
  try {
    const cached = CACHE.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    return cached.hash === hash ? cached.text : undefined;
  } catch {
    return undefined; // missing or broken: asked again
  }
}

/**
 * Has Claude spell the numbers of each chapter that has any, in the case the sentence needs, one chapter at a time.
 * The reply is cached in `<textDir>/.numbers/<name>.json` by the hash of the input, so a chapter is asked once, also
 * after a text refresh. A reply that fails the checks, or any error but a limit or a stop, keeps the chapter's text:
 * numbers.py then spells it by rules.
 */
export async function spellNumbers(
  chapters: Chapter[],
  textDir: string,
  run: typeof runClaude = runClaude,
): Promise<Chapter[]> {
  const prompt = fileURLToPath(new URL("prompt-numbers.md", import.meta.url));
  const out: Chapter[] = [];
  for (const chapter of chapters) {
    if (!needsSpelling(chapter.text)) {
      out.push(chapter);
      continue;
    }
    const file = path.join(textDir, ".numbers", `${chapter.name}.json`);
    const hash = hashOf(chapter.text);
    let text = readCache(file, hash);
    if (text === undefined) {
      try {
        const reply = (
          await run(prompt, chapter.text, undefined, { effort: "medium" })
        ).trim();
        if (acceptSpelled(chapter.text, reply)) {
          text = reply;
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify({ hash, text }));
        } else
          console.warn(
            `Numbers «${chapter.name}»: reply rejected, using rules`,
          );
      } catch (error) {
        if (error instanceof LimitError || error instanceof StoppedError)
          throw error;
        console.warn(
          `Numbers «${chapter.name}»: ${String(error)}, using rules`,
        );
      }
    }
    out.push({ ...chapter, text: text ?? chapter.text });
  }
  return out;
}
