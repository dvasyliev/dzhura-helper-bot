import { describe, expect, it, vi } from "vitest";
import {
  setMaking,
  showVersion,
  syncKaraoke,
} from "../../lib/library/karaoke.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { enableYoutube, karaoke } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";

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
  showVersion: vi.fn(async () => true),
  setMaking: vi.fn(),
}));
vi.mock("../../lib/jobs/jobs.ts", () => ({
  busyWith: vi.fn(),
  startJob: vi.fn((_name: string, job: () => Promise<void>) => {
    void job();
    return true;
  }),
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
  it("make-it button runs the job in the private chat", async () => {
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    expect(api.sendMessage.mock.calls[0]?.[0]).toBe(7);
    expect(api.answerCallbackQuery).toHaveBeenCalled();
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
  });

  it("marks the version as being made while the job runs, and syncs the card", async () => {
    vi.mocked(setMaking).mockClear();
    vi.mocked(syncKaraoke).mockClear();
    const api = fakeApi();
    await pressMake(api, "karaoke:make:dQw4w9WgXcQ:vocals");
    await vi.waitFor(() =>
      expect(setMaking).toHaveBeenLastCalledWith(
        "dQw4w9WgXcQ",
        "vocals",
        false,
      ),
    );
    expect(setMaking).toHaveBeenCalledWith("dQw4w9WgXcQ", "vocals", true);
    expect(syncKaraoke).toHaveBeenCalledTimes(2);
  });
});

describe("karaoke card buttons", () => {
  it("a made version's button shows it in the video slot", async () => {
    vi.mocked(syncKaraoke).mockClear();
    const api = fakeApi();
    await pressButton(
      karaoke.composer!,
      api,
      "karaoke:show:dQw4w9WgXcQ:vocals",
    );
    expect(showVersion).toHaveBeenCalledWith("dQw4w9WgXcQ", "vocals");
    expect(syncKaraoke).toHaveBeenCalled();
    expect(api.answerCallbackQuery).toHaveBeenCalled();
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
