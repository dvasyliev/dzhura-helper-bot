import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { findNode24 } from "./node";
import { botPath } from "./path";
import { run } from "./run";

/** The pattern `npm start` kills the old bot by (the `[i]` keeps pgrep from matching itself). */
export const BOT_PATTERN = "tsx.* src/[i]ndex.ts";

export type BotState =
  "starting" | "running" | "stopped" | "taken-over" | "crashed";

const KILL_AFTER_MS = 10_000;
const LOG_LINES = 50;
const TAKE_OVER_POLL_MS = 200;
const TAKE_OVER_POLLS = 50;
/** How long an exit waits for the last output: the local Bot API server or a job can hold the pipes open for good. */
const DRAIN_MS = 500;

/** Whether pgrep/pkill found no process: they exit with code 1 then, which is an answer, not a failure. */
function isNoMatch(error: unknown): boolean {
  return (error as { code?: unknown }).code === 1;
}

async function otherBotRuns(): Promise<boolean> {
  try {
    await run("pgrep", ["-f", BOT_PATTERN]);
    return true;
  } catch (error) {
    if (isNoMatch(error)) return false;
    throw error;
  }
}

/** Resolves when the child's stdout and stderr have both ended, or its `close` came. */
function outputEnded(child: ChildProcess): Promise<void> {
  const ended = (stream: NodeJS.ReadableStream | null) =>
    new Promise<void>((resolve) => {
      if (!stream) return resolve();
      stream.once("end", () => resolve());
      stream.once("close", () => resolve());
    });
  return Promise.race([
    Promise.all([ended(child.stdout), ended(child.stderr)]).then(() => {}),
    new Promise<void>((resolve) => child.once("close", () => resolve())),
  ]);
}

/** Waits for `drained`, at most `DRAIN_MS`. */
async function withinDrainTime(drained: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    drained,
    new Promise<void>((resolve) => (timer = setTimeout(resolve, DRAIN_MS))),
  ]);
  clearTimeout(timer);
}

function killGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    // ESRCH: the group is already gone, which is what stop wants
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/**
 * The bot as a child of the app: its own process group, an IPC channel for
 * messages, and `data/app.log` for what it prints.
 *
 * Events: `state` (a `BotState`, on every change), `message` (anything the bot
 * sent over IPC, unvalidated) and `running-elsewhere` (an `npm start` bot is
 * running: nothing was started, call `takeOver()` to replace it).
 */
export class BotProcess extends EventEmitter {
  state: BotState = "stopped";
  private readonly projectDir: string;
  /** Whether the bot runs on the local Bot API server; takes effect at the next start. */
  local: boolean;
  /** The bot token the app holds; goes to the bot as `DZHURA_BOT_TOKEN`, which a token in the env file outranks. Takes effect at the next start. */
  token: string | undefined;
  private readonly spawn: typeof nodeSpawn;
  private child: ChildProcess | undefined;
  /** A start that has not spawned yet (it looks for Node 24 and another bot first). */
  private starting: Promise<void> | undefined;
  private stopping = false;
  private exited: Promise<void> | undefined;
  private resolveExited: (() => void) | undefined;
  private killTimer: NodeJS.Timeout | undefined;
  private lines: string[] = [];
  private partial = { stdout: "", stderr: "" };
  private writing: Promise<void> = Promise.resolve();

  constructor(o: {
    projectDir: string;
    local: boolean;
    token?: string;
    spawn?: typeof nodeSpawn;
  }) {
    super();
    this.projectDir = o.projectDir;
    this.local = o.local;
    this.token = o.token;
    this.spawn = o.spawn ?? nodeSpawn;
  }

  log(): string[] {
    return [...this.lines];
  }

