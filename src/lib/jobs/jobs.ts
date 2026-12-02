/**
 * Heavy jobs (voicing a book, karaoke and so on) load the Mac, so only one runs at a time; the rest wait in a
 * queue in memory (a restart empties it). A waiting job has a «🕒 In queue» message with a Cancel button, edited
 * as its place changes and deleted when it starts. The running job can be stopped (see `stop.ts`). The job is not
 * awaited by the caller, so the bot keeps answering while it runs.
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
import { currentJobId, StoppedError, withJob } from "./stop.ts";

export { jobSignal } from "./stop.ts";

/** Callback data of the Cancel and Stop buttons; the number is the job's id. */
export const CANCEL_DATA = /^job:cancel:(\d+)$/;
/** Callback data of /queue's Cancel button, which opens the menu of the waiting jobs, and of the menu's Back. */
export const PICK_DATA = "queue:pick";
export const BACK_DATA = "queue:back";
export const STOP_DATA = /^job:stop:(\d+)$/;

type Job = {
  id: number;
  name: string;
  api: Api;
  origin: Origin | undefined;
  run: () => Promise<unknown>;
  onError: (error: unknown) => Promise<unknown>;
  onCancel?: () => Promise<unknown>;
  /** The «In queue» message, once sent. */
  messageId?: number;
  /** The «In queue» message was given by the caller: the job takes it over when it starts. */
  reused: boolean;
  /** Sends and edits of the «In queue» message, one after another. */
  updates: Promise<void>;
  /** Stops the job once it runs. */
  stop: AbortController;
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
        queuedText(job, from + i + 2),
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
  if (!job.reused)
    changeMessage(job, "deleting", (chatId, messageId) =>
      job.api.deleteMessage(chatId, messageId),
    );
  movePlaces(0);
  const { signal } = job.stop;
  void withOrigin(job.origin, () =>
    withJob({ id: job.id, signal }, async () => job.run()),
  )
    .catch((error: unknown) =>
      withOrigin(job.origin, () =>
        // Whatever a stopped job throws comes from the stop, not a failure to report.
        signal.aborted ? sayStopped(job) : job.onError(error),
      ),
    )
    .catch((error: unknown) =>
      console.error(`Jobs: the error handler of «${job.name}» failed:`, error),
    )
    .finally(runNext);
}

/** «⏹ Stopped: <job>» as a reply to the job's origin. */
async function sayStopped(job: Job): Promise<void> {
  await job.api.sendMessage(ownerId(), `⏹ Stopped: ${escape(job.name)}`, {
    ...HTML,
    ...replyToOrigin(ownerId()),
  });
}

/**
 * Runs `job` now when no job runs, else queues it and replies to the update's message with its place. The job
 * and `onError` run with the origin of the update that started it; `onCancel` runs if it is cancelled while waiting.
 * With `messageId` (a message of the owner's chat, such as the question the job answers) that message becomes the
 * «In queue» one instead of a new one, and is left to the job when it starts.
 */
export function startJob(
  api: Api,
  name: string,
  job: () => Promise<unknown>,
  onError: (error: unknown) => Promise<unknown>,
  onCancel?: () => Promise<unknown>,
  messageId?: number,
): void {
  const queued: Job = {
    id: nextId++,
    name,
    api,
    origin: origin(),
    run: job,
    onError,
    onCancel,
    messageId,
    reused: messageId !== undefined,
    updates: Promise.resolve(),
    stop: new AbortController(),
  };
  waiting.push(queued);
  if (!running) return runNext();
  const text = queuedText(queued, waiting.length + 1); // the running job is 1st
  if (queued.reused)
    return changeMessage(queued, "editing", (chatId, id) =>
      api.editMessageText(chatId, id, text, {
        ...HTML,
        reply_markup: cancelKeyboard(queued),
      }),
    );
  const extra = {
    ...HTML,
    ...replyToOrigin(ownerId()),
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

/** True while a job runs or waits. */
export function queueBusy(): boolean {
  return running !== undefined || waiting.length > 0;
}

/** True when `messageId` is the «In queue» message of a waiting job (not a /queue list). */
export function isQueueMessage(messageId: number): boolean {
  return waiting.some((job) => job.messageId === messageId);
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

/**
 * Stops running job `id`: its runners kill their child processes and throw `StoppedError`; it does not call its
 * `onError`. False when it is not running (waiting, done or unknown).
 */
export function stopJob(id: number): boolean {
  if (running?.id !== id) return false;
  running.stop.abort(new StoppedError());
  return true;
}

/** «⏹ Stop» for the job this code runs in, for its progress line; undefined outside a job. */
export function stopKeyboard(): InlineKeyboard | undefined {
  const id = currentJobId();
  return id === undefined
    ? undefined
    : new InlineKeyboard().text("⏹ Stop", `job:stop:${id}`);
}

/** «1. 🔄 <running job>» and «2. 🕒 <waiting job>» lines (HTML) for /queue, or «The queue is empty». */
export function queueText(): string {
  if (!running) return `🕒 ${bold("The queue is empty")}`;
  return [
    `1. 🔄 ${escape(running.name)}`,
    ...waiting.map((job, i) => `${i + 2}. 🕒 ${escape(job.name)}`),
  ].join("\n");
}

/**
 * /queue's buttons: one «✖️ Cancel» while jobs wait; `picking`, the menu it opens, a button per waiting job numbered
 * as in `queueText`, then «⬅️ Back».
 */
export function queueKeyboard(picking = false): InlineKeyboard {
  if (!waiting.length) return InlineKeyboard.from([]);
  if (!picking) return new InlineKeyboard().text("✖️ Cancel", PICK_DATA);
  return InlineKeyboard.from([
    ...waiting.map((job, i) => [
      InlineKeyboard.text(`✖️ ${i + 2}. ${job.name}`, `job:cancel:${job.id}`),
    ]),
    [InlineKeyboard.text("⬅️ Back", BACK_DATA)],
  ]);
}
