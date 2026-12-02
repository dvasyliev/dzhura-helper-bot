import { afterEach, describe, expect, it, vi } from "vitest";
import { onTopicSynced } from "./topic.ts";
import { audio, contents, topicHarness } from "./topic.testing.ts";

vi.mock("../../telegram/owner.ts", () => ({ ownerId: () => 7 }));

const t = topicHarness();

afterEach(() => onTopicSynced(undefined));

describe("onTopicSynced", () => {
  it("syncTopic tells the listener the key of the topic it synced", async () => {
    const listener = vi.fn();
    onTopicSynced(listener);
    await t.sync({ chatId: -100, topics: {} }, [contents, audio("a")]);
    expect(listener).toHaveBeenCalledExactlyOnceWith("book");
  });

  it("syncTopic keeps the topic's name for the Mac app", async () => {
    const state = { chatId: -100, topics: {} };
    await t.sync(state, [contents]);
    expect(state.topics).toMatchObject({ book: { name: "Author — Title" } });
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
