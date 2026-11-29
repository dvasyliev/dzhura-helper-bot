import { describe, expect, it, vi } from "vitest";
import { isMaking, setMaking, syncKaraoke } from "../../lib/library/karaoke.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { enableYoutube, karaoke, youtubeOff } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";
import { videoInfo } from "../../lib/video/info.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { withOrigin } from "../../lib/telegram/origin.ts";

vi.mock("../../lib/telegram/owner.ts", () => ({ ownerId: () => 7 }));
vi.mock("./youtube.ts", () => ({
  youtube: () => ({
    publish: vi.fn(async () => ({
      url: "https://youtu.be/x",
      inPlaylist: false,
    })),
  }),
}));
vi.mock("../../lib/library/karaoke.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/library/karaoke.ts")>()),
  syncKaraoke: vi.fn(async () => undefined),
  setMaking: vi.fn(),
  isMaking: vi.fn(() => false),
}));
vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn((_api: unknown, _name: string, job: () => Promise<void>) => {
    void job();
  }),
  stopKeyboard: () => undefined,
}));
vi.mock("./pipeline.ts", () => ({
  isSeparated: vi.fn(() => false),
  runKaraoke: vi.fn(async function* () {}),
}));

vi.mock("../../lib/video/info.ts", async (original) => ({
  ...(await original<typeof import("../../lib/video/info.ts")>()),
  videoInfo: vi.fn(async (id: string) =>
    id === "lecture0000"
      ? { title: "L", categories: ["Education"], chapters: [] }
      : id === "unknown0000"
        ? undefined
        : { title: "S", categories: ["Music"], chapters: [] },
  ),
}));

enableYoutube({
  clientId: "id",
  clientSecret: "secret",
  playlistId: "list",
});

describe("karaoke.actions", () => {
  it("offers nothing for a YouTube video that is not music", async () => {
    expect(
      await karaoke.actions?.({ kind: "youtube", id: "lecture0000" }),
    ).toBeUndefined();
  });

  it("still offers karaoke when the video's category is unknown", async () => {
    const actions = await karaoke.actions?.({
      kind: "youtube",
      id: "unknown0000",
    });
    expect(actions?.buttons).toHaveLength(1);
  });

  it("offers karaoke for a YouTube video, with the version as its question", async () => {
    const actions = await karaoke.actions?.({
      kind: "youtube",
      id: "dQw4w9WgXcQ",
    });
    expect(actions?.buttons).toEqual([
      { text: "🎤 Karaoke", data: "karaoke:open:dQw4w9WgXcQ" },
    ]);
    expect(actions?.ask).toBeTypeOf("function");
  });

  it("offers nothing for another link", async () => {
    expect(
      await karaoke.actions?.({ kind: "link", url: "https://example.com" }),
    ).toBeUndefined();
  });
});

function fakeApi() {
  return {
    sendMessage: vi.fn(async (_chatId: number, _text: string) => ({
      message_id: 1,
    })),
    sendChatAction: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  };
}

/** The owner presses a «Make it» button in the library group. */
async function pressMake(api: ReturnType<typeof fakeApi>, data: string) {
  await pressButton(karaoke.composer!, api, data);
}

describe("karaoke make-it button", () => {
  it("names the job in the queue as its status does", async () => {
    await pressMake(fakeApi(), "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(vi.mocked(startJob).mock.lastCall?.[1]).toBe("Karaoke Vocals - S");
  });

  it("make-it button runs the job in the private chat", async () => {
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(api.sendMessage.mock.calls[0]?.[0]).toBe(7);
    expect(api.answerCallbackQuery).toHaveBeenCalled();
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(runKaraoke).toHaveBeenLastCalledWith(
        expect.objectContaining({ reuse: true }),
      ),
    );
  });

  it("shows the job's step on the version's button while it runs, and clears it at the end", async () => {
    vi.mocked(setMaking).mockClear();
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { step: "separate" };
    });
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    await vi.waitFor(() =>
      expect(setMaking).toHaveBeenLastCalledWith(
        "dQw4w9WgXcQ",
        "vocals",
        undefined,
      ),
    );
    // The press shows 1/7 at once, the job again when it starts (no edit: nothing changed).
    expect(vi.mocked(setMaking).mock.calls.map((c) => c[2])).toEqual([
      "1/7",
      "1/7",
      "2/7",
      undefined,
    ]);
  });
});

