import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { z } from "zod";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LimitError, runClaude } from "../../lib/claude/claude.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";
import { runPython } from "../../lib/python/python.ts";
import { enableGenius, isSeparated, runKaraoke } from "./pipeline.ts";

vi.mock("../../lib/python/python.ts", () => ({ runPython: vi.fn() }));
vi.mock("../../lib/claude/claude.ts", async (original) => ({
  ...(await original<typeof import("../../lib/claude/claude.ts")>()),
  runClaude: vi.fn(),
}));

describe("runKaraoke events", () => {
  it("accepts need_lyrics «unreachable» and reads it as needLyrics", async () => {
    vi.mocked(runPython).mockImplementationOnce(((
      _name: string,
      _input: unknown,
      { schema }: { schema: z.ZodType },
    ) =>
      (async function* () {
        yield schema.parse({ need_lyrics: "unreachable", transcript: "la la" });
      })()) as never);
    const events = [];
    for await (const e of runKaraoke({
      url: "u",
      id: "i",
      versions: ["music"],
    } as never))
      events.push(e);
    expect(events).toEqual([
      { needLyrics: "unreachable", transcript: "la la" },
    ]);
  });
});

describe("runKaraoke input", () => {
  it("passes the Genius token in the job input when enabled", async () => {
    vi.mocked(runPython).mockImplementationOnce((() =>
      (async function* () {})()) as never);
    enableGenius("tok");
    for await (const _ of runKaraoke({
      url: "u",
      id: "i",
      versions: ["music"],
    }));
    expect(vi.mocked(runPython).mock.calls.at(-1)![1]).toMatchObject({
      genius_token: "tok",
    });
  });
});

describe("isSeparated", () => {
  it("knows a song whose vocals were already split off, found by its YouTube id", async () => {
    const data = mkdtempSync(path.join(tmpdir(), "karaoke-"));
    const song = path.join(data, "Coldplay - Yellow");
    mkdirSync(path.join(song, "stems"), { recursive: true });
    writeFileSync(
      path.join(song, "meta.json"),
      JSON.stringify({
        id: "yKNxeF4KMsY",
        duration: 200,
        width: 1280,
        height: 720,
      }),
    );
    expect(await isSeparated("yKNxeF4KMsY", data)).toBe(false);
    writeFileSync(path.join(song, "stems", "vocals.wav"), "");
    expect(await isSeparated("yKNxeF4KMsY", data)).toBe(true);
    expect(await isSeparated("B0bnhONb2kM", data)).toBe(false);
  });
});

/** The runs of the Python job in turn, each printing its events through the job's schema. */
function pythonRuns(...runs: unknown[][]) {
  for (const events of runs)
    vi.mocked(runPython).mockImplementationOnce(((
      _name: string,
      _input: unknown,
      { schema }: { schema: z.ZodType },
    ) =>
      (async function* () {
        for (const e of events) yield schema.parse(e);
      })()) as never);
}

async function collect(job: Parameters<typeof runKaraoke>[0]) {
  const events = [];
  for await (const e of runKaraoke(job)) events.push(e);
  return events;
}

