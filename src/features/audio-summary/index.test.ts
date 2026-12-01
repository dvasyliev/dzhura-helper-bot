import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { download } from "../../lib/input/input.ts";
import { findVideo, newVideoDir } from "../../lib/library/summary.ts";
import { describe as describeVideo } from "../summary/index.ts";
import { audioSummary } from "./index.ts";

vi.mock("../summary/index.ts", () => ({ describe: vi.fn(async () => {}) }));
vi.mock("../../lib/input/input.ts", async (original) => ({
  ...(await original<typeof import("../../lib/input/input.ts")>()),
  download: vi.fn(async () => Buffer.from("sound")),
}));
vi.mock("../../lib/library/summary.ts", async (original) => ({
  ...(await original<typeof import("../../lib/library/summary.ts")>()),
  findVideo: vi.fn(async () => undefined),
  newVideoDir: vi.fn(),
}));

let dir: string;
beforeEach(async () => {
  vi.clearAllMocks();
  dir = await mkdtemp(join(tmpdir(), "audio-summary-"));
  vi.mocked(newVideoDir).mockResolvedValue(dir);
});

/** The owner sends `message` (its file fields) in the private chat; returns the API and whether it was passed on. */
async function send(message: Record<string, unknown>) {
  const api = { sendMessage: vi.fn(async () => ({})) };
  const update = {
    update_id: 1,
    message: {
      message_id: 3,
      date: 0,
      chat: { id: 7, type: "private" },
      from: { id: 7, is_bot: false, first_name: "Owner" },
      ...message,
    },
  } as unknown as Update;
  const ctx = new Context(update, api as unknown as Api, {} as Context["me"]);
  let passed = false;
  await audioSummary.composer!.middleware()(ctx, async () => {
    passed = true;
  });
  return { api, passed };
}

const voice = { file_id: "f", file_unique_id: "AgADvoice00001", duration: 5 };

describe("audioSummary", () => {
  it("saves a voice message in a new folder and describes it", async () => {
    await send({ voice });
    expect(newVideoDir).toHaveBeenCalledWith(
      "AgADvoice00001",
      { title: "Voice message", categories: [], chapters: [], source: "audio" },
      "data/audio-summary",
    );
    expect(await readFile(join(dir, "source.ogg"), "utf8")).toBe("sound");
    expect(describeVideo).toHaveBeenCalledWith(
      expect.anything(),
      "AgADvoice00001",
    );
  });

  it("names the folder after a sent file, and takes audio, video and video notes", async () => {
    await send({ audio: { ...voice, file_name: "Lecture 1.m4a" } });
    expect(vi.mocked(newVideoDir).mock.calls[0]![1].title).toBe("Lecture 1");
    expect(await readFile(join(dir, "source.m4a"), "utf8")).toBe("sound");
    await send({ video: { ...voice, width: 1, height: 1 } });
    await send({ video_note: { ...voice, length: 1 } });
    await send({
      document: { ...voice, mime_type: "audio/mpeg", file_name: "a.mp3" },
    });
    expect(describeVideo).toHaveBeenCalledTimes(4);
  });

  it("describes a recording sent before without downloading it again", async () => {
    await writeFile(join(dir, "about.md"), "x");
    vi.mocked(findVideo).mockResolvedValueOnce({
      dir,
      info: {
        id: "AgADvoice00001",
        title: "Про сон",
        categories: [],
        chapters: [],
      },
    });
    await send({ voice });
    expect(download).not.toHaveBeenCalled();
    expect(describeVideo).toHaveBeenCalledWith(
      expect.anything(),
      "AgADvoice00001",
    );
  });

  it("refuses a file over 20 MB", async () => {
    const { api } = await send({
      voice: { ...voice, file_size: 30 * 1024 * 1024 },
    });
    expect(api.sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringContaining("over 20 MB"),
      expect.anything(),
      undefined,
    );
    expect(download).not.toHaveBeenCalled();
    expect(describeVideo).not.toHaveBeenCalled();
  });

  it("passes on a document that is not audio or video", async () => {
    const { passed } = await send({
      document: { ...voice, mime_type: "application/zip", file_name: "a.zip" },
    });
    expect(passed).toBe(true);
    expect(describeVideo).not.toHaveBeenCalled();
  });
});
