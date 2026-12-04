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

/** Claude's reply is used only when it has no digit or sign, keeps every line and no line is cut short. */
export function acceptSpelled(original: string, reply: string): boolean {
  const was = original.split("\n");
  const now = reply.split("\n");
  return (
    !needsSpelling(reply) &&
    was.length === now.length &&
    was.every((line, i) => now[i]!.length >= line.length * 0.95)
  );
}

/** Longest wait for one chapter's reply; a slower one is dropped and the chapter is spelled by rules. */
const CLAUDE_TIMEOUT_MS = 5 * 60_000;
/** Chapters asked at the same time. */
const POOL = 3;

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

/** `fn` over `items`, `limit` at a time; the results are in the order of `items`. */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/**
 * Has Claude spell the numbers of each chapter that has any, in the case the sentence needs, one request per chapter,
 * three chapters at a time. Only the lines with numbers are sent, and the reply goes back in their places. The reply is
 * cached in `<textDir>/.numbers/<name>.json` by the hash of what was sent, so it is asked once. A chapter already
 * prepared by the current version is skipped (its text file wins). A reply that fails the checks, a reply that takes over
 * 5 minutes or any other error keeps the chapter's text: numbers.py then spells it by rules. After a usage limit, or
 * when `claude` is not installed, Claude is not asked for the rest of the run; a stop is rethrown.
 */
export async function spellNumbers(
  chapters: Chapter[],
  textDir: string,
  run: typeof runClaude = runClaude,
): Promise<Chapter[]> {
  const prompt = fileURLToPath(new URL("prompt-numbers.md", import.meta.url));
  /** Set after a usage limit or a missing `claude` (or a stop): no more questions in this run. */
  let off = false;
  const spellOne = async (chapter: Chapter): Promise<Chapter> => {
    const lines = chapter.text.split("\n");
    const picked = lines.flatMap((line, i) => (needsSpelling(line) ? [i] : []));
    if (!picked.length || isPrepared(textDir, chapter.name)) return chapter;
    const sent = picked.map((i) => lines[i]).join("\n");
    const file = path.join(textDir, ".numbers", `${chapter.name}.json`);
    const hash = hashOf(sent);
    let spelled = readCache(file, hash);
    if (spelled === undefined && !off) {
      try {
        const reply = (
          await run(prompt, sent, undefined, {
            effort: "medium",
            timeoutMs: CLAUDE_TIMEOUT_MS,
          })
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
        if (error instanceof StoppedError) {
          off = true;
          throw error;
        }
        if (error instanceof LimitError) {
          if (!off)
            console.warn(
              "Numbers: Claude's usage limit is reached, using rules for the rest",
            );
          off = true;
        } else if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          if (!off)
            console.warn(
              "Numbers: the claude program is not found, using rules for the rest",
            );
          off = true;
        } else
          console.warn(
            `Numbers «${chapter.name}»: ${String(error)}, using rules`,
          );
      }
    }
    if (spelled === undefined) return chapter;
    const back = spelled.split("\n");
    const text = [...lines];
    picked.forEach((at, n) => (text[at] = back[n] ?? lines[at] ?? ""));
    return { ...chapter, text: text.join("\n") };
  };
  return mapPool(chapters, POOL, spellOne);
}
