import { GrammyError, type Api } from "grammy";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

/** Which Bot API server the bot is logged in to, and when it left the cloud. */
const STATE = z.object({
  mode: z.enum(["cloud", "local"]),
  loggedOutAt: z.number().optional(),
});
type State = z.infer<typeof STATE>;

const STATE_FILE = "data/bot-api.json";
/** After `logOut` the cloud Bot API takes the bot back only after this long (Bot API docs, logOut). */
const CLOUD_LOCKOUT_MS = 10 * 60_000;

async function read(file: string): Promise<State> {
  try {
    return STATE.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { mode: "cloud" }; // never switched
    throw error;
  }
}

async function write(file: string, state: State): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(state));
}

/** Logs the bot out of the cloud Bot API once, so the local server gets every update (Bot API docs, logOut). */
export async function toLocal(
  cloud: Pick<Api, "logOut">,
  file = STATE_FILE,
  now = Date.now,
): Promise<void> {
  if ((await read(file)).mode === "local") return;
  try {
    await cloud.logOut();
  } catch (error) {
    // 401: the cloud no longer knows the bot, it is logged out already.
    if (!(error instanceof GrammyError && error.error_code === 401))
      throw error;
  }
  await write(file, { mode: "local", loggedOutAt: now() });
  console.log(
    "Logged out of the cloud Bot API; the bot now runs on the local server.",
  );
}

/**
 * Brings a bot that ran on the local server back to the cloud: starts the server, logs the bot out of it, stops it, and
 * waits out what is left of the cloud's 10 minutes.
 */
export async function toCloud(
  local: () => Promise<{ api: Pick<Api, "logOut">; stop(): void }>,
  file = STATE_FILE,
  now = Date.now,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<void> {
  const state = await read(file);
  if (state.mode !== "local") return;
  const server = await local();
  try {
    await server.api.logOut();
  } finally {
    server.stop();
  }
  const left = (state.loggedOutAt ?? 0) + CLOUD_LOCKOUT_MS - now();
  if (left > 0) {
    console.log(
      `Telegram takes the bot back on the cloud in ${Math.ceil(left / 60_000)} min; waiting.`,
    );
    await wait(left);
  }
  await write(file, { mode: "cloud" });
  console.log("Back on the cloud Bot API.");
}
