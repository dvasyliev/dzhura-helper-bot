import { appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { runClaude } from "../../lib/claude/claude.ts";

const KINDS = [
  "cut-off",
  "overlap",
  "extra-line",
  "missing-line",
  "colours",
  "fill-ahead",
  "fill-behind",
  "other",
] as const;

/** A review that does not answer in this time fails, so a hung one cannot hold the finished videos and the job queue. */
const REVIEW_TIMEOUT_MS = 5 * 60_000;

export type ReviewProblem = {
  /** Video time, «m:ss.ss», as the frame's label has it. */
  at: string;
  kind: (typeof KINDS)[number];
  line: string;
  note: string;
};

const ANSWER = z.array(
  z.object({
    at: z.string(),
    kind: z.string(),
    line: z.string().default(""),
    note: z.string().default(""),
  }),
);

/** Claude's list of problems: the first `[...]` in its reply, whether it stands bare, in a ```json fence or in a sentence; throws when there is none. */
function parseAnswer(reply: string): ReviewProblem[] {
  const json = reply.match(/\[[\s\S]*\]/)?.[0];
  if (!json) throw new Error(`no list in the review: ${reply.slice(0, 200)}`);
  return ANSWER.parse(JSON.parse(json)).map((p) => ({
    ...p,
    kind: KINDS.find((k) => k === p.kind) ?? "other",
  }));
}

/**
 * Claude looks at the contact sheets of a rendered video and lists what does not match `expected` (expected.json beside
 * them). Each problem is also appended to review-log.jsonl in the karaoke data folder, to see over time what the review
 * finds. Rejects when Claude fails or does not answer with the list; a log that cannot be written does not.
 */
export async function reviewStoryboard(
  sheets: string[],
  expected: string,
): Promise<ReviewProblem[]> {
  const storyboard = path.dirname(path.resolve(expected));
  const prompt = fileURLToPath(new URL("review.md", import.meta.url));
  const reply = await runClaude(
    prompt,
    [...sheets, expected].map((f) => path.resolve(f)).join("\n"),
    undefined,
    {
      model: "sonnet",
      tools: ["Read"],
      cwd: storyboard,
      timeoutMs: REVIEW_TIMEOUT_MS,
    },
  );
  const problems = parseAnswer(reply);
  if (problems.length) await log(storyboard, problems);
  return problems;
}

/** Appends the problems to the log; a log that cannot be written is reported and does not lose the review. */
async function log(
  storyboard: string,
  problems: ReviewProblem[],
): Promise<void> {
  const song = path.basename(path.dirname(storyboard));
  const date = new Date().toISOString();
  const lines = problems.map((p) => JSON.stringify({ song, ...p, date }));
  try {
    await appendFile(
      path.join(path.dirname(path.dirname(storyboard)), "review-log.jsonl"),
      lines.join("\n") + "\n",
    );
  } catch (error) {
    console.error("Review log not written:", error);
  }
}
