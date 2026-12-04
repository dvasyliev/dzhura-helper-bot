import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Chapter } from "../../lib/book/tracks.ts";
import { LimitError, runClaude } from "../../lib/claude/claude.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";

/** Mirror of `PREP_VERSION` in prepare.py (a test keeps them equal): a text of this version is already prepared. */
export const PREP_VERSION = 2;

const CACHE = z.object({ hash: z.string(), text: z.string() });

/** Whether the text has a digit or a sign that is read as words. */
export function needsSpelling(text: string): boolean {
  return /[\d%°№$€£§]/.test(text);
}

/** Claude's reply is used only when it has no digit or sign, keeps every line and is not cut short. */
export function acceptSpelled(original: string, reply: string): boolean {
  const lines = (s: string) => s.split("\n").length;
  return (
    !needsSpelling(reply) &&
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

/** Whether the chapter's text is already prepared by the current version, so its input is ignored. */
function isPrepared(textDir: string, name: string): boolean {
  try {
    if (!fs.existsSync(path.join(textDir, `${name}.txt`))) return false;
    const records: unknown = JSON.parse(
      fs.readFileSync(path.join(textDir, "unsure.json"), "utf8"),
    );
    const record = (records as Record<string, { version?: unknown }> | null)?.[
      `${name}.txt`
    ];
    return record?.version === PREP_VERSION;
  } catch {
    return false; // no record: not skipped
  }
}

/**
 * Has Claude spell the numbers of each chapter that has any, in the case the sentence needs, one request per chapter,
 * one chapter at a time. Only the lines with numbers are sent, and the reply goes back in their places. The reply is
 * cached in `<textDir>/.numbers/<name>.json` by the hash of what was sent, so it is asked once. A chapter already
 * prepared by the current version is skipped (its text file wins). A reply that fails the checks, or any error but a
 * limit or a stop, keeps the chapter's text: numbers.py then spells it by rules.
 */
export async function spellNumbers(
  chapters: Chapter[],
  textDir: string,
  run: typeof runClaude = runClaude,
): Promise<Chapter[]> {
  const prompt = fileURLToPath(new URL("prompt-numbers.md", import.meta.url));
  const out: Chapter[] = [];
  for (const chapter of chapters) {
    const lines = chapter.text.split("\n");
    const picked = lines.flatMap((line, i) => (needsSpelling(line) ? [i] : []));
    if (!picked.length || isPrepared(textDir, chapter.name)) {
      out.push(chapter);
      continue;
    }
    const sent = picked.map((i) => lines[i]).join("\n");
    const file = path.join(textDir, ".numbers", `${chapter.name}.json`);
    const hash = hashOf(sent);
    let spelled = readCache(file, hash);
    if (spelled === undefined) {
      try {
        const reply = (
          await run(prompt, sent, undefined, { effort: "medium" })
        ).trim();
        if (acceptSpelled(sent, reply)) {
          spelled = reply;
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify({ hash, text: spelled }));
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
    if (spelled === undefined) {
      out.push(chapter);
      continue;
    }
    const back = spelled.split("\n");
    const text = [...lines];
    picked.forEach((at, n) => (text[at] = back[n] ?? lines[at] ?? ""));
    out.push({ ...chapter, text: text.join("\n") });
  }
  return out;
}
