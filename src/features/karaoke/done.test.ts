import { afterEach, describe, expect, it, vi } from "vitest";
import { syncKaraoke } from "../../lib/library/karaoke.ts";
import { setShowFiles } from "../../lib/mirror/show.ts";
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

const VIDEO = "data/karaoke/Song/Song (Karaoke).mp4";
const FULL = "data/karaoke/Song/Song (Karaoke) full.mp4";

/** A karaoke made while the library group exists; returns what `showFiles` got, for the «Done» message 21. */
async function madeWithGroup(video: string, full: string) {
  vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
    yield { video, full };
  });
  vi.mocked(syncKaraoke).mockResolvedValue({
    changed: [],
    link: () => "https://t.me/c/1/2/3",
  });
  const show = vi.fn();
  setShowFiles(show);
  // The other calls of the flow (typing, edits, deleting the status) just succeed.
  const api = new Proxy(
    { sendMessage: vi.fn(async () => ({ message_id: 21 })) },
    {
      get: (target, name) =>
        Reflect.get(target, name) ?? vi.fn(async () => true),
    },
  );
  await pressButton(karaoke.composer!, api, "karaoke:make:dQw4w9WgXcQ:music");
  await vi.waitFor(() => expect(show).toHaveBeenCalled());
  return show;
}

describe("karaoke «Done» files", () => {
  afterEach(() => setShowFiles(undefined));

  it("with a library group the «Done» message gets the video path attached", async () => {
    const show = await madeWithGroup(VIDEO, FULL);
    expect(show).toHaveBeenCalledWith(21, [VIDEO, FULL]);
  });

  it("a video that is also the full one is attached once", async () => {
    const show = await madeWithGroup(VIDEO, VIDEO);
    expect(show).toHaveBeenCalledWith(21, [VIDEO]);
  });
});