describe("karaoke queued make-it job", () => {
  it("clears the version's mark on the card when it is cancelled while waiting", async () => {
    vi.mocked(startJob).mockImplementationOnce(() => {});
    vi.mocked(setMaking).mockClear();
    await pressMake(fakeApi(), "karaoke:make:dQw4w9WgXcQ:vocals");
    const onCancel = vi.mocked(startJob).mock.lastCall?.[4];
    expect(vi.mocked(setMaking).mock.lastCall).toEqual([
      "dQw4w9WgXcQ",
      "vocals",
      "1/7",
    ]);
    await onCancel?.();
    expect(vi.mocked(setMaking).mock.lastCall).toEqual([
      "dQw4w9WgXcQ",
      "vocals",
      undefined,
    ]);
  });
});

describe("karaoke card buttons", () => {
  it("a make button shows the first step on the card at once, before the song is looked up", async () => {
    vi.mocked(setMaking).mockClear();
    vi.mocked(syncKaraoke).mockClear();
    vi.mocked(videoInfo).mockClear();
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(setMaking).toHaveBeenNthCalledWith(
      1,
      "dQw4w9WgXcQ",
      "vocals",
      "1/7",
    );
    expect(vi.mocked(syncKaraoke).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(videoInfo).mock.invocationCallOrder[0]!,
    );
  });

  it("a make button answers the press before the slow card sync", async () => {
    vi.mocked(syncKaraoke).mockClear();
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(api.answerCallbackQuery.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(syncKaraoke).mock.invocationCallOrder[0]!,
    );
  });

  it("a press answered too late still starts the job", async () => {
    vi.mocked(startJob).mockClear();
    const api = fakeApi();
    api.answerCallbackQuery.mockRejectedValueOnce(
      new Error("query is too old"),
    );
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(startJob).toHaveBeenCalled();
  });

  it("a second press on a version being made starts no second job", async () => {
    vi.mocked(isMaking).mockReturnValueOnce(true);
    vi.mocked(videoInfo).mockClear();
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(videoInfo).not.toHaveBeenCalled();
    expect(api.answerCallbackQuery.mock.calls[0]).toContainEqual({
      text: "Being made",
    });
  });

  it("a version being made answers that it is being made", async () => {
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:busy");
    expect(api.answerCallbackQuery.mock.calls[0]).toContainEqual({
      text: "Being made",
    });
  });
});

describe("karaoke done message", () => {
  it("says the video was not added to the playlist, then the time it took", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield {
        video: "/k/Song/Song (Karaoke).mp4",
        full: "/k/Song/Song (Karaoke).mp4",
        title: "Song",
        duration: 1,
        width: 1,
        height: 1,
      };
    });
    const link = vi.fn(() => "https://t.me/c/1/2/3");
    vi.mocked(syncKaraoke).mockResolvedValue({ changed: [], link });
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:music");
    await vi.waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        7,
        expect.stringMatching(
          /^<b>✅ Done: Karaoke Music<\/b> - <a href="https:\/\/t\.me\/c\/1\/2\/3">S<\/a>\n\(not added to the playlist\)\n\n⏱ \d+ s$/,
        ),
        { parse_mode: "HTML" },
      ),
    );
    expect(link).toHaveBeenCalledWith("Song/song");
    vi.mocked(syncKaraoke).mockResolvedValue(undefined);
  });

  it("reports a failed upload when YouTube is off, with the missing settings", async () => {
    youtubeOff(["YOUTUBE_PLAYLIST_ID"]);
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield {
        video: "/k/Song/Song (Karaoke).mp4",
        full: "/k/Song/Song (Karaoke).mp4",
      };
    });
    vi.mocked(syncKaraoke).mockResolvedValue({
      changed: [],
      link: () => "https://t.me/c/1/2/3",
    });
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:music");
    await vi.waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        7,
        "⚠️ <b>Didn't upload to YouTube</b>\nThe upload is off; not set: YOUTUBE_PLAYLIST_ID",
        expect.objectContaining({ parse_mode: "HTML" }),
      ),
    );
    vi.mocked(syncKaraoke).mockResolvedValue(undefined);
    enableYoutube({
      clientId: "id",
      clientSecret: "secret",
      playlistId: "list",
    });
  });

  it("names each video of a job with both versions by its own version", async () => {
    const video = (name: string) => ({
      video: `/k/Song/${name}.mp4`,
      full: `/k/Song/${name}.mp4`,
    });
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield video("Song (Karaoke)");
      yield video("Song (Karaoke, vocals)");
    });
    vi.mocked(syncKaraoke).mockResolvedValue({
      changed: [],
      link: () => "https://t.me/c/1/2/3",
    });
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:open:dQw4w9WgXcQ");
    await pressButton(karaoke.composer!, api, "karaoke:both");
    const done = () =>
      api.sendMessage.mock.calls
        .map(([, text]) => text)
        .filter((text) => text.includes("Done"))
        .map((text) => text.split("</b>")[0]);
    await vi.waitFor(() =>
      expect(done()).toEqual([
        "<b>✅ Done: Karaoke Music",
        "<b>✅ Done: Karaoke Vocals",
      ]),
    );
    vi.mocked(syncKaraoke).mockResolvedValue(undefined);
  });
});

