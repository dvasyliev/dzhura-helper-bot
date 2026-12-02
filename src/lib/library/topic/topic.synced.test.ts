import { afterEach, describe, expect, it, vi } from "vitest";
import { onTopicSynced } from "./topic.ts";
import { audio, contents, topicHarness } from "./topic.testing.ts";

vi.mock("../../telegram/owner.ts", () => ({ ownerId: () => 7 }));

const t = topicHarness();

afterEach(() => onTopicSynced(undefined));

describe("onTopicSynced", () => {
  it("syncTopic calls the onTopicSynced listener with its key, name, items and the posted ids", async () => {
    const listener = vi.fn();
    onTopicSynced(listener);
    const a = audio("a");
    await t.sync({ chatId: -100, topics: {} }, [contents, a]);
    expect(listener).toHaveBeenCalledOnce();
    const synced = listener.mock.calls[0]![0] as {
      posted: { key: string; messageId: number }[];
    };
    expect(synced).toMatchObject({
      key: "book",
      name: "Author — Title",
      items: [contents, a],
    });
    expect(synced.posted.map((p) => [p.key, p.messageId])).toEqual([
      ["contents", 100],
      ["a", 101],
    ]);
  });

  it("a listener that throws is logged and the sync still succeeds", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTopicSynced(() => {
      throw new Error("window closed");
    });
    const result = await t.sync({ chatId: -100, topics: {} }, [contents]);
    expect(result.changed).toEqual(["contents"]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"book"'),
      expect.any(Error),
    );
    log.mockRestore();
  });
});
