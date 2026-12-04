import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GrammyError } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findVideo,
  isMaking,
  setMaking,
  summaryItems,
  syncSummaries,
} from "../../lib/library/summary.ts";
import { legacyFiles, SUMMARY } from "../../lib/library/summary.testing.ts";
import { runClaude } from "../../lib/claude/claude.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { VOICES, voiceChapters } from "../../lib/tts/voice.ts";
import { deliver } from "./deliver.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { prepare } from "./transcript.ts";
import { summary } from "./index.ts";

vi.mock("../../lib/telegram/owner.ts", () => ({ ownerId: () => 7 }));
vi.mock("../../lib/library/summary.ts", async (original) => {
  const lib = await original<typeof import("../../lib/library/summary.ts")>();
  return {
    ...lib,
    syncSummaries: vi.fn(),
    findVideo: vi.fn(async () => undefined),
    summaryItems: vi.fn(lib.summaryItems),
  };
});
vi.mock("../../lib/claude/claude.ts", async (original) => ({
  ...(await original<typeof import("../../lib/claude/claude.ts")>()),
  runClaude: vi.fn(async () => SUMMARY),
}));
vi.mock("../../lib/claude/ai-usage.ts", () => ({
  aiMeter: () => ({ add: () => {}, record: () => ({ ms: 0 }) }),
  reportAi: async () => {},
  spentText: () => "",
}));
vi.mock("../../lib/tts/voice.ts", async (original) => ({
  ...(await original<typeof import("../../lib/tts/voice.ts")>()),
  voiceChapters: vi.fn(async function* (args: {
    audioDir: string;
    chapters: { name: string }[];
  }) {
    await writeFile(join(args.audioDir, `${args.chapters[0]!.name}.mp3`), "x");
    yield { starts: [0] };
  }),
}));
vi.mock("./transcript.ts", () => ({ prepare: vi.fn() }));
vi.mock("./deliver.ts", async (original) => {
  const lib = await original<typeof import("./deliver.ts")>();
  return { ...lib, deliver: vi.fn(lib.deliver) };
});
vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn(),
  jobSignal: () => undefined,
  stopKeyboard: () => undefined,
}));
vi.mock("../../lib/video/info.ts", async (original) => ({
  ...(await original<typeof import("../../lib/video/info.ts")>()),
  videoInfo: vi.fn(async (id: string) =>
    id === "song0000000"
      ? { title: "S", categories: ["Music"], chapters: [] }
      : id === "unknown0000"
        ? undefined
        : { title: "L", categories: ["Education"], chapters: [] },
  ),
}));

describe("summary.actions", () => {
  it("offers the summary of a video that is not music, started at once", async () => {
    const actions = await summary.actions?.({
      kind: "youtube",
      id: "lecture0000",
    });
    expect(actions?.buttons).toEqual([
      { text: "📝 Summary", data: "summary:lecture0000" },
    ]);
    expect(actions?.ask).toBeTypeOf("function");
  });

  it("offers it when the category is unknown, and not for music or other links", async () => {
    expect(
      await summary.actions?.({ kind: "youtube", id: "unknown0000" }),
    ).toBeDefined();
    expect(
      await summary.actions?.({ kind: "youtube", id: "song0000000" }),
    ).toBeUndefined();
    expect(
      await summary.actions?.({ kind: "link", url: "https://a.b" }),
    ).toBeUndefined();
  });
});

/** The owner presses a button under the card (message 9) in the library group. */
function pressApi() {
  return {
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
    sendMessage: vi.fn(async () => ({ message_id: 5 })),
    sendDocument: vi.fn(async () => ({})),
    sendAudio: vi.fn(async () => ({})),
  };
}

/** The texts the owner was answered with. */
const answered = (api: ReturnType<typeof pressApi>) =>
  (
    api.answerCallbackQuery.mock.calls as unknown as [
      string,
      { text?: string }?,
    ][]
  ).map(([, options]) => options?.text);

