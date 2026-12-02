import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import pRetry, { AbortError } from "p-retry";
import { sandboxProfile } from "./sandbox.ts";

const run = promisify(execFile);

const PORT = 8081;
/** The server's working folder: downloaded files and the bot's session; the only place the sandbox lets it write. */
const DIR = path.resolve("data/bot-api");
const BIN = path.resolve("data/bot-api-bin/telegram-bot-api");
const BUILD = path.resolve("scripts/bot-api-build.sh");

/** `api_id` and `api_hash` from my.telegram.org: the server reads them from its environment. */
export type Credentials = { apiId: string; apiHash: string };

/** A local Bot API server, a child of the bot: `apiRoot` for grammY, `stop` to end it. */
export type Server = { apiRoot: string; stop(): void };

/** Builds the server when its binary is missing or no longer starts (scripts/bot-api-build.sh, 10–20 minutes). */
async function ensureBuilt(): Promise<void> {
  try {
    await run(BIN, ["--version"], { timeout: 10_000 });
    return;
  } catch {
    // missing or broken: build it below
  }
  console.log("Building the local Bot API server, this takes 10–20 minutes…");
  const child = spawn("bash", [BUILD], {
    stdio: "inherit",
    timeout: 60 * 60_000,
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  if (code !== 0)
    throw new Error(`Building the local Bot API server failed (exit ${code})`);
}

/** Ends a server a killed bot left behind on the port. */
async function killOrphan(): Promise<void> {
  try {
    await run("pkill", ["-f", BIN], { timeout: 10_000 });
  } catch (error) {
    if ((error as { code?: number }).code !== 1) throw error; // 1: none was running
  }
}

/**
 * Starts the local Bot API server in a macOS sandbox (see sandbox.ts) on 127.0.0.1 and waits until it answers.
 * The credentials go through the environment, never the command line, where `ps` would show them.
 */
export async function startServer(credentials: Credentials): Promise<Server> {
  await ensureBuilt();
  await mkdir(path.join(DIR, "tmp"), { recursive: true });
  await chmod(DIR, 0o700);
  await killOrphan();
  // The sandbox checks real paths: a symlinked data/ would otherwise fall under the home-folder denial.
  const [dir, bin] = await Promise.all([realpath(DIR), realpath(BIN)]);
  const child = spawn(
    "sandbox-exec",
    [
      "-p",
      sandboxProfile({ bin, dir, home: homedir() }),
      bin,
      "--local",
      "--http-ip-address=127.0.0.1",
      `--http-port=${PORT}`,
      `--dir=${dir}`,
      `--temp-dir=${path.join(dir, "tmp")}`,
    ],
    {
      cwd: dir, // the sandbox hides the folders above it
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env,
        TELEGRAM_API_ID: credentials.apiId,
        TELEGRAM_API_HASH: credentials.apiHash,
      },
    },
  );
  let exited: string | undefined;
  child.once("exit", (code, signal) => {
    exited = `exit ${code ?? signal}`;
    console.error(`The local Bot API server stopped (${exited})`);
  });
  const apiRoot = `http://127.0.0.1:${PORT}`;
  await pRetry(
    async () => {
      if (exited)
        throw new AbortError(
          `The local Bot API server did not start (${exited})`,
        );
      await fetch(apiRoot, { signal: AbortSignal.timeout(1000) });
    },
    { retries: 30, minTimeout: 300, factor: 1 },
  );
  return { apiRoot, stop: () => child.kill() };
}
