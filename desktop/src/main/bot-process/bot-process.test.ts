import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotProcess as BotProcessType } from "./index";

const appendFile = vi.fn();
const mkdir = vi.fn();
const run = vi.fn();
const findNode24 = vi.fn();
vi.mock("node:fs/promises", () => ({ appendFile, mkdir }));
vi.mock("./run", () => ({ run }));
vi.mock("./node", () => ({ findNode24 }));

const { BotProcess, BOT_PATTERN } = await import("./index");

class FakeChild extends EventEmitter {
  pid = 4242;
  connected = true;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  send = vi.fn();
}

/** pgrep finds nothing: it exits with code 1. */
const noMatch = () => Object.assign(new Error("no match"), { code: 1 });

/** The child is over as Node reports it: `exit`, then `close` once its pipes are drained. */
function ends(
  child: FakeChild,
  code: number | null,
  signal: NodeJS.Signals | null,
) {
  child.emit("exit", code, signal);
  child.emit("close", code, signal);
}

function setup(local = false) {
  const child = new FakeChild();
  const spawn = vi.fn((..._args: unknown[]) => child);
  const bot: BotProcessType = new BotProcess({
    projectDir: "/proj",
    local,
    spawn: spawn as never,
  });
  const states: string[] = [];
  bot.on("state", (s: string) => states.push(s));
  return { bot, child, spawn, states };
}

const killed = vi.spyOn(process, "kill");

beforeEach(() => {
  vi.clearAllMocks();
  killed.mockImplementation(() => true);
  appendFile.mockResolvedValue(undefined);
  mkdir.mockResolvedValue(undefined);
  findNode24.mockResolvedValue("/n/bin/node");
  run.mockRejectedValue(noMatch());
});

afterEach(() => {
  vi.useRealTimers();
});