/** The texts of each keyboard put in place of the card's buttons. */
const keyboards = (api: ReturnType<typeof pressApi>) =>
  (
    api.editMessageReplyMarkup.mock.calls as unknown as [
      number,
      number,
      { reply_markup: { inline_keyboard: { text: string }[][] } },
    ][]
  ).map(([, , options]) =>
    options.reply_markup.inline_keyboard.map((row) => row.map((b) => b.text)),
  );

/** Presses `data`; returns the texts of each keyboard put in place of the card's buttons. */
async function press(data: string, api = pressApi()) {
  await pressButton(summary.composer!, api, data, { text: "📝 Lecture" });
  return keyboards(api);
}

/** A video's folder holding `files` (summary files get the three-part text) and showing `shown`; the chat gets what the topic would show. */
async function folder(files: string[], shown?: object, language?: string) {
  const root = await mkdtemp(join(tmpdir(), "summary-"));
  const dir = join(root, "Lecture");
  await mkdir(dir);
  const info = {
    id: "lecture0000",
    title: "L",
    categories: [],
    chapters: [],
    language,
  };
  await writeFile(join(dir, "meta.json"), JSON.stringify(info));
  await writeFile(join(dir, "about.md"), "Про що.\n");
  for (const file of files)
    await writeFile(join(dir, file), file.endsWith(".md") ? SUMMARY : "x");
  if (shown) await writeFile(join(dir, "shown.json"), JSON.stringify(shown));
  vi.mocked(findVideo).mockResolvedValue({ dir, info });
  vi.mocked(syncSummaries).mockResolvedValue(undefined);
  vi.mocked(prepare).mockResolvedValue({ dir, info, transcript: "[0:00] hi" });
  const lib = await vi.importActual<
    typeof import("../../lib/library/summary.ts")
  >("../../lib/library/summary.ts");
  vi.mocked(summaryItems).mockImplementation((_root, link) =>
    lib.summaryItems(root, link),
  );
  return dir;
}
const shownOf = async (dir: string) =>
  JSON.parse(await readFile(join(dir, "shown.json"), "utf8")) as unknown;

/** Runs the job the last press queued, as the queue does: a failure goes to its handler. */
async function runJob() {
  const [, , job, failed] = vi.mocked(startJob).mock.lastCall!;
  await job().catch(failed);
}

const KEYS = [
  "lecture0000/summary",
  "lecture0000/audio-brief",
  "lecture0000/audio-detailed",
];

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of KEYS) setMaking(key, false);
});

