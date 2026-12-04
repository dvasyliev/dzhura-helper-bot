import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { loadState, saveState } from "./state.ts";
import { syncDirs, video } from "./summary.testing.ts";
import { syncSummaries } from "./summary.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

/** Seeds the summary topic with messages for `keys` and returns a fake api. */
async function seeded(
  dirs: Awaited<ReturnType<typeof syncDirs>>,
  keys: string[],
) {
  await video(dirs.summary, "aaaaaaaaaaa", "First", 1000);
  await saveState(
    {
      chatId: -100,
      topics: {
        summary: {
          threadId: 9,
          messages: keys.map((key, i) => ({
            key,
            messageId: i + 1,
            kind: "text" as const,
            version: "old",
          })),
          tooBig: {},
        },
      },
    },
    dirs.state,
  );
  return {
    editForumTopic: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
    sendMessage: vi.fn(async () => ({ message_id: 99 })),
  };
}

describe("syncSummaries", () => {
  it("moves the brief messages into the slots and deletes the detailed ones, keeping every other message in place", async () => {
    const dirs = await syncDirs();
    const api = await seeded(dirs, [
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/brief/title",
      "aaaaaaaaaaa/brief",
      "aaaaaaaaaaa/brief/audio",
      "aaaaaaaaaaa/detailed/title",
      "aaaaaaaaaaa/detailed",
      "aaaaaaaaaaa/detailed/audio",
    ]);
    await syncSummaries(api as unknown as Api, dirs);
    expect(api.deleteMessage.mock.calls).toEqual([
      [-100, 3],
      [-100, 6],
      [-100, 7],
      [-100, 8],
    ]);
    // Only the new detailed-audio slot is posted.
    expect(api.sendMessage.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      "🎧 Detailed audio",
    ]);
  });

  it("renames the old single audio message to the brief audio slot without deleting it", async () => {
    const dirs = await syncDirs();
    const api = await seeded(dirs, [
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/summary",
      "aaaaaaaaaaa/audio",
    ]);
    await syncSummaries(api as unknown as Api, dirs);
    const keys = (await loadState(dirs.state)).topics.summary?.messages.map(
      (m) => [m.key, m.messageId],
    );
    expect(keys).toContainEqual(["aaaaaaaaaaa/audio-brief", 4]);
    expect(api.deleteMessage).not.toHaveBeenCalledWith(-100, 4);
  });

  it("posts them in the «📝 Summary» topic", async () => {
    const dirs = await syncDirs();
    await video(dirs.summary, "aaaaaaaaaaa", "First", 1000, ["summary.md"]);
    await saveState({ chatId: -100, topics: {} }, dirs.state);
    let next = 1;
    const sent = async () => ({ message_id: next++ });
    const api = {
      createForumTopic: vi.fn(async () => ({ message_thread_id: 9 })),
      sendMessage: vi.fn(sent),
      pinChatMessage: vi.fn(async () => true),
      editMessageText: vi.fn(async () => true),
      sendDocument: vi.fn(async () => ({
        ...(await sent()),
        document: { file_id: "f" },
      })),
    };
    const synced = await syncSummaries(api as unknown as Api, dirs);
    expect(api.createForumTopic).toHaveBeenCalledWith(-100, "YouTube summary", {
      icon_custom_emoji_id: "5373251851074415873",
    });
    expect(synced?.changed).toEqual([
      "contents",
      "aaaaaaaaaaa/about",
      "aaaaaaaaaaa/summary",
      "aaaaaaaaaaa/audio-brief",
      "aaaaaaaaaaa/audio-detailed",
    ]);
    // A second pass links the description in the contents.
    expect(api.editMessageText).toHaveBeenCalledWith(
      -100,
      1,
      expect.stringContaining('/9/2">First</a>'),
      expect.anything(),
    );
  });
});