describe("runKaraoke review", () => {
  const job = { url: "u", id: "i", versions: ["music" as const] };
  const song = mkdtempSync(path.join(tmpdir(), "karaoke-")) + "/Song";
  const storyboard = {
    sheets: [`${song}/storyboard/sheet-01.jpg`],
    expected: `${song}/storyboard/expected.json`,
  };
  const video = (name: string, problems?: string[]) => ({
    video: `${name}.mp4`,
    full: `${name}.mp4`,
    ...(problems ? { problems } : {}),
  });
  const problem = (kind: string) =>
    JSON.stringify([
      { at: "0:12.40", kind, line: "look at the stars", note: "it is cut" },
    ]);

  beforeEach(() => {
    vi.mocked(runPython).mockReset();
    vi.mocked(runClaude).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("makes the video again in one colour when the review finds the colours wrong", async () => {
    pythonRuns(
      [{ step: "render" }, { storyboard }, video("first", ["0:01.00 a b"])],
      [{ step: "render" }, video("second")],
    );
    vi.mocked(runClaude).mockResolvedValueOnce(problem("colours"));
    const events = await collect({ ...job, reuse: true });
    expect(events).toEqual([
      { step: "render" },
      { step: "review" },
      { step: "render" },
      video("second"),
    ]);
    expect(vi.mocked(runPython).mock.calls).toHaveLength(2);
    expect(vi.mocked(runPython).mock.calls[0]![1]).toMatchObject({
      one_colour: false,
      reuse: true,
    });
    expect(vi.mocked(runPython).mock.calls[1]![1]).toMatchObject({
      one_colour: true,
      reuse: false,
    });
    expect(vi.mocked(runClaude)).toHaveBeenCalledTimes(1);
  });

  const coloursLine =
    "0:12.40 «look at the stars» it is cut (the colours may be wrong: the one-colour remake failed)";

  it.each([
    ["need_lyrics", { need_lyrics: "not_found", transcript: "la" }],
    ["an error", { error: "boom" }],
  ])(
    "keeps the first videos and asks nothing when the one-colour re-run gives %s",
    async (_name, event) => {
      pythonRuns(
        [{ storyboard }, video("first", ["0:01.00 a b"])],
        [{ step: "render" }, event],
      );
      vi.mocked(runClaude).mockResolvedValueOnce(problem("colours"));
      const events = await collect(job);
      expect(events).toEqual([
        { step: "review" },
        { step: "render" },
        video("first", ["0:01.00 a b", coloursLine]),
      ]);
      expect(events.some((e) => "needLyrics" in e || "error" in e)).toBe(false);
    },
  );

  it("keeps the first videos and logs it when the one-colour re-run throws", async () => {
    pythonRuns([{ storyboard }, video("first")]);
    const failure = new Error("spawn uv ENOENT");
    vi.mocked(runPython).mockImplementationOnce((() =>
      // eslint-disable-next-line require-yield
      (async function* () {
        throw failure;
      })()) as never);
    vi.mocked(runClaude).mockResolvedValueOnce(problem("colours"));
    expect(await collect(job)).toEqual([
      { step: "review" },
      video("first", [coloursLine]),
    ]);
    expect(console.error).toHaveBeenCalledWith(
      "One-colour remake of i failed:",
      failure,
    );
  });

  it("lets a stopped job stop during the one-colour re-run", async () => {
    pythonRuns([{ storyboard }, video("first")]);
    vi.mocked(runPython).mockImplementationOnce((() =>
      // eslint-disable-next-line require-yield
      (async function* () {
        throw new StoppedError();
      })()) as never);
    vi.mocked(runClaude).mockResolvedValueOnce(problem("colours"));
    await expect(collect(job)).rejects.toBeInstanceOf(StoppedError);
  });

  it("lists the other findings under the videos of the one-colour re-render", async () => {
    pythonRuns(
      [{ storyboard }, video("first")],
      [{ step: "render" }, video("second", ["0:02.00 c d"])],
    );
    vi.mocked(runClaude).mockResolvedValueOnce(
      JSON.stringify([
        { at: "0:03.00", kind: "colours", line: "a", note: "n" },
        { at: "0:12.40", kind: "cut-off", line: "look", note: "it is cut" },
      ]),
    );
    expect(await collect(job)).toEqual([
      { step: "review" },
      { step: "render" },
      video("second", ["0:02.00 c d", "0:12.40 «look» it is cut"]),
    ]);
  });

  it("keeps the video when the review finds nothing", async () => {
    pythonRuns([{ storyboard }, video("first", ["0:01.00 a b"])]);
    vi.mocked(runClaude).mockResolvedValueOnce("[]");
    expect(await collect(job)).toEqual([
      { step: "review" },
      video("first", ["0:01.00 a b"]),
    ]);
    expect(vi.mocked(runPython)).toHaveBeenCalledTimes(1);
  });

  it("adds what the review found to the measured problems of each video", async () => {
    pythonRuns([
      { storyboard },
      video("first", ["0:01.00 a b"]),
      video("second"),
    ]);
    vi.mocked(runClaude).mockResolvedValueOnce(problem("cut-off"));
    const found = "0:12.40 «look at the stars» it is cut";
    expect(await collect({ ...job, versions: ["music", "vocals"] })).toEqual([
      { step: "review" },
      video("first", ["0:01.00 a b", found]),
      video("second", [found]),
    ]);
  });

  it("makes no re-render for a problem other than the colours", async () => {
    pythonRuns([{ storyboard }, video("first")]);
    vi.mocked(runClaude).mockResolvedValueOnce(problem("overlap"));
    await collect(job);
    expect(vi.mocked(runPython)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["claude is missing", new Error("spawn claude ENOENT")],
    ["the limit is reached", new LimitError(new Date())],
  ])("still gives the video when %s", async (_name, error) => {
    pythonRuns([{ storyboard }, video("first", ["0:01.00 a b"])]);
    vi.mocked(runClaude).mockRejectedValueOnce(error);
    expect(await collect(job)).toEqual([
      { step: "review" },
      video("first", ["0:01.00 a b"]),
    ]);
  });

  it("still gives the video when the answer is not JSON", async () => {
    pythonRuns([{ storyboard }, video("first")]);
    vi.mocked(runClaude).mockResolvedValueOnce("all good");
    expect(await collect(job)).toEqual([{ step: "review" }, video("first")]);
  });

  it("does not review a video with no storyboard", async () => {
    pythonRuns([video("first")]);
    expect(await collect(job)).toEqual([video("first")]);
    expect(vi.mocked(runClaude)).not.toHaveBeenCalled();
  });

  it("lets a stopped job stop", async () => {
    pythonRuns([{ storyboard }, video("first")]);
    vi.mocked(runClaude).mockRejectedValueOnce(new StoppedError());
    await expect(collect(job)).rejects.toBeInstanceOf(StoppedError);
  });
});