  /** Starts the bot; a call while a start is under way waits for that one instead of starting another. */
  start(): Promise<void> {
    if (this.child) return Promise.resolve();
    this.starting ??= this.begin().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async begin(): Promise<void> {
    this.lines = []; // needsToken and the crash panel read only what this start printed
    this.setState("starting");
    const home = homedir();
    try {
      const node = await findNode24(home);
      if (!node) {
        this.addLines([
          "Node 24 not found: install it with nvm (nvm install 24)",
        ]);
        this.setState("crashed");
        return;
      }
      if (await otherBotRuns()) {
        this.setState("taken-over");
        this.emit("running-elsewhere");
        return;
      }
      this.launch(node, home);
    } catch (error) {
      console.error("bot-process: starting the bot failed:", error);
      this.addLines([`Bot failed to start: ${(error as Error).message}`]);
      this.setState("crashed");
    }
  }

  /** Replaces a bot started by `npm start`: kills it, waits until it is gone, starts ours. */
  async takeOver(): Promise<void> {
    try {
      await run("pkill", ["-f", BOT_PATTERN]);
    } catch (error) {
      if (!isNoMatch(error)) throw error;
    }
    for (let i = 0; i < TAKE_OVER_POLLS; i++) {
      if (!(await otherBotRuns())) return this.start();
      await new Promise((resolve) => setTimeout(resolve, TAKE_OVER_POLL_MS));
    }
    throw new Error("The other bot did not stop");
  }

  /** SIGTERM to the whole process group (tsx runs the bot as its own child), SIGKILL after 10 s. Resolves when the bot has exited. */
  async stop(): Promise<void> {
    if (this.starting) await this.starting;
    const { child, exited } = this;
    if (!child?.pid || !exited) return;
    if (!this.stopping) {
      this.stopping = true;
      const pid = child.pid;
      killGroup(pid, "SIGTERM");
      this.killTimer = setTimeout(
        () => killGroup(pid, "SIGKILL"),
        KILL_AFTER_MS,
      );
    }
    await exited;
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  send(m: unknown): void {
    const child = this.child;
    if (!child?.connected) {
      console.error("bot-process: the bot is not running, message not sent");
      return;
    }
    child.send(m as never, (error: Error | null) => {
      if (error)
        console.error("bot-process: sending to the bot failed:", error);
    });
  }

  private launch(node: string, home: string): void {
    const { ELECTRON_RUN_AS_NODE: _removed, ...env } = process.env;
    const args = [
      join(this.projectDir, "node_modules/tsx/dist/cli.mjs"),
      "--env-file-if-exists=.env",
      "src/index.ts",
      ...(this.local ? ["--local"] : []),
    ];
    const child = this.spawn(node, args, {
      cwd: this.projectDir,
      env: {
        ...env,
        PATH: botPath(dirname(node), home),
        DZHURA_APP: "1",
        // Never TELEGRAM_BOT_TOKEN: the bot reads that one first, so a token in the env file keeps winning. Undefined is not passed.
        DZHURA_BOT_TOKEN: this.token,
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      detached: true,
    });
    this.child = child;
    this.stopping = false;
    this.exited = new Promise((resolve) => (this.resolveExited = resolve));

    child.stdout?.on("data", (chunk: Buffer) => this.onOutput("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => this.onOutput("stderr", chunk));
    child.on("message", (m: unknown) => {
      if (this.child !== child) return; // an old bot's last words
      if (
        this.state === "starting" &&
        (m as { type?: unknown })?.type === "chats"
      ) {
        this.setState("running");
      }
      this.emit("message", m);
    });
    child.on("error", (error) => {
      if (this.child !== child) return;
      this.addLines([`Bot failed to start: ${error.message}`]);
      this.finish(child);
      this.setState("crashed");
    });
    // Set up now: the pipes can end before the exit is reported.
    const drained = outputEnded(child);
    child.on("exit", (code, signal) => {
      void this.onExit(child, code, signal, drained);
    });
  }

  private onOutput(stream: "stdout" | "stderr", chunk: Buffer): void {
    const parts = (this.partial[stream] + chunk.toString()).split("\n");
    this.partial[stream] = parts.pop() ?? "";
    if (parts.length > 0) this.addLines(parts);
  }

  private async onExit(
    child: ChildProcess,
    code: number | null,
    signal: NodeJS.Signals | null,
    drained: Promise<void>,
  ): Promise<void> {
    if (this.child !== child) return;
    await withinDrainTime(drained); // the crash's last lines, when they come at all
    const asked = this.stopping;
    this.finish(child);
    for (const stream of ["stdout", "stderr"] as const) {
      if (this.partial[stream]) this.addLines([this.partial[stream]]);
      this.partial[stream] = "";
    }
    if (asked) {
      this.setState("stopped");
      return;
    }
    this.addLines([
      `Bot exited (${code === null ? `signal ${signal}` : `code ${code}`})`,
    ]);
    try {
      this.setState((await otherBotRuns()) ? "taken-over" : "crashed");
    } catch (error) {
      console.error("bot-process: pgrep failed after the bot exited:", error);
      this.setState("crashed");
    }
  }

  /** The child is over: forget it and release whoever waits in `stop()`. */
  private finish(child: ChildProcess): void {
    if (this.child !== child) return;
    clearTimeout(this.killTimer);
    this.child = undefined;
    this.stopping = false;
    this.resolveExited?.();
  }

  private setState(state: BotState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit("state", state);
  }

  /** Keeps the last 50 lines and appends all of them to `data/app.log`; a write failure is logged, never thrown. */
  private addLines(lines: string[]): void {
    this.lines = [...this.lines, ...lines].slice(-LOG_LINES);
    const dir = join(this.projectDir, "data");
    const text = `${lines.join("\n")}\n`;
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(dir, { recursive: true });
        await appendFile(join(dir, "app.log"), text);
      } catch (error) {
        console.error("bot-process: writing data/app.log failed:", error);
      }
    });
  }
}
