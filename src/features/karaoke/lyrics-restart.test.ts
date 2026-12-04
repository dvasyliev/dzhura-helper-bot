import "./setup.testing.ts";
import { readFileSync } from "node:fs";
import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { getPending, resetPendingForTests } from "../../lib/state/pending.ts";
import { pendingTestFile } from "../../lib/state/pending.setup.testing.ts";
import { karaoke } from "./index.ts";
import { fakeApi, sendOwnerText } from "./index.testing.ts";
import { runKaraoke } from "./pipeline.ts";

describe("karaoke lyrics step across a restart", () => {
  it("starts the saved song with the lyrics sent after a restart", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { guessedLyrics: "la la" };
    });
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:make:ddddddddddd:music");
    await vi.waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        7,
        expect.stringContaining("Couldn't find the lyrics"),
        expect.anything(),
      ),
    );
    expect(
      JSON.parse(readFileSync(pendingTestFile(), "utf8")).awaiting,
    ).toEqual({
      url: "https://www.youtube.com/watch?v=ddddddddddd",
      id: "ddddddddddd",
      versions: ["music"],
    });
    resetPendingForTests(pendingTestFile());
    await sendOwnerText(karaoke.composer!, api, "Line one\nLine two");
    await vi.waitFor(
      () =>
        expect(runKaraoke).toHaveBeenLastCalledWith(
          expect.objectContaining({
            id: "ddddddddddd",
            versions: ["music"],
            lyricsText: "Line one\nLine two",
          }),
        ),
      { timeout: 3000 },
    );
  });

  it("takes the lyrics once: the awaiting step is cleared", async () => {
    vi.mocked(runKaraoke).mockClear();
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { guessedLyrics: "la la" };
    });
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:make:eeeeeeeeeee:music");
    await vi.waitFor(() => expect(getPending("awaiting")).toBeDefined());
    await sendOwnerText(karaoke.composer!, api, "Line one\nLine two");
    await vi.waitFor(() => expect(runKaraoke).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });
    expect(getPending("awaiting")).toBeUndefined();
    const next = vi.fn();
    const ctx = new Context(
      {
        update_id: 3,
        message: {
          message_id: 11,
          date: 0,
          chat: { id: 7, type: "private", first_name: "Owner" },
          from: { id: 7, is_bot: false, first_name: "Owner" },
          text: "More\nlines",
        },
      } as unknown as Update,
      api as unknown as Api,
      {} as Context["me"],
    );
    await karaoke.composer!.middleware()(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(runKaraoke).toHaveBeenCalledTimes(2);
  });
});