describe("the card's menus", () => {
  it("opens the audio menu in the shown language, and none before a summary", async () => {
    await folder(["summary.en.md"], { language: "en" }, "en");
    expect(await press("summary:audio:lecture0000")).toEqual([
      [["👩 Woman (EN)", "👨 Man (EN)"], ["← Back"]],
    ]);
    await folder([]);
    const api = pressApi();
    expect(await press("summary:audio:lecture0000", api)).toEqual([]);
    expect(answered(api)).toContain("Make a summary first");
  });

  it("goes back to the card's buttons, with the English one for an English video", async () => {
    await folder(["summary.md"], { language: "uk" }, "en");
    expect(await press("summary:back:lecture0000")).toEqual([
      [["📝 Summary", "📝 EN", "🎧 Audio"]],
    ]);
  });

  /** Presses Back while Telegram refuses the buttons switch with `description`; returns the console.error spy. */
  async function pressBackRefused(description: string) {
    await folder(["summary.md"]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const api = pressApi();
    api.editMessageReplyMarkup.mockRejectedValue(
      new GrammyError(
        "Call failed",
        { ok: false, error_code: 400, description },
        "editMessageReplyMarkup",
        {},
      ),
    );
    await press("summary:back:lecture0000", api);
    return log;
  }

  it("stays quiet when Telegram says the buttons are already as asked", async () => {
    const log = await pressBackRefused("Bad Request: message is not modified");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("still logs any other failure of the buttons switch", async () => {
    const log = await pressBackRefused("Bad Request: chat not found");
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("opens the menu of a recording, whose id is Telegram's file id", async () => {
    const dir = await folder(["summary.md"], { language: "uk" });
    vi.mocked(findVideo).mockResolvedValue({
      dir,
      info: {
        id: "AgADrecording1",
        title: "R",
        categories: [],
        chapters: [],
        source: "audio",
      },
    });
    expect(await press("summary:back:AgADrecording1")).toEqual([
      [["📝 Summary", "🎧 Audio"]],
    ]);
  });

  it("answers a button of an earlier layout as outdated", async () => {
    const api = pressApi();
    await press("summary:lang:brief:lecture0000:en", api);
    await press("summary:pick:lecture0000:brief:en", api);
    expect(
      answered(api).filter((t) => t === "This button is outdated"),
    ).toHaveLength(2);
    expect(startJob).not.toHaveBeenCalled();
  });

  it("opens the voices for an old folder with brief.md and detailed.md", async () => {
    const dir = await folder([], {
      level: "detailed",
      language: "uk",
      voice: "Andrii",
    });
    await legacyFiles(dir);
    expect(await press("summary:audio:lecture0000")).toEqual([
      [["👩 Woman (UA)"], ["← Back"]],
    ]);
  });
});

describe("the summary button", () => {
  it("writes the summary in one call and one proofread, shows ⏳ on the button, then the normal buttons", async () => {
    const dir = await folder([]);
    const api = pressApi();
    expect(await press("summary:text:lecture0000", api)).toEqual([
      [["⏳ Summary"]],
    ]);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(isMaking("lecture0000/summary")).toBe(true);
    // Only the summary is being written: the audio slots stay idle.
    expect(isMaking("lecture0000/audio-brief")).toBe(false);
    expect(isMaking("lecture0000/audio-detailed")).toBe(false);
    await runJob();
    expect(runClaude).toHaveBeenCalledTimes(2);
    expect(await stat(join(dir, "summary.md"))).toBeDefined();
    expect(await shownOf(dir)).toEqual({ language: "uk" });
    expect(keyboards(api).at(-1)).toEqual([["📝 Summary", "🎧 Audio"]]);
    expect(isMaking("lecture0000/summary")).toBe(false);
  });

  it("writes the English summary of an English video, and offers no English button for another", async () => {
    const dir = await folder([], undefined, "en");
    const api = pressApi();
    expect(await press("summary:text:lecture0000:en", api)).toEqual([
      [["📝 Summary", "⏳ EN"]],
    ]);
    await runJob();
    expect(await stat(join(dir, "summary.en.md"))).toBeDefined();
    expect(await shownOf(dir)).toEqual({ language: "en" });

    await folder([]);
    const other = pressApi();
    await press("summary:text:lecture0000:en", other);
    expect(answered(other)).toContain("Unknown language");
    expect(startJob).toHaveBeenCalledTimes(1);
  });

  it("only shows a summary that is written, without calling Claude", async () => {
    const dir = await folder(["summary.md"], { language: "uk" });
    const api = pressApi();
    expect(await press("summary:text:lecture0000", api)).toEqual([
      [["📝 Summary", "🎧 Audio"]],
    ]);
    expect(startJob).not.toHaveBeenCalled();
    expect(runClaude).not.toHaveBeenCalled();
    expect(await shownOf(dir)).toEqual({ language: "uk" });
    await vi.waitFor(() => expect(api.sendDocument).toHaveBeenCalledTimes(1));
  });

  it("answers «Already working on it» to every press while a slot is made", async () => {
    await folder(["summary.md"], { language: "uk" }, "en");
    for (const key of KEYS) {
      setMaking(key, true);
      const api = pressApi();
      for (const data of [
        "summary:text:lecture0000",
        "summary:text:lecture0000:en",
        "summary:audio:lecture0000",
        "summary:voice:lecture0000:Andrii",
        "summary:busy:lecture0000",
      ])
        await press(data, api);
      expect(answered(api)).toEqual(Array(5).fill("Already working on it"));
      expect(startJob).not.toHaveBeenCalled();
      setMaking(key, false);
    }
  });

  it("starts one job when two presses land before the first has finished starting", async () => {
    await folder([]);
    const first = pressApi();
    const second = pressApi();
    await Promise.all([
      press("summary:text:lecture0000", first),
      press("summary:text:lecture0000", second),
    ]);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect([...answered(first), ...answered(second)].sort()).toEqual([
      "Already working on it",
      undefined,
    ]);
  });

  it("puts the normal buttons back on a ⏳ button once the work is over", async () => {
    await folder(["summary.md"], { language: "uk" });
    expect(await press("summary:busy:lecture0000")).toEqual([
      [["📝 Summary", "🎧 Audio"]],
    ]);
  });
});

describe("voicing", () => {
  const voiced = () =>
    vi.mocked(voiceChapters).mock.calls.map(([args]) => args.chapters[0]!.name);
  const delivered = () => vi.mocked(deliver).mock.calls.map((call) => call[3]);

  it("voices the brief, then the detailed part, and delivers each at once", async () => {
    const dir = await folder(["summary.md"], { language: "uk" });
    const api = pressApi();
    expect(await press("summary:voice:lecture0000:Andrii", api)).toEqual([
      [["📝 Summary", "⏳ Audio"]],
    ]);
    expect(isMaking("lecture0000/audio-brief")).toBe(true);
    expect(isMaking("lecture0000/audio-detailed")).toBe(true);
    await runJob();
    expect(voiced()).toEqual(["brief - Andrii", "detailed - Andrii"]);
    const andrii = VOICES.find((v) => v.name === "Andrii")!;
    for (const [args] of vi.mocked(voiceChapters).mock.calls)
      expect(args).toMatchObject({ oneFile: true, tempo: andrii.summaryTempo });
    expect(delivered()).toEqual(["audio-brief", "audio-detailed"]);
    expect(await shownOf(dir)).toEqual({ language: "uk", voice: "Andrii" });
    expect(keyboards(api).at(-1)).toEqual([["📝 Summary", "🎧 Audio"]]);
    for (const key of KEYS) expect(isMaking(key)).toBe(false);
  });

  it("does not voice a part that is voiced already", async () => {
    await folder(["summary.md", "brief - Andrii.mp3"], { language: "uk" });
    await press("summary:voice:lecture0000:Andrii");
    expect(isMaking("lecture0000/audio-brief")).toBe(false);
    await runJob();
    expect(voiced()).toEqual(["detailed - Andrii"]);
  });

  it("voices one part for a summary with only the brief", async () => {
    const dir = await folder([], { language: "uk" });
    await writeFile(join(dir, "summary.md"), "# T\n\n## Коротко\n\n- а\n");
    await press("summary:voice:lecture0000:Andrii");
    await runJob();
    expect(voiced()).toEqual(["brief - Andrii"]);
  });

  it("delivers the brief audio even when the detailed one fails, and leaves only that slot a placeholder", async () => {
    const dir = await folder(["summary.md"], { language: "uk" });
    const api = pressApi();
    vi.mocked(voiceChapters)
      .mockImplementationOnce(vi.mocked(voiceChapters).getMockImplementation()!)
      .mockImplementationOnce(async function* () {
        yield { chapter: 0, error: "boom" };
      });
    await press("summary:voice:lecture0000:Andrii", api);
    await runJob();
    expect(delivered()).toEqual(["audio-brief"]);
    for (const key of KEYS) expect(isMaking(key)).toBe(false);
    expect(await shownOf(dir)).toEqual({ language: "uk", voice: "Andrii" });
    const slots = await (
      await vi.importActual<typeof import("../../lib/library/summary.ts")>(
        "../../lib/library/summary.ts",
      )
    ).summaryItems(join(dir, ".."));
    expect(slots.find((i) => i.key === "lecture0000/audio-brief")?.kind).toBe(
      "audio",
    );
    expect(
      slots.find((i) => i.key === "lecture0000/audio-detailed")?.kind,
    ).toBe("text");
    expect(keyboards(api).at(-1)).toEqual([["📝 Summary", "🎧 Audio"]]);
  });
});