describe("karaoke lyrics not found", () => {
  it("says the lyrics service is unreachable and offers both buttons", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { needLyrics: "unreachable", transcript: "la la" };
    });
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:music");
    await vi.waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        7,
        "⚠️ <b>The lyrics service (LRCLIB) is unreachable</b>",
        expect.objectContaining({ parse_mode: "HTML" }),
      ),
    );
  });
});

describe("karaoke lyrics of a song after another song started", () => {
  const SONG_A = "aaaaaaaaaaa";
  const SONG_B = "bbbbbbbbbbb";

  /** Song A asks for lyrics and ends, then song B (from the queue) runs. */
  async function askThenRunAnother() {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { needLyrics: "not_found", transcript: "la la" };
    });
    const api = fakeApi();
    await pressMake(api, `karaoke:make:${SONG_A}:music`);
    await vi.waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        7,
        expect.stringContaining("Couldn't find the lyrics"),
        expect.anything(),
      ),
    );
    await pressMake(api, `karaoke:make:${SONG_B}:music`);
    await vi.waitFor(() =>
      expect(runKaraoke).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: SONG_B }),
      ),
    );
    return api;
  }

  it("«I'll send the lyrics» of song A still asks for them", async () => {
    await askThenRunAnother();
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, `karaoke:mytext:${SONG_A}`);
    expect(api.answerCallbackQuery.mock.calls[0]).not.toContainEqual({
      text: "This button is from an earlier song. Send the link again.",
    });
    expect(api.sendMessage.mock.calls[0]?.[1]).toContain("Send the lyrics");
  });

  it("«Use the recognised lyrics» of song A re-runs song A", async () => {
    await askThenRunAnother();
    await pressButton(
      karaoke.composer!,
      fakeApi(),
      `karaoke:transcript:${SONG_A}`,
    );
    await vi.waitFor(() =>
      expect(runKaraoke).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: SONG_A, useTranscript: true }),
      ),
    );
  });
});

describe("karaoke recognised lyrics", () => {
  it("shows them in a collapsed quote", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { needLyrics: "not_found", transcript: "la <la>" };
    });
    const api = fakeApi();
    await pressMake(api, "karaoke:make:ccccccccccc:music");
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    const shown = fakeApi();
    await vi.waitFor(async () => {
      await pressButton(
        karaoke.composer!,
        shown,
        "karaoke:transcript:ccccccccccc",
      );
      expect(shown.sendMessage.mock.lastCall?.[1]).toContain(
        "\n\n<blockquote expandable>la &lt;la&gt;</blockquote>",
      );
    });
  });
});

describe("karaoke failure of a card's job", () => {
  it("goes to the private chat without a reply to the card in the group", async () => {
    vi.mocked(startJob).mockImplementationOnce(() => {});
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:music");
    const onError = vi.mocked(startJob).mock.lastCall![3];
    await withOrigin({ chatId: -1001, messageId: 9 }, () =>
      onError(new Error("boom")),
    );
    expect(api.sendMessage).toHaveBeenLastCalledWith(
      7,
      expect.stringContaining("boom"),
      expect.not.objectContaining({ reply_parameters: expect.anything() }),
    );
  });
});
