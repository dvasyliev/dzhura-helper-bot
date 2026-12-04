import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findVideo, isMaking } from "../../lib/library/summary.ts";
import { SUMMARY } from "../../lib/library/summary.testing.ts";
import { runClaude } from "../../lib/claude/claude.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { summary } from "./index.ts";

import {
  answered,
  folder,
  keyboards,
  press,
  pressApi,
  resetSlots,
  runJob,
  shownOf,
} from "./index.testing.ts";

// The same mocks as index.test.ts: vi.mock is hoisted, so they cannot be shared.
// jscpd:ignore-start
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
// jscpd:ignore-end

beforeEach(resetSlots);

describe("cancelling and switching", () => {
  it("frees the slots and the ⏳ when the job is cancelled from the queue", async () => {
    await folder([]);
    const api = pressApi();
    await press("summary:text:lecture0000", api);
    expect(isMaking("lecture0000/summary")).toBe(true);
    const onCancel = vi.mocked(startJob).mock.lastCall![4]!;
    await onCancel();
    expect(isMaking("lecture0000/summary")).toBe(false);
    expect(keyboards(api).at(-1)).toEqual([["📝 Summary"]]);
    const again = pressApi();
    await press("summary:text:lecture0000", again);
    expect(answered(again)).not.toContain("Already working on it");
  });

  it("delivers a written summary at once when the language switches to a language with no audio", async () => {
    const dir = await folder(
      ["summary.md", "summary.en.md", "brief - Andrii.mp3"],
      { language: "uk", voice: "Andrii" },
      "en",
    );
    const api = pressApi();
    await press("summary:text:lecture0000:en", api);
    await vi.waitFor(() => expect(api.sendDocument).toHaveBeenCalled());
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(await shownOf(dir)).toEqual({ language: "en" });
  });
});

describe("the description button", () => {
  /** The link card (message 9) with its «📝 Summary» button. */
  const card = {
    reply_markup: {
      inline_keyboard: [
        [{ text: "📝 Summary", callback_data: "summary:lecture0000" }],
      ],
    },
  };
  const pressCard = async (api: ReturnType<typeof pressApi>) => {
    await pressButton(summary.composer!, api, "summary:lecture0000", card);
    return keyboards(api);
  };

  it("shows ⏳, refuses a second press, and restores the button when the job is cancelled", async () => {
    vi.mocked(findVideo).mockResolvedValue(undefined);
    const first = pressApi();
    expect(await pressCard(first)).toEqual([[["⏳ Summary"]]]);
    const second = pressApi();
    await pressCard(second);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(answered(second)).toEqual(["Already working on it"]);
    await vi.mocked(startJob).mock.lastCall![4]!();
    expect(keyboards(first).at(-1)).toEqual([["📝 Summary"]]);
    const third = pressApi();
    await pressCard(third);
    expect(startJob).toHaveBeenCalledTimes(2);
    await vi.mocked(startJob).mock.lastCall![4]!();
  });
});

describe("a resent link", () => {
  it("starts one description job when the same link is sent twice at once", async () => {
    vi.mocked(findVideo).mockResolvedValue(undefined);
    const actions = await summary.actions?.({
      kind: "youtube",
      id: "lecture0000",
    });
    const send = () => {
      const reply = vi.fn(async () => ({}));
      const ctx = { api: pressApi(), reply } as never;
      return { reply, run: actions!.ask!(ctx) };
    };
    const first = send();
    const second = send();
    await Promise.all([first.run, second.run]);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(second.reply).toHaveBeenCalledWith("Already working on it");
    await vi.mocked(startJob).mock.lastCall![4]!();
  });
});

describe("Claude's reply", () => {
  it("makes a summary with only the brief audio slot from a reply with only «Коротко»", async () => {
    const dir = await folder([]);
    vi.mocked(runClaude).mockResolvedValue("## Коротко\n\n- а\n");
    await press("summary:text:lecture0000");
    await runJob();
    expect(await stat(join(dir, "summary.md"))).toBeDefined();
  });

  it("fails the job and writes nothing from a reply with no «Коротко» section", async () => {
    const dir = await folder([]);
    vi.mocked(runClaude).mockResolvedValue("Just some text.");
    const api = pressApi();
    await press("summary:text:lecture0000", api);
    await runJob();
    await expect(stat(join(dir, "summary.md"))).rejects.toThrow();
    expect(isMaking("lecture0000/summary")).toBe(false);
  });
});
