/**
 * Stopping the running job: each job runs with its own abort signal, which the runners of child processes (Python,
 * Claude, pandoc) read from the job's async context, so code deep inside the job needs no signal passed down.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** Thrown by a runner whose job was stopped; the queue says so instead of reporting a failure. */
export class StoppedError extends Error {
  constructor() {
    super("Stopped");
    this.name = "StoppedError";
  }
}

/** The running job, as code inside it sees it. */
type Current = { id: number; signal: AbortSignal };

const storage = new AsyncLocalStorage<Current>();

/** Runs `fn` so that `jobSignal()` and `currentJobId()` inside it (and in what it starts) are the job's. */
export function withJob<T>(current: Current, fn: () => T): T {
  return storage.run(current, fn);
}

/** The running job's abort signal; undefined outside a job. */
export function jobSignal(): AbortSignal | undefined {
  return storage.getStore()?.signal;
}

/** The running job's id; undefined outside a job. */
export function currentJobId(): number | undefined {
  return storage.getStore()?.id;
}
