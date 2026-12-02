import { beforeEach, describe, expect, it } from "vitest";
import type {
  MirrorMessage,
  MirrorTopic,
} from "../../../../src/lib/mirror/protocol";
import { useDzhura } from "./store";

const msg = (id: number, html = `m${id}`): MirrorMessage => ({
  id,
  date: id,
  from: "bot",
  html,
});
const topic = (key: string, ids: number[] = []): MirrorTopic => ({
  key,
  name: key,
  book: false,
  messages: ids.map((id) => msg(id)),
});

beforeEach(() => {
  useDzhura.setState(useDzhura.getInitialState());
});

describe("useDzhura.apply", () => {
  it("history, then an upsert replaces in place, then delete removes", () => {
    const { apply } = useDzhura.getState();

    apply({ type: "history", messages: [msg(3), msg(1)] });
    expect(useDzhura.getState().messages.map((m) => m.id)).toEqual([1, 3]);

    apply({ type: "upsert", message: msg(2) });
    apply({ type: "upsert", message: msg(3, "edited") });
    expect(useDzhura.getState().messages.map((m) => [m.id, m.html])).toEqual([
      [1, "m1"],
      [2, "m2"],
      [3, "edited"],
    ]);

    apply({ type: "delete", id: 2 });
    expect(useDzhura.getState().messages.map((m) => m.id)).toEqual([1, 3]);
  });

  it("a topic event replaces that topic only", () => {
    const { apply } = useDzhura.getState();
    apply({
      type: "topics",
      topics: [topic("karaoke", [1]), topic("summary")],
    });
    const summary = useDzhura.getState().topics[1];

    apply({ type: "topic", topic: topic("karaoke", [1, 2]) });

    const { topics } = useDzhura.getState();
    expect(topics[0]?.messages.map((m) => m.id)).toEqual([1, 2]);
    expect(topics[1]).toBe(summary);
  });

  it("a topic event for a new key adds it", () => {
    const { apply } = useDzhura.getState();
    apply({ type: "topics", topics: [topic("karaoke")] });

    apply({ type: "topic", topic: topic("book-a") });

    expect(useDzhura.getState().topics.map((t) => t.key)).toEqual([
      "karaoke",
      "book-a",
    ]);
  });

  it("falls back to the chat when the selected topic disappears", () => {
    const { apply, select } = useDzhura.getState();
    apply({ type: "topics", topics: [topic("book-a")] });
    select("book-a");

    apply({ type: "topics", topics: [] });

    expect(useDzhura.getState().selected).toBe("chat");
  });

  it("keeps the commands, the status, the typing action and the process state", () => {
    const { apply } = useDzhura.getState();

    apply({ type: "commands", commands: [{ command: "a", description: "b" }] });
    apply({ type: "status", status: "running" });
    apply({ type: "typing", action: "typing" });
    apply({ type: "process", state: "crashed", log: ["x"], local: true });

    const s = useDzhura.getState();
    expect(s.commands).toEqual([{ command: "a", description: "b" }]);
    expect(s.status).toBe("running");
    expect(s.typing).toBe("typing");
    expect(s.process).toMatchObject({
      state: "crashed",
      log: ["x"],
      local: true,
    });
  });

  it("clears typing when a bot message arrives", () => {
    const { apply } = useDzhura.getState();
    apply({ type: "typing", action: "typing" });

    apply({ type: "upsert", message: msg(1) });

    expect(useDzhura.getState().typing).toBeUndefined();
  });

  it("queues toasts and alerts until they are dismissed", () => {
    const { apply, dismissNotice } = useDzhura.getState();

    apply({ type: "toast", text: "one", alert: false });
    apply({ type: "toast", text: "two", alert: true });
    const [first, second] = useDzhura.getState().notices;
    expect(first).toMatchObject({ text: "one", alert: false });
    expect(second).toMatchObject({ text: "two", alert: true });
    expect(first?.id).not.toBe(second?.id);

    dismissNotice(first?.id ?? -1);
    expect(useDzhura.getState().notices.map((n) => n.text)).toEqual(["two"]);
  });
});
