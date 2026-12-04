import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  LEGACY_BRIEF,
  legacyFiles,
  SUMMARY,
  video,
} from "./summary.testing.ts";
import {
  audioMenu,
  cardButtons,
  isMaking,
  setMaking,
  showSummary,
  shownSummary,
  SUMMARY_SHOWN,
  summaryItems,
  videoLanguages,
  writeTimecodes,
} from "./summary.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

describe("summaryItems", () => {
  it("gives each video its card, then its summary and the audio slots of its parts, oldest first", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "bbbbbbbbbbb", "Second / talk", 2000, ["summary.md"]);
    await video(root, "aaaaaaaaaaa", "First", 1000);
    await mkdir(join(root, "ccccccccccc")); // not described yet
    const items = await summaryItems(root);
    expect(items.map((i) => i.key)).toEqual([
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/summary",
      "aaaaaaaaaaa/audio-brief",
      "aaaaaaaaaaa/audio-detailed",
      "bbbbbbbbbbb/about",
      "bbbbbbbbbbb/summary",
      "bbbbbbbbbbb/audio-brief",
      "bbbbbbbbbbb/audio-detailed",
    ]);
    const byKey = (key: string) => items.find((i) => i.key === key);
    expect(byKey("aaaaaaaaaaa/about")).toEqual({
      key: "aaaaaaaaaaa/about",
      kind: "text",
      text: "📝 <b>First</b>\nhttps://youtu.be/aaaaaaaaaaa\n\nПро що.\n\nЩо каже.",
      preview: "https://i.ytimg.com/vi/aaaaaaaaaaa/maxresdefault.jpg",
      buttons: [{ text: "📝 Summary", data: "summary:text:aaaaaaaaaaa" }],
    });
    expect(byKey("aaaaaaaaaaa/summary")).toEqual({
      key: "aaaaaaaaaaa/summary",
      kind: "text",
      text: "📝 Summary",
    });
    expect(byKey("aaaaaaaaaaa/audio-brief")).toEqual({
      key: "aaaaaaaaaaa/audio-brief",
      kind: "text",
      text: "🎧 Brief audio",
    });
    expect(byKey("bbbbbbbbbbb/summary")).toEqual(
      expect.objectContaining({
        kind: "document",
        file: join(root, "Channel - bbbbbbbbbbb", "summary.md"),
        name: "Summary: Second _ talk.md",
        caption: "📝 <b>Summary (UA)</b>",
      }),
    );
    expect(byKey("bbbbbbbbbbb/audio-detailed")).toEqual({
      key: "bbbbbbbbbbb/audio-detailed",
      kind: "text",
      text: "🎧 Detailed audio",
    });
    expect(byKey("bbbbbbbbbbb/about")).toHaveProperty("buttons", [
      { text: "📝 Summary", data: "summary:text:bbbbbbbbbbb" },
      { text: "🎧 Audio", data: "summary:audio:bbbbbbbbbbb" },
    ]);
  });

  it("shows the summary and each part's audio, named after the video", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000, ["summary.en.md"], "en");
    const dir = join(root, "Channel - aaaaaaaaaaa");
    await writeFile(join(dir, "brief - Heart.mp3"), "abc");
    await showSummary(dir, { language: "en", voice: "Heart" });
    const items = await summaryItems(root);
    expect(items.find((i) => i.key === "aaaaaaaaaaa/summary")).toMatchObject({
      file: join(dir, "summary.en.md"),
      name: "Summary: Talk.md",
      caption: "📝 <b>Summary (EN)</b>",
    });
    expect(items.find((i) => i.key === "aaaaaaaaaaa/audio-brief")).toEqual({
      key: "aaaaaaaaaaa/audio-brief",
      kind: "audio",
      file: join(dir, "brief - Heart.mp3"),
      name: "Brief: Talk.mp3",
      title: "Brief: Talk",
      performer: "Talk",
      caption: "🎧 <b>Brief Audio (EN)</b>",
      size: 3,
      mtime: expect.any(Number),
    });
    expect(items.find((i) => i.key === "aaaaaaaaaaa/audio-detailed")).toEqual({
      key: "aaaaaaaaaaa/audio-detailed",
      kind: "text",
      text: "🎧 Detailed audio",
    });
  });

  it("migrates an old folder: both parts voiced, the summary file made from brief.md and detailed.md", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000);
    const dir = join(root, "Channel - aaaaaaaaaaa");
    await legacyFiles(dir);
    await writeFile(
      join(dir, "shown.json"),
      JSON.stringify({ level: "detailed", language: "uk", voice: "Andrii" }),
    );
    expect(await shownSummary(dir, {})).toEqual({
      language: "uk",
      voice: "Andrii",
    });
    expect(await stat(join(dir, "summary.md"))).toBeDefined();
    const items = await summaryItems(root);
    expect(items.map((i) => i.key)).toEqual([
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/summary",
      "aaaaaaaaaaa/audio-brief",
      "aaaaaaaaaaa/audio-detailed",
    ]);
    expect(items.slice(3).map((i) => i.kind)).toEqual(["audio", "audio"]);
  });

  it("gives a folder with a brief only no detailed slot", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000);
    await writeFile(
      join(root, "Channel - aaaaaaaaaaa", "brief.md"),
      LEGACY_BRIEF,
    );
    expect((await summaryItems(root)).map((i) => i.key)).toEqual([
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/summary",
      "aaaaaaaaaaa/audio-brief",
    ]);
  });

  it("lists the audio's sections with their times in a collapsed quote of its caption, as many as fit", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000, ["summary.md"]);
    const dir = join(root, "Channel - aaaaaaaaaaa");
    await writeFile(join(dir, "detailed - Oksana.mp3"), "abc");
    await writeFile(join(dir, "brief - Oksana.mp3"), "abc");
    await showSummary(dir, { language: "uk", voice: "Oksana" });
    const caption = async (key = "aaaaaaaaaaa/audio-detailed") => {
      const item = (await summaryItems(root)).find((i) => i.key === key);
      return item?.kind === "audio" ? item.caption : undefined;
    };
    await writeTimecodes(dir, "detailed", "Oksana", [
      { title: "Вступ", start: 0 },
      { title: "A & B", start: 195.6 },
      { title: "Далі", start: 3725 },
    ]);
    expect(await caption()).toBe(
      "🎧 <b>Detailed Audio (UA)</b>\n<blockquote expandable><b>0:00</b> — Вступ\n<b>3:15</b> — A &amp; B\n<b>1:02:05</b> — Далі</blockquote>",
    );
    // The other part has no times of its own.
    expect(await caption("aaaaaaaaaaa/audio-brief")).toBe(
      "🎧 <b>Brief Audio (UA)</b>",
    );
    await writeTimecodes(
      dir,
      "detailed",
      "Oksana",
      Array.from({ length: 30 }, (_, k) => ({
        title: "x".repeat(50),
        start: k * 60,
      })),
    );
    const shown = (await caption())!;
    expect(shown.replace(/<[^>]+>/g, "").length).toBeLessThanOrEqual(1024);
    expect(shown.split("\n").length).toBe(1 + 17);
  });

  it("falls back to the first language written, with its audio, without a shown.json of this shape", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000, ["summary.md"], "en");
    const dir = join(root, "Channel - aaaaaaaaaaa");
    await writeFile(join(dir, "summary.en.md"), SUMMARY);
    await writeFile(join(dir, "brief - George.mp3"), "a");
    await writeFile(
      join(dir, "shown.json"),
      JSON.stringify({ brief: { language: "en", voices: {} } }),
    );
    const info = { language: "en" };
    // Ukrainian comes first.
    expect(await shownSummary(dir, info)).toEqual({
      language: "uk",
      voice: undefined,
    });
    // A saved language whose summary is gone is not shown.
    await showSummary(dir, { language: "en" });
    await rm(join(dir, "summary.md"));
    expect(await shownSummary(dir, info)).toEqual({
      language: "en",
    });
    await showSummary(dir, { language: "uk" });
    expect((await shownSummary(dir, info))?.language).toBe("en");
    expect(await shownSummary(dir, { language: "uk" })).toBeUndefined();
  });

  it("keeps a saved voice only while one of its parts is voiced", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "Talk", 1000, ["summary.md"]);
    const dir = join(root, "Channel - aaaaaaaaaaa");
    await showSummary(dir, { language: "uk", voice: "Andrii" });
    expect(await shownSummary(dir, {})).toEqual({ language: "uk" });
    await writeFile(join(dir, "detailed - Andrii.mp3"), "a");
    expect(await shownSummary(dir, {})).toEqual({
      language: "uk",
      voice: "Andrii",
    });
  });

  it("offers the summary, its English one for an English video, and the audio once a summary is shown", () => {
    expect(cardButtons("x", true, ["uk", "en"]).map((b) => b.text)).toEqual([
      "📝 Summary",
      "📝 EN",
      "🎧 Audio",
    ]);
    expect(cardButtons("x", true, ["uk", "en"])[1]!.data).toBe(
      "summary:text:x:en",
    );
    expect(cardButtons("x", false, ["uk"])).toEqual([
      { text: "📝 Summary", data: "summary:text:x" },
    ]);
  });

  it("menus the voices of the shown language as a woman and a man, but the one playing", () => {
    expect(
      audioMenu("aaaaaaaaaaa", { language: "uk", voice: "Oksana" }),
    ).toEqual([
      [{ text: "👨 Man (UA)", data: "summary:voice:aaaaaaaaaaa:Andrii" }],
      [{ text: "← Back", data: "summary:back:aaaaaaaaaaa" }],
    ]);
    expect(
      audioMenu("aaaaaaaaaaa", { language: "en" })[0]!.map((b) => b.text),
    ).toEqual(["👩 Woman (EN)", "👨 Man (EN)"]);
    expect(videoLanguages({ language: "en-US" })).toEqual(["uk", "en"]);
    expect(videoLanguages({})).toEqual(["uk"]);
  });

  it("starts with a pinned contents: each video's title, a link to its description once posted", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "bbbbbbbbbbb", "Second <talk>", 2000);
    await video(root, "aaaaaaaaaaa", "First", 1000);
    const link = (key: string) =>
      key === "aaaaaaaaaaa/about" ? "https://t.me/c/1/9/10" : undefined;
    expect((await summaryItems(root, link))[0]).toEqual({
      key: "contents",
      kind: "text",
      text: '📝 <b>Summary</b> · 2 videos\n\n• <a href="https://t.me/c/1/9/10">First</a>\n• Second &lt;talk&gt;',
      pin: true,
    });
  });

  it("keeps the contents within Telegram's limit, the newest titles first to stay", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    for (let i = 0; i < 90; i++)
      await video(
        root,
        `v${String(i).padStart(10, "0")}`,
        `${i} ${"x".repeat(60)}`,
        1000 + i,
      );
    const { text } = (await summaryItems(root))[0] as { text: string };
    expect(text.replace(/<[^>]+>/g, "").length).toBeLessThanOrEqual(4096);
    expect(text).toContain("89 x");
    expect(text).not.toContain("• 0 x");
  });

  it("shows ⏳ on a slot being made, and only on that one", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    await video(root, "aaaaaaaaaaa", "First", 1000, ["summary.md"]);
    const at = async (key: string) =>
      (await summaryItems(root)).find((i) => i.key === key);
    setMaking("aaaaaaaaaaa/summary", true, "Summary (UA)");
    setMaking("aaaaaaaaaaa/audio-brief", true, "Brief Audio (UA)");
    expect(isMaking("aaaaaaaaaaa/audio-brief")).toBe(true);
    expect(await at("aaaaaaaaaaa/summary")).toHaveProperty(
      "caption",
      "<b>⏳ Processing: Summary (UA)</b>",
    );
    expect(await at("aaaaaaaaaaa/audio-brief")).toHaveProperty(
      "text",
      "<b>⏳ Processing: Brief Audio (UA)</b>",
    );
    expect(await at("aaaaaaaaaaa/audio-detailed")).toHaveProperty(
      "text",
      "🎧 Detailed audio",
    );
    setMaking("aaaaaaaaaaa/summary", false);
    setMaking("aaaaaaaaaaa/audio-brief", false);
    expect(await at("aaaaaaaaaaa/audio-brief")).toHaveProperty(
      "text",
      "🎧 Brief audio",
    );
  });
});

describe("SUMMARY_SHOWN", () => {
  it("matches the files the slots read", () => {
    for (const file of [
      "A - B/meta.json",
      "A - B/about.md",
      "A - B/summary.md",
      "A - B/summary.en.md",
      "A - B/brief - Oleksa.mp3",
      "A - B/detailed - Oleksa.json",
    ])
      expect(SUMMARY_SHOWN.test(file), file).toBe(true);
  });

  it("skips shown.json and files the bot writes for itself", () => {
    for (const file of [
      "A - B/shown.json",
      "A - B/transcript.txt",
      "A - B/brief - Oleksa.mp3.part",
    ])
      expect(SUMMARY_SHOWN.test(file), file).toBe(false);
  });
});
