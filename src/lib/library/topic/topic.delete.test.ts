import { describe, expect, it, vi } from "vitest";
import type { LibraryState } from "../state.ts";
import {
  CHAT,
  apiError,
  audio,
  posted,
  topicHarness,
} from "./topic.testing.ts";

vi.mock("../../telegram/owner.ts", () => ({ ownerId: () => 7 }));

const t = topicHarness();

describe("syncTopic with a message too old to delete", () => {
  it("deletes the whole topic and posts it again, the files by their ids", async () => {
    const a = audio("a");
    const b = audio("b");
    const state: LibraryState = {
      chatId: CHAT,
      topics: {
        book: {
          threadId: 3,
          messages: [posted("a", 10, a), posted("b", 11, b)],
          tooBig: {},
        },
      },
    };
    t.api.editMessageMedia.mockRejectedValueOnce(
      apiError("Bad Request: message to edit not found"),
    );
    t.api.deleteMessage.mockRejectedValueOnce(
      apiError("Bad Request: message can't be deleted"),
    );
    await t.sync(state, [a, audio("b", { mtime: 2 })]);

    expect(t.api.deleteForumTopic).toHaveBeenCalledWith(CHAT, 3);
    expect(t.api.createForumTopic).toHaveBeenCalledOnce();
    const topic = state.topics["book"]!;
    expect(topic.threadId).toBe(5);
    expect(topic.messages.map((m) => m.key)).toEqual(["a", "b"]);
    expect(t.api.sendAudio.mock.calls[0]![1]).toBe("f-a");
  });
});
