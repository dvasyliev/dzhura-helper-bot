/**
 * Heavy jobs (voicing a book, karaoke and so on) load the Mac, so only one runs at a time; the rest wait in a
 * queue in memory (a restart empties it). A waiting job has a «🕒 In queue» message with a Cancel button, edited
 * as its place changes and deleted when it starts. The job is not awaited by the caller, so the bot keeps
 * answering while it runs.
 */
import { InlineKeyboard, type Api } from "grammy";
import {
  origin,
  replyToOrigin,
  withOrigin,
  type Origin,
} from "../telegram/origin.ts";
import { ownerId } from "../telegram/owner.ts";
import { bold, escape, HTML } from "../text/format.ts";

type Job = {
  id: number;
  name: string;
  api: Api;
  origin: Origin | undefined;
  run: () => Promise<void>;
  onError: (error: unknown) => Promise<void>;
  onCancel?: () => Promise<void>;
  /** The «In queue» message, once sent. */
  messageId?: number;
  /** Sends and edits of the «In queue» message, one after another. */
  updates: Promise<void>;
};

let nextId = 1;
let running: Job | undefined;
const waiting: Job[] = [];

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
}

function queuedText(job: Job, place: number): string {
  return `🕒 ${bold(`In queue · ${ordinal(place)}`)}\n${escape(job.name)}`;
}

function cancelKeyboard(job: Job): InlineKeyboard {
  return new InlineKeyboard().text("✖️ Cancel", `job:cancel:${job.id}`);
}

/** Runs `change` on the job's «In queue» message after its earlier changes; a failure is logged, the queue goes on. */
function changeMessage(
  job: Job,
  what: string,
  change: (chatId: number, messageId: number) => Promise<unknown>,
): void {
  job.updates = job.updates.then(async () => {
    if (job.messageId === undefined) return;
    try {
      await change(ownerId(), job.messageId);
    } catch (error) {
      console.error(
        `Jobs: ${what} the queue message of «${job.name}» failed:`,
        error,
      );
    }
  });
}

/** Edits the places of the waiting jobs from index `from` on, after a job before them left the queue. */
function movePlaces(from: number): void {
  waiting.slice(from).forEach((job, i) =>
    changeMessage(job, "editing", (chatId, messageId) =>
      job.api.editMessageText(
        chatId,
        messageId,
        queuedText(job, from + i + 1),
        {
          ...HTML,
          reply_markup: cancelKeyboard(job),
        },
      ),
    ),
  );
}

/** Starts the first waiting job, if any, and runs the next one after it ends, however it ends. */
function runNext(): void {
  const job = waiting.shift();
  running = job;
  if (!job) return;
  changeMessage(job, "deleting", (chatId, messageId) =>
    job.api.deleteMessage(chatId, messageId),
  );
  movePlaces(0);
  void withOrigin(job.origin, job.run)
    .catch((error: unknown) => withOrigin(job.origin, () => job.onError(error)))
    .catch((error: unknown) =>
      console.error(`Jobs: the error handler of «${job.name}» failed:`, error),
    )
    .finally(runNext);
}

/**
 * Runs `job` now when no job runs, else queues it and replies to the update's message with its place. The job
 * and `onError` run with the origin of the update that started it; `onCancel` runs if it is cancelled while waiting.
 */
export function startJob(
  api: Api,
  name: string,
  job: () => Promise<void>,
  onError: (error: unknown) => Promise<void>,
  onCancel?: () => Promise<void>,
): void {
  const queued: Job = {
    id: nextId++,
    name,
    api,
    origin: origin(),
    run: job,
    onError,
    onCancel,
    updates: Promise.resolve(),
  };
  waiting.push(queued);
  if (!running) return runNext();
  const text = queuedText(queued, waiting.length);
  const extra = {
    ...HTML,
    ...replyToOrigin(),
    reply_markup: cancelKeyboard(queued),
  };
  queued.updates = api.sendMessage(ownerId(), text, extra).then(
    (message) => void (queued.messageId = message.message_id),
    (error: unknown) =>
      console.error(
        `Jobs: sending the queue message of «${name}» failed:`,
        error,
      ),
  );
}

/** Drops waiting job `id` and says so in its message; false when it is not waiting (running, done or unknown). */
export function cancelJob(id: number): boolean {
  const index = waiting.findIndex((job) => job.id === id);
  if (index < 0) return false;
  const [job] = waiting.splice(index, 1);
  changeMessage(job!, "editing", (chatId, messageId) =>
    job!.api.editMessageText(
      chatId,
      messageId,
      `✖️ ${bold("Cancelled")}\n${escape(job!.name)}`,
      HTML,
    ),
  );
  movePlaces(index);
  void job!
    .onCancel?.()
    .catch((error: unknown) =>
      console.error(
        `Jobs: undoing the cancelled «${job!.name}» failed:`,
        error,
      ),
    );
  return true;
}

/** «🔄 <running job>» and «🕒 1. <waiting job>» lines (HTML) for /queue, or «The queue is empty». */
export function queueText(): string {
  if (!running) return `🕒 ${bold("The queue is empty")}`;
  return [
    `🔄 ${escape(running.name)}`,
    ...waiting.map((job, i) => `🕒 ${i + 1}. ${escape(job.name)}`),
  ].join("\n");
}

/** A «✖️ Cancel <n>» button per waiting job, numbered as in `queueText`. */
export function queueKeyboard(): InlineKeyboard {
  return InlineKeyboard.from(
    waiting.map((job, i) => [
      InlineKeyboard.text(`✖️ Cancel ${i + 1}`, `job:cancel:${job.id}`),
    ]),
  );
}
