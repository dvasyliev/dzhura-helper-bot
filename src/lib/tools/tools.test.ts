import { beforeEach, describe, expect, it, vi } from "vitest";
import { missingFor, missingTools } from "./tools.ts";

/** What each command prints; a command absent here is not installed. */
const installed = vi.hoisted(() => new Map<string, string>());
vi.mock("node:child_process", () => ({
  execFile: (
    command: string,
    args: string[],
    _options: unknown,
    done: (error: Error | null, out?: { stdout: string }) => void,
  ) => {
    const stdout = command === "uv" ? probe(args) : installed.get(command);
    if (stdout === undefined) done(new Error(`spawn ${command} ENOENT`));
    else done(null, { stdout });
  },
}));

/** Sentinel modules the Python probe finds missing; the probe prints their names. */
const pyMissing = vi.hoisted(() => new Set<string>());
let probeFails = false;
const uvCalls: string[][] = [];
function probe(args: string[]): string | undefined {
  uvCalls.push(args);
  if (probeFails) return undefined;
  return args.filter((arg) => pyMissing.has(arg)).join(" ");
}

const WITH_ASS =
  " ... ass               V->V       Render ASS subtitles onto input video using the libass library.\n";

beforeEach(() => {
  installed.clear();
  pyMissing.clear();
  probeFails = false;
  uvCalls.length = 0;
});

describe("missingTools", () => {
  it("is empty when everything is installed and ffmpeg has libass", async () => {
    installed
      .set("ffmpeg", WITH_ASS)
      .set("pandoc", "pandoc 3")
      .set("claude", "2.0");
    expect(await missingTools()).toEqual(new Set());
  });

  it("names libass for an ffmpeg without it", async () => {
    installed
      .set("ffmpeg", " ... scale  V->V\n")
      .set("pandoc", "")
      .set("claude", "");
    expect(await missingTools()).toEqual(new Set(["libass"]));
  });

  it("names ffmpeg and libass when there is no ffmpeg, and every other missing tool", async () => {
    probeFails = true;
    expect(await missingTools()).toEqual(
      new Set([
        "ffmpeg",
        "libass",
        "pandoc",
        "claude",
        "py-audiobook",
        "py-karaoke",
        "py-summary",
        "py-translate",
        "py-pdf",
      ]),
    );
  });

  it("names only the extra whose sentinel does not import", async () => {
    installed
      .set("ffmpeg", WITH_ASS)
      .set("pandoc", "pandoc 3")
      .set("claude", "2.0");
    pyMissing.add("holos_mlx");
    expect(await missingTools()).toEqual(new Set(["py-audiobook"]));
  });

  it("probes without syncing, so it never installs or removes packages", async () => {
    await missingTools();
    expect(uvCalls).toHaveLength(1);
    expect(uvCalls[0]?.slice(0, 4)).toEqual([
      "run",
      "--no-sync",
      "--quiet",
      "python",
    ]);
  });
});

describe("missingFor", () => {
  it("keeps only the tools the feature needs, each with how to install it", () => {
    const missing = new Set(["ffmpeg", "libass", "pandoc"] as const);
    expect(missingFor(["pandoc", "claude"], missing)).toEqual([
      { tool: "pandoc", install: "brew install pandoc" },
    ]);
    expect(missingFor(undefined, missing)).toEqual([]);
  });

  it("tells a missing Python extra how to install it", () => {
    expect(
      missingFor(["py-karaoke", "libass"], new Set(["py-karaoke"] as const)),
    ).toEqual([
      {
        tool: "py-karaoke",
        install: expect.stringContaining("uv sync --inexact --extra karaoke"),
      },
    ]);
  });

  it.each(["audiobook", "karaoke", "summary", "translate", "pdf"] as const)(
    "tells the %s extra to install with --inexact, which removes nothing",
    (name) => {
      const tool = `py-${name}` as const;
      const [entry] = missingFor([tool], new Set([tool]));
      expect(entry?.install).toBe(`uv sync --inexact --extra ${name}`);
    },
  );
});
