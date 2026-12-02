import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { runClaude } from "../../lib/claude/claude.ts";
import type { VideoInfo } from "../../lib/video/info.ts";
import { summaryInput } from "./summarize.ts";

/** A word speech recognition misheard: the text as the summary has it, and what it should be. */
const FIXES = z.array(z.object({ wrong: z.string(), right: z.string() }));
type Fix = z.infer<typeof FIXES>[number];

/** Claude's list of fixes; a reply that is not that list means none. */
export function parseFixes(reply: string): Fix[] {
  const json = reply.match(/\[[\s\S]*\]/)?.[0];
  if (!json) return [];
  try {
    const fixes = FIXES.safeParse(JSON.parse(json));
    return fixes.success ? fixes.data : [];
  } catch {
    return []; // not JSON: Claude found nothing to list
  }
}

/** Replaces each fix's exact text everywhere; one that is empty, missing or the same changes nothing. */
export function applyFixes(text: string, fixes: Fix[]): string {
  return fixes.reduce(
    (out, { wrong, right }) =>
      wrong && wrong !== right ? out.replaceAll(wrong, right) : out,
    text,
  );
}

/**
 * Checks Claude's summary `text` against the transcript for words speech recognition misheard (names, brands, terms,
 * one name spelled two ways) and fixes them, before the text is published or voiced. Claude lists the fixes; the code
 * applies only those, so the check cannot rewrite or drop anything.
 */
export async function proofread(
  info: VideoInfo,
  transcript: string,
  text: string,
  run: typeof runClaude,
): Promise<string> {
  const prompt = fileURLToPath(new URL("prompt-proofread.md", import.meta.url));
  const input = [
    summaryInput(info, transcript),
    "<summary>",
    text.trim(),
    "</summary>",
  ].join("\n");
  // Medium effort finds the same fixes as the default in half the time (measured on a 65-minute recording).
  const fixes = parseFixes(
    await run(prompt, input, undefined, { effort: "medium" }),
  );
  if (fixes.length)
    console.log(
      `Proofread «${info.title}»: ${fixes.map((f) => `${f.wrong} → ${f.right}`).join(", ")}`,
    );
  return applyFixes(text, fixes);
}
