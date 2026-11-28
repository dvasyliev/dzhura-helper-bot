import { describe, expect, it, vi } from "vitest";
import { liveStatus, publishStatus } from "./progress.ts";

describe("publishStatus", () => {
  const rows = {
    summaries: {
      name: "Summaries",
      state: "done" as const,
      changed: 2,
      link: "https://t.me/c/1/2",
    },
    karaoke: {
      name: "Karaoke",
      state: "running" as const,
      sent: [1, 3] as const,
    },
    books: [
      {
        name: "A — <One>",
        state: "done" as const,
        changed: 23,
        link: "https://t.me/c/1/5",
      },
      { name: "B — Two", state: "done" as const, changed: 0 },
      { name: "C — Three", state: "waiting" as const },
    ],
  };

  it("shows a line per topic kind, the books as one", () => {
    expect(publishStatus(rows)).toBe(
      [
        "📚 <b>Publishing the library</b> · 3/5 topics",
        "",
        '✅ <a href="https://t.me/c/1/2">Summaries</a> · 2 updated',
        "🔄 Karaoke · 1/3",
        "🔄 Books · 2/3",
        "",
        "<b>Updated</b>",
        '📖 <a href="https://t.me/c/1/5">A — &lt;One&gt;</a> · 23',
      ].join("\n"),
    );
  });

  it("marks what did not change, and lists nothing below when no book changed", () => {
    const same = { state: "done" as const, changed: 0 };
    expect(
      publishStatus(
        {
          summaries: { name: "Summaries", ...same },
          karaoke: { name: "Karaoke", state: "waiting" },
          books: [{ name: "A", ...same }],
        },
        "done",
      ),
    ).toBe(
      [
        "✅ <b>Library is up to date</b> · 3 topics",
        "",
        "☑️ Summaries · no changes",
        "⏳ Karaoke",
        "☑️ Books · no changes",
      ].join("\n"),
    );
  });

  it("says how many books changed once all are done, and leaves the books out when there are none", () => {
    const done = rows.books.map((r) => ({ ...r, state: "done" as const }));
    expect(publishStatus({ ...rows, books: done }).split("\n")[4]).toBe(
      "✅ Books · 1 of 3 updated",
    );
    expect(publishStatus({ ...rows, books: [] })).not.toContain("Books");
  });

  it("says publishing stopped when the group is unavailable", () => {
    expect(publishStatus(rows, "stopped").split("\n")[0]).toBe(
      "⚠️ <b>Publishing stopped</b> · the library group is unavailable",
    );
  });
});

describe("liveStatus", () => {
  it("sends once, then edits at most every interval, and always the last text", async () => {
    let now = 0;
    const send = vi.fn(async () => 9);
    const edit = vi.fn(async () => undefined);
    const show = liveStatus(send, edit, { intervalMs: 3000, now: () => now });
    await show("a");
    now = 1000;
    await show("b");
    now = 3500;
    await show("c");
    now = 4000;
    await show("d", true);
    expect(send).toHaveBeenCalledWith("a", false);
    expect(edit.mock.calls).toEqual([
      [9, "c", false],
      [9, "d", true],
    ]);
  });

  it("keeps going when an edit fails", async () => {
    const edit = vi.fn(async () => {
      throw new Error("message is not modified");
    });
    const show = liveStatus(async () => 9, edit, { intervalMs: 0 });
    await show("a");
    await expect(show("b")).resolves.toBeUndefined();
  });
});
