import type { Api } from "grammy";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { syncSummaries } from "../../lib/library/summary.ts";
import { SUMMARY } from "../../lib/library/summary.testing.ts";
import { deliver } from "./deliver.ts";

vi.mock("../../lib/library/summary.ts", async (original) => ({
  ...(await original<typeof import("../../lib/library/summary.ts")>()),
  syncSummaries: vi.fn(),
}));

describe("deliver", () => {
  async function described(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    const dir = join(root, "Lecture");
    await mkdir(dir);
    await writeFile(
      join(dir, "meta.json"),
      JSON.stringify({ id: "lecture0000", title: "Lecture" }),
    );
    await writeFile(join(dir, "about.md"), "Про що.\n");
    await writeFile(join(dir, "summary.md"), SUMMARY);
    return root;
  }
  /** The brief summary's audio, made and shown. */
  async function withAudio(root: string): Promise<void> {
    await writeFile(join(root, "Lecture", "brief - Oksana.mp3"), "abc");
    await writeFile(
      join(root, "Lecture", "shown.json"),
      JSON.stringify({ language: "uk", voice: "Oksana" }),
    );
  }
  const fakeApi = () => ({
    sendMessage: vi.fn(async () => ({})),
    sendDocument: vi.fn(async () => ({})),
    sendAudio: vi.fn(async () => ({})),
  });

  it("with a group sends «Done → link» to the slot's message", async () => {
    vi.mocked(syncSummaries).mockResolvedValueOnce({
      changed: [],
      link: (key) =>
        key === "lecture0000/audio-brief" ? "https://t.me/c/1/2/4" : undefined,
    });
    const api = fakeApi();
    await deliver(
      api as unknown as Api,
      5,
      "lecture0000",
      "audio-brief",
      await described(),
    );
    expect(api.sendMessage).toHaveBeenCalledWith(
      5,
      "✅ <b>Done</b> → https://t.me/c/1/2/4",
      { parse_mode: "HTML" },
    );
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("with a group and no announce returns the link, for the caller's Done line", async () => {
    const root = await described();
    await withAudio(root);
    vi.mocked(syncSummaries).mockResolvedValueOnce({
      changed: [],
      link: () => "https://t.me/c/1/2/4",
    });
    const api = fakeApi();
    const delivered = await deliver(
      api as unknown as Api,
      5,
      "lecture0000",
      "audio-brief",
      root,
      false,
    );
    expect(delivered).toEqual({ link: "https://t.me/c/1/2/4" });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("without a group sends the card here with its buttons, and no placeholders", async () => {
    vi.mocked(syncSummaries).mockResolvedValueOnce(undefined);
    const api = fakeApi();
    await deliver(
      api as unknown as Api,
      5,
      "lecture0000",
      "about",
      await described(),
    );
    const calls = api.sendMessage.mock.calls as unknown as [
      number,
      string,
      { reply_markup?: { inline_keyboard: { callback_data: string }[][] } },
    ][];
    expect(calls.map((c) => c[1])).toEqual([
      "📝 <b>Lecture</b>\nhttps://youtu.be/lecture0000\n\nПро що.",
    ]);
    expect(
      calls[0]![2].reply_markup?.inline_keyboard[0]!.map(
        (b) => b.callback_data,
      ),
    ).toEqual(["summary:text:lecture0000", "summary:audio:lecture0000"]);
  });

  it("without a group sends the shown summary and its audio under the video's name", async () => {
    const root = await described();
    await withAudio(root);
    vi.mocked(syncSummaries).mockResolvedValue(undefined);
    const api = fakeApi();
    await deliver(api as unknown as Api, 5, "lecture0000", "summary", root);
    await deliver(api as unknown as Api, 5, "lecture0000", "audio-brief", root);
    expect(api.sendDocument).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ filename: "Summary: Lecture.md" }),
      expect.anything(),
    );
    expect(api.sendAudio).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ filename: "Brief: Lecture.mp3" }),
      expect.objectContaining({
        title: "Brief: Lecture",
        caption: "🎧 <b>Brief Audio (UA)</b>",
        parse_mode: "HTML",
      }),
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("without a group sends only the part asked for", async () => {
    const root = await described();
    await withAudio(root);
    await writeFile(join(root, "Lecture", "detailed - Oksana.mp3"), "def");
    vi.mocked(syncSummaries).mockResolvedValue(undefined);
    const api = fakeApi();
    await deliver(
      api as unknown as Api,
      5,
      "lecture0000",
      "audio-detailed",
      root,
    );
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(api.sendAudio).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ filename: "Detailed: Lecture.mp3" }),
      expect.objectContaining({ caption: "🎧 <b>Detailed Audio (UA)</b>" }),
    );
  });

  it("without a group sends nothing for a slot not made yet", async () => {
    vi.mocked(syncSummaries).mockResolvedValueOnce(undefined);
    const api = fakeApi();
    await deliver(
      api as unknown as Api,
      5,
      "lecture0000",
      "audio-brief",
      await described(),
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
  });
});
