/**
 * Heavy jobs (voicing a book, later karaoke and so on) load the Mac, so only one runs at a time.
 * The job is not awaited by the caller, so the bot keeps answering while it runs.
 */
import { origin, withOrigin } from "../telegram/origin.ts";
import { bold, escape } from "../text/format.ts";

let current: string | undefined;

/** Name of the running job, if any. */
export function busyWith(): string | undefined {
  return current;
}

/** «Please wait, X is in progress.» as an HTML message. */
export function busyHtml(): string {
  return `⏳ ${bold("Please wait")}\n${escape(current ?? "Another job")} is in progress.`;
}

/** Starts `job` unless another one is running; returns false if busy. */
export function startJob(
  name: string,
  job: () => Promise<void>,
  onError: (error: unknown) => Promise<void>,
): boolean {
  if (current) return false;
  current = name;
  const captured = origin();
  void withOrigin(captured, job)
    .catch((error: unknown) => withOrigin(captured, () => onError(error)))
    .finally(() => (current = undefined));
  return true;
}
