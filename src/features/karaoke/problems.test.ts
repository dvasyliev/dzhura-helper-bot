import { describe, expect, it, vi } from "vitest";
import { syncKaraoke } from "../../lib/library/karaoke.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { enableYoutube, karaoke } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";

const fakes = await vi.hoisted(() => import("./index.testing.ts"));
vi.mock("../../lib/telegram/owner.ts", () => fakes.ownerMock);
vi.mock("./youtube.ts", () => fakes.youtubeMock);
vi.mock("../../lib/library/karaoke.ts", async (original) =>
  fakes.libraryMock(await original()),
);
vi.mock("../../lib/jobs/jobs.ts", () => fakes.jobsMock);
vi.mock("./pipeline.ts", () => fakes.pipelineMock);
vi.mock("../../lib/video/info.ts", async (original) =>
  fakes.videoInfoMock(await original()),
);

enableYoutube({ clientId: "id", clientSecret: "secret", playlistId: "list" });

function fakeApi() {
  const sendMessage = vi.fn(
    async (_chat: number, _text: string, _options?: object) => ({
      message_id: 1,
    }),
  );
  return new Proxy(
    { sendMessage, editMessageText: vi.fn(async () => true) },
    {
      get: (target, name) =>
        Reflect.get(target, name) ?? vi.fn(async () => true),
    },
  );
}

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
  const api = fakeApi();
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
