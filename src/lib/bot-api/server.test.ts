import { EventEmitter } from "node:events";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawn = vi.fn();
vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => spawn(...args),
  // `--version` succeeds (the binary is built) and `pkill` finds no orphan.
  execFile: (...args: unknown[]) => {
    const callback = args.at(-1) as (error: unknown, out: object) => void;
    callback(null, { stdout: "", stderr: "" });
  },
}));

describe("startServer", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "bot-api-server-"));
    await mkdir(path.join(root, "real/data/bot-api-bin"), { recursive: true });
    await writeFile(
      path.join(root, "real/data/bot-api-bin/telegram-bot-api"),
      "",
    );
    await mkdir(path.join(root, "project"));
    await symlink(
      path.join(root, "real/data"),
      path.join(root, "project/data"),
    );
    vi.spyOn(process, "cwd").mockReturnValue(path.join(root, "project"));
    vi.resetModules();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    spawn.mockReset();
    await rm(root, { recursive: true, force: true });
  });

  it("gives the sandbox the real paths when data/ is a symlink", async () => {
    spawn.mockImplementation(() => {
      const child = new EventEmitter();
      setImmediate(() => child.emit("exit", 1, null));
      return Object.assign(child, { kill: vi.fn() });
    });
    const { startServer } = await import("./server.ts");

    await expect(startServer({ apiId: "1", apiHash: "h" })).rejects.toThrow(
      "did not start",
    );

    const real = await realpath(path.join(root, "real/data"));
    const [, args, options] = spawn.mock.calls[0] as [
      string,
      string[],
      { cwd: string },
    ];
    const profile = args[1];
    expect(profile).toContain(`(subpath "${real}/bot-api")`);
    expect(profile).toContain(`(subpath "${real}/bot-api-bin")`);
    expect(profile).not.toContain(path.join(root, "project"));
    expect(args[2]).toBe(`${real}/bot-api-bin/telegram-bot-api`);
    expect(options.cwd).toBe(`${real}/bot-api`);
  });
});
