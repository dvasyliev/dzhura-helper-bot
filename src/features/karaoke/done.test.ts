import { fakeApi } from "./setup.testing.ts";
import { describe, expect, it, vi } from "vitest";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { jobsMock } from "./index.testing.ts";
import { karaoke } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";

/** The ids of the songs the jobs started since the mock was cleared were for. */
const started = () =>
  vi.mocked(runKaraoke).mock.calls.map(([job]) => (job as { id: string }).id);

describe("karaoke start", () => {
  it("makes the song of each press", async () => {
    vi.mocked(runKaraoke).mockClear();
    const api = fakeApi(21);
    await pressButton(karaoke.composer!, api, "karaoke:open:aaaaaaaaaaa");
    await pressButton(karaoke.composer!, api, "karaoke:open:bbbbbbbbbbb");
    await vi.waitFor(() =>
      expect(started()).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]),
    );
  });

  it("shows the job's status with its Stop button in a new message", async () => {
    vi.mocked(runKaraoke).mockImplementationOnce(async function* () {
      yield { step: "separate" };
    });
    const api = fakeApi(21);
    const chat = { id: 7, type: "private", first_name: "Owner" };
    await pressButton(karaoke.composer!, api, "karaoke:open:aaaaaaaaaaa", {
      chat,
    });
    await vi.waitFor(() =>
      expect(api.editMessageText).toHaveBeenCalledWith(
        7,
        21,
        expect.stringContaining("Separating the vocals"),
        expect.anything(),
      ),
    );
    // The status is a new message, not a question turned into one.
    expect(api.sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringContaining("Processing"),
      expect.anything(),
    );
    // startJob's 6th argument: no question to turn into the status.
    const startArgs = jobsMock.startJob.mock.lastCall as unknown[];
    expect(startArgs[5]).toBeUndefined();
  });
});
