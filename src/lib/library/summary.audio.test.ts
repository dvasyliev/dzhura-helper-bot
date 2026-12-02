import type { Api } from "grammy";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { saveState } from "./state.ts";
import {
  findVideo,
  newVideoDir,
  renameVideoDir,
  summaryItems,
  syncSummaries,
} from "./summary.ts";
import { syncDirs, video } from "./summary.testing.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

describe("recordings", () => {
  it("finds a recording in the second root", async () => {
    const videos = await mkdtemp(join(tmpdir(), "summary-"));
    const audio = await mkdtemp(join(tmpdir(), "audio-summary-"));
    const info = { title: "Voice message", categories: [], chapters: [] };
    const dir = await newVideoDir("AgADrecording1", info, audio);
    expect(await findVideo("AgADrecording1", videos, audio)).toEqual({
      dir,
      info: { id: "AgADrecording1", ...info },
    });
  });

  it("renames a recording's folder after the title Claude gave it, with its id on a clash", async () => {
    const root = await mkdtemp(join(tmpdir(), "audio-summary-"));
    const base = { categories: [], chapters: [], source: "audio" as const };
    const first = await newVideoDir(
      "AgADfirst00001",
      { title: "Voice message", ...base },
      root,
    );
    const renamed = await renameVideoDir(first, {
      id: "AgADfirst00001",
      title: "Про сон",
      ...base,
    });
    expect(renamed).toBe(join(root, "Про сон"));
    expect((await findVideo("AgADfirst00001", root))?.info.title).toBe(
      "Про сон",
    );
    const second = await newVideoDir(
      "AgADsecond0001",
      { title: "Voice message", ...base },
      root,
    );
    expect(
      await renameVideoDir(second, {
        id: "AgADsecond0001",
        title: "Про сон",
        ...base,
      }),
    ).toBe(join(root, "Про сон (AgADsecond0001)"));
  });
  it("gives a recording's card no link and no cover, under a contents of recordings", async () => {
    const root = await mkdtemp(join(tmpdir(), "audio-summary-"));
    await video(root, "AgADrecording1", "Про сон", 1000);
    const [contents, card] = await summaryItems(root, undefined, "audio");
    expect(contents).toHaveProperty(
      "text",
      "🎙 <b>Audio summary</b> · 1 recordings\n\n• Про сон",
    );
    expect(card).toEqual(
      expect.objectContaining({
        key: "AgADrecording1/about",
        text: "🎙 <b>Про сон</b>\n\nПро що.\n\nЩо каже.",
      }),
    );
    expect(card).not.toHaveProperty("preview");
  });

  it("posts recordings in their own «🎙 Audio summary» topic", async () => {
    const dirs = await syncDirs();
    await video(dirs.audio, "AgADrecording1", "Про сон", 1000);
    await saveState({ chatId: -100, topics: {} }, dirs.state);
    let next = 1;
    const api = {
      createForumTopic: vi.fn(async (_chat: number, name: string) => ({
        message_thread_id: name === "YouTube summary" ? 9 : 10,
      })),
      sendMessage: vi.fn(async () => ({ message_id: next++ })),
      pinChatMessage: vi.fn(async () => true),
      editMessageText: vi.fn(async () => true),
    };
    const synced = await syncSummaries(api as unknown as Api, dirs);
    expect(api.createForumTopic).toHaveBeenCalledWith(-100, "Audio summary", {
      icon_custom_emoji_id: "5377544228505134960",
    });
    expect(synced?.link("AgADrecording1/about")).toContain("/10/");
  });
});
