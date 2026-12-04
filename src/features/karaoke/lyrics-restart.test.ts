import "./setup.testing.ts";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { resetPendingForTests } from "../../lib/state/pending.ts";
import { karaoke } from "./index.ts";
import { fakeApi, sendOwnerText } from "./index.testing.ts";
import { runKaraoke } from "./pipeline.ts";

let file = "";
beforeEach(() => {
  file = join(tmpdir(), `karaoke-${process.pid}-${Date.now()}.json`);
  resetPendingForTests(file);
});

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
    expect(JSON.parse(readFileSync(file, "utf8")).awaiting).toEqual({
      url: "https://www.youtube.com/watch?v=ddddddddddd",
      id: "ddddddddddd",
      versions: ["music"],
    });
    resetPendingForTests(file);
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
});
