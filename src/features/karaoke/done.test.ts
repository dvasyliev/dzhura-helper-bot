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

/** A bot API whose `sendMessage` keeps what was sent (as message 21); the other calls (typing, edits, deleting the status) just succeed. */
function fakeApi() {
  const sendMessage = vi.fn(
    async (_chat: number, _text: string, _options?: object) => ({
      message_id: 21,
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
  const api = fakeApi();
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

/** The ids of the songs the jobs started since the mock was cleared were for. */
const started = () =>
  vi.mocked(runKaraoke).mock.calls.map(([job]) => (job as { id: string }).id);

/** The «Which version?» buttons the last question had. */
function versionButtons(api: ReturnType<typeof fakeApi>): string[] {
  const options = api.sendMessage.mock.lastCall?.[2] as {
    reply_markup: { inline_keyboard: { callback_data: string }[][] };
  };
  return options.reply_markup.inline_keyboard
    .flat()
    .map((b) => b.callback_data);
}

describe("karaoke version question", () => {
  it("makes the song of each question, whichever was asked last and after another started", async () => {
    vi.mocked(runKaraoke).mockClear();
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:open:aaaaaaaaaaa");
    const first = versionButtons(api);
    await pressButton(karaoke.composer!, api, "karaoke:open:bbbbbbbbbbb");
    const second = versionButtons(api);
    expect(first).toEqual([
      "karaoke:music:aaaaaaaaaaa",
      "karaoke:vocals:aaaaaaaaaaa",
      "karaoke:both:aaaaaaaaaaa",
    ]);
    await pressButton(karaoke.composer!, api, first[0]!);
    await pressButton(karaoke.composer!, api, second[1]!);
    await vi.waitFor(() =>
      expect(started()).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]),
    );
  });

  it("turns the question into the job's status, with its Stop button, instead of sending a new message", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { step: "separate" };
    });
    const api = fakeApi();
    const chat = { id: 7, type: "private", first_name: "Owner" };
    await pressButton(karaoke.composer!, api, "karaoke:both:aaaaaaaaaaa", {
      chat,
    });
    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        9,
        expect.stringContaining("Separating the vocals"),
        expect.anything(),
      ),
    );
    // startJob's 6th argument: the message its «In queue» line is shown in.
    const startArgs = fakes.jobsMock.startJob.mock.lastCall as unknown[];
    expect(startArgs[5]).toBe(9);
    const sent = api.sendMessage.mock.calls.map(([, text]) => text);
    expect(sent.filter((text) => text.includes("Processing"))).toEqual([]);
  });

  it("takes the song of a button without its id from the link its question answers", async () => {
    vi.mocked(runKaraoke).mockClear();
    const chat = { id: 7, type: "private", first_name: "Owner" };
    await pressButton(karaoke.composer!, fakeApi(), "karaoke:music", {
      chat,
      reply_to_message: {
        message_id: 5,
        date: 0,
        chat,
        text: "https://youtu.be/ccccccccccc",
      },
    });
    await vi.waitFor(() => expect(started()).toEqual(["ccccccccccc"]));
  });
});
