import { fakeApi } from "./setup.testing.ts";
import { describe, expect, it, vi } from "vitest";
import { syncKaraoke } from "../../lib/library/karaoke.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { karaoke } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";

const video = (problems?: string[]) => ({
  video: "/k/Song/Song (Karaoke).mp4",
  full: "/k/Song/Song (Karaoke).mp4",
  problems,
});

/** A job of one made-again version whose videos are `videos`, reported to the owner's chat. */
async function runJob(videos: ReturnType<typeof video>[]) {
  vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
    yield* videos;
  });
  vi.mocked(syncKaraoke).mockResolvedValue({
    changed: [],
    link: () => "https://t.me/c/1/2/3",
  });
  const api = fakeApi(1);
  await pressButton(karaoke.composer!, api, "karaoke:make:dQw4w9WgXcQ:music");
  await vi.waitFor(() =>
    expect(
      api.sendMessage.mock.calls.filter(([, text]) => text.includes("Done")),
    ).toHaveLength(videos.length),
  );
  vi.mocked(syncKaraoke).mockResolvedValue(undefined);
  return api.sendMessage.mock.calls;
}

describe("karaoke problems message", () => {
  it("sends what is left to check right after the done message", async () => {
    const calls = await runJob([video(["1:23.40 squeezed «a <b>»"])]);
    expect(calls.at(-2)?.[1]).toContain("Done");
    expect(calls.at(-1)).toEqual([
      7,
      "⚠️ <b>Check these places</b>\n<blockquote expandable>1:23.40 squeezed «a &lt;b&gt;»</blockquote>",
      { parse_mode: "HTML" },
    ]);
  });

  it("sends nothing extra for a video without problems", async () => {
    const calls = await runJob([video(), video([])]);
    expect(
      calls.filter(([, text]) => text.includes("Check these places")),
    ).toEqual([]);
  });
});