describe("start", () => {
  it("spawns detached with DZHURA_APP=1, cwd projectDir and no ELECTRON_RUN_AS_NODE", async () => {
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    const { bot, spawn, states } = setup();
    await bot.start();
    vi.unstubAllEnvs();

    expect(spawn).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      Record<string, unknown> & { env: Record<string, string | undefined> },
    ];
    expect(command).toBe("/n/bin/node");
    expect(args).toEqual([
      "/proj/node_modules/tsx/dist/cli.mjs",
      "--env-file-if-exists=.env",
      "src/index.ts",
    ]);
    expect(options).toMatchObject({
      cwd: "/proj",
      detached: true,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    expect(options.env.DZHURA_APP).toBe("1");
    expect(options.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
    expect(options.env.PATH?.startsWith("/n/bin:")).toBe(true);
    expect(states).toEqual(["starting"]);
  });

  it("passes the token as DZHURA_BOT_TOKEN and never as TELEGRAM_BOT_TOKEN", async () => {
    vi.stubEnv("DZHURA_BOT_TOKEN", "from-the-app-env");
    const child = new FakeChild();
    const spawn = vi.fn((..._args: unknown[]) => child);
    const bot = new BotProcess({
      projectDir: "/proj",
      local: false,
      token: "1:secret",
      spawn: spawn as never,
    });
    await bot.start();
    const env = (
      spawn.mock.calls[0] as unknown as [
        string,
        string[],
        { env: Record<string, string | undefined> },
      ]
    )[2].env;
    vi.unstubAllEnvs();
    expect(env.DZHURA_BOT_TOKEN).toBe("1:secret");
    expect(env).not.toHaveProperty("TELEGRAM_BOT_TOKEN");
  });

  it("passes no token when it has none", async () => {
    vi.stubEnv("DZHURA_BOT_TOKEN", "from-the-app-env");
    const { bot, spawn } = setup();
    await bot.start();
    const options = spawn.mock.calls[0]?.[2] as {
      env: Record<string, string | undefined>;
    };
    vi.unstubAllEnvs();
    expect(options.env.DZHURA_BOT_TOKEN).toBeUndefined();
  });

  it("keeps only the lines of the latest start", async () => {
    const { bot, child } = setup();
    await bot.start();
    child.stderr.emit("data", Buffer.from("Error: Missing the bot token\n"));
    expect(bot.log()).toEqual(["Error: Missing the bot token"]);
    ends(child, 1, null);
    await vi.waitFor(() => expect(bot.state).toBe("crashed"));

    const again = new FakeChild();
    (bot as unknown as { spawn: unknown }).spawn = vi.fn(() => again);
    await bot.start();
    expect(bot.log().join("\n")).not.toContain("Missing the bot token");
  });

  it("adds --local when set", async () => {
    const { bot, spawn } = setup(true);
    await bot.start();
    expect(spawn.mock.calls[0]?.[1]).toEqual([
      "/proj/node_modules/tsx/dist/cli.mjs",
      "--env-file-if-exists=.env",
      "src/index.ts",
      "--local",
    ]);
  });

  it("is matched by the pattern that npm start kills", async () => {
    const { bot, spawn } = setup(true);
    await bot.start();
    const [command, args] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
    ];
    expect(BOT_PATTERN).toBe("tsx.* src/[i]ndex.ts");
    expect(new RegExp(BOT_PATTERN).test([command, ...args].join(" "))).toBe(
      true,
    );
  });

  it("goes running on the first chats message and passes every message on", async () => {
    const { bot, child, states } = setup();
    const seen: unknown[] = [];
    bot.on("message", (m: unknown) => seen.push(m));
    await bot.start();

    child.emit("message", { type: "chats", botId: 1, topics: [] });
    child.emit("message", { type: "queue", requestId: "q", busy: false });

    expect(states).toEqual(["starting", "running"]);
    expect(seen).toHaveLength(2);
  });

  it("emits running-elsewhere and does not spawn when an npm start bot runs", async () => {
    run.mockImplementation(async (command: string) => {
      if (command === "pgrep") return "999\n";
      throw new Error(`unexpected ${command}`);
    });
    const { bot, spawn, states } = setup();
    const elsewhere = vi.fn();
    bot.on("running-elsewhere", elsewhere);

    await bot.start();

    expect(run).toHaveBeenCalledWith("pgrep", ["-f", BOT_PATTERN]);
    expect(elsewhere).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
    expect(states).toEqual(["starting", "taken-over"]);
  });

  it("takeOver kills the other bot, waits until it is gone, then spawns", async () => {
    vi.useFakeTimers();
    let alive = 2; // pgrep sees the bot twice, then nothing
    run.mockImplementation(async (command: string) => {
      if (command === "pkill") return "";
      if (alive-- > 0) return "999\n";
      throw noMatch();
    });
    const { bot, spawn } = setup();
    await bot.start(); // pgrep #1: found
    const taking = bot.takeOver();
    await vi.advanceTimersByTimeAsync(1000);
    await taking;

    expect(run).toHaveBeenCalledWith("pkill", ["-f", BOT_PATTERN]);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      when: "Node 24 is missing",
      find: () => findNode24.mockResolvedValue(undefined),
      line: "Node 24 not found: install it with nvm (nvm install 24)",
    },
    {
      when: "finding Node fails",
      find: () => findNode24.mockRejectedValue(new Error("EACCES")),
      line: "Bot failed to start: EACCES",
    },
  ])("is crashed with a log line when $when", async ({ find, line }) => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    find();
    const { bot, spawn, states } = setup();
    await bot.start();

    expect(spawn).not.toHaveBeenCalled();
    expect(states).toEqual(["starting", "crashed"]);
    expect(bot.log().at(-1)).toBe(line);
  });

  it("spawns once for two restarts at the same time", async () => {
    const { bot, spawn } = setup();
    await Promise.all([bot.restart(), bot.restart()]);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("ignores messages from a child that is no longer the bot", async () => {
    const first = new FakeChild();
    const second = new FakeChild();
    const spawn = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const bot = new BotProcess({
      projectDir: "/proj",
      local: false,
      spawn: spawn as never,
    });
    const seen: unknown[] = [];
    bot.on("message", (m: unknown) => seen.push(m));
    await bot.start();
    const restarting = bot.restart();
    ends(first, 0, null);
    await restarting;

    first.emit("message", { type: "status", status: "old" });
    second.emit("message", { type: "status", status: "new" });
    expect(seen).toEqual([{ type: "status", status: "new" }]);
  });

  it("does not spawn a second bot while one runs", async () => {
    const { bot, spawn } = setup();
    await bot.start();
    await bot.start();
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});

describe("log", () => {
  it("appends output to data/app.log and keeps the last 50 lines", async () => {
    const { bot, child } = setup();
    await bot.start();

    const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    child.stdout.emit("data", Buffer.from(`${lines.join("\n")}\n`));
    child.stderr.emit("data", Buffer.from("boom\n"));
    await vi.waitFor(() => expect(appendFile).toHaveBeenCalled());

    expect(mkdir).toHaveBeenCalledWith("/proj/data", { recursive: true });
    expect(appendFile.mock.calls[0]?.[0]).toBe("/proj/data/app.log");
    const log = bot.log();
    expect(log).toHaveLength(50);
    expect(log[0]).toBe("line 11");
    expect(log.at(-1)).toBe("boom");
  });

  it("joins a line split between two chunks", async () => {
    const { bot, child } = setup();
    await bot.start();
    child.stdout.emit("data", Buffer.from("hel"));
    child.stdout.emit("data", Buffer.from("lo\n"));
    expect(bot.log()).toEqual(["hello"]);
  });

  it("logs a write failure and keeps going", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    appendFile.mockRejectedValue(new Error("disk full"));
    const { bot, child } = setup();
    await bot.start();

    child.stdout.emit("data", Buffer.from("hi\n"));
    await vi.waitFor(() => expect(error).toHaveBeenCalled());

    expect(bot.log()).toEqual(["hi"]);
    error.mockRestore();
  });
});

describe("stop", () => {
  it("sends SIGTERM to the group, SIGKILL after 10 s if still alive", async () => {
    vi.useFakeTimers();
    const { bot, child, states } = setup();
    await bot.start();

    const stopping = bot.stop();
    expect(killed).toHaveBeenCalledWith(-4242, "SIGTERM");
    await vi.advanceTimersByTimeAsync(9_999);
    expect(killed).not.toHaveBeenCalledWith(-4242, "SIGKILL");
    await vi.advanceTimersByTimeAsync(1);
    expect(killed).toHaveBeenCalledWith(-4242, "SIGKILL");

    ends(child, null, "SIGKILL");
    await stopping;
    expect(states.at(-1)).toBe("stopped");
  });

  it("does not send SIGKILL when the bot exits in time", async () => {
    vi.useFakeTimers();
    const { bot, child } = setup();
    await bot.start();

    const stopping = bot.stop();
    ends(child, 0, null);
    await stopping;
    await vi.advanceTimersByTimeAsync(20_000);

    expect(killed).toHaveBeenCalledTimes(1);
  });

  it("is a no-op when nothing runs, and a second stop waits for the first", async () => {
    const { bot, child } = setup();
    await bot.stop();
    expect(killed).not.toHaveBeenCalled();

    await bot.start();
    const first = bot.stop();
    const second = bot.stop();
    ends(child, 0, null);
    await Promise.all([first, second]);
    expect(killed).toHaveBeenCalledTimes(1);
  });

  it("copes with a group that is already gone (ESRCH) but not with other errors", async () => {
    const { bot, child } = setup();
    await bot.start();
    killed.mockImplementation(() => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    });
    const stopping = bot.stop();
    ends(child, 0, null);
    await expect(stopping).resolves.toBeUndefined();

    const other = setup();
    await other.bot.start();
    killed.mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    await expect(other.bot.stop()).rejects.toThrow("not permitted");
  });

  it("restart stops, then starts again", async () => {
    const { bot, child, spawn } = setup();
    await bot.start();
    const restarting = bot.restart();
    ends(child, 0, null);
    await restarting;
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});

describe("an exit nobody asked for", () => {
  it("sets crashed and keeps the last log lines", async () => {
    const { bot, child, states } = setup();
    await bot.start();
    child.stderr.emit("data", Buffer.from("TypeError: x is undefined\n"));

    ends(child, 1, null);
    await vi.waitFor(() => expect(states.at(-1)).toBe("crashed"));

    expect(bot.log()).toEqual([
      "TypeError: x is undefined",
      "Bot exited (code 1)",
    ]);
  });

  it("keeps output that arrives after exit but before close", async () => {
    const { bot, child } = setup();
    let logAtCrash: string[] = [];
    bot.on("state", (s: string) => {
      if (s === "crashed") logAtCrash = bot.log();
    });
    await bot.start();
    child.emit("exit", 1, null);
    await new Promise((resolve) => setTimeout(resolve, 10)); // the streams drain later
    child.stderr.emit("data", Buffer.from("Error: the real reason\n"));
    child.emit("close", 1, null);
    await vi.waitFor(() => expect(bot.state).toBe("crashed"));
    expect(logAtCrash).toContain("Error: the real reason");
  });

  it("still crashes when close never comes (the local server holds the pipes)", async () => {
    vi.useFakeTimers();
    const { bot, child, states } = setup();
    await bot.start();
    child.emit("exit", 1, null);

    await vi.advanceTimersByTimeAsync(499);
    expect(states.at(-1)).toBe("starting");
    await vi.advanceTimersByTimeAsync(1);
    expect(states.at(-1)).toBe("crashed");
    expect(bot.log().at(-1)).toBe("Bot exited (code 1)");
  });

  it("sets taken-over when another tsx src/index.ts runs", async () => {
    const { bot, child, states } = setup();
    await bot.start();
    run.mockResolvedValue("999\n"); // pgrep finds a bot after ours exited

    ends(child, 143, "SIGTERM");
    await vi.waitFor(() => expect(states.at(-1)).toBe("taken-over"));
  });

  it("sets crashed when the process cannot be spawned", async () => {
    const { bot, child, states } = setup();
    await bot.start();
    child.emit("error", new Error("spawn ENOENT"));
    expect(states.at(-1)).toBe("crashed");
    expect(bot.log().at(-1)).toBe("Bot failed to start: spawn ENOENT");
  });
});

describe("send", () => {
  it("passes a message to the bot over IPC", async () => {
    const { bot, child } = setup();
    await bot.start();
    bot.send({ type: "text", text: "hi" });
    expect(child.send.mock.calls[0]?.[0]).toEqual({ type: "text", text: "hi" });
  });

  it("drops a message when the bot is not running", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot } = setup();
    bot.send({ type: "text", text: "hi" });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
