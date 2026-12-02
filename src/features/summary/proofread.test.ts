import { describe, expect, it, vi } from "vitest";
import { applyFixes, parseFixes, proofread } from "./proofread.ts";

const info = {
  title: "Udemy у 2027",
  channel: "",
  categories: [],
  chapters: [],
};

describe("parseFixes", () => {
  it("reads the JSON list, also inside a code fence", () => {
    expect(parseFixes('[{"wrong": "Марселу", "right": "Марсело"}]')).toEqual([
      { wrong: "Марселу", right: "Марсело" },
    ]);
    expect(
      parseFixes('```json\n[{"wrong": "Юдемі", "right": "Udemy"}]\n```'),
    ).toEqual([{ wrong: "Юдемі", right: "Udemy" }]);
  });

  it("takes a reply that is not the list as no fixes", () => {
    expect(parseFixes("Nothing to fix.")).toEqual([]);
    expect(parseFixes('{"wrong": "a"}')).toEqual([]);
  });
});

describe("applyFixes", () => {
  it("replaces every occurrence, keeps times and markdown", () => {
    expect(
      applyFixes("### [0:00] Воронка Марселу\n\n- Марселу каже. [0:05]", [
        { wrong: "Марселу", right: "Марсело" },
      ]),
    ).toBe("### [0:00] Воронка Марсело\n\n- Марсело каже. [0:05]");
  });

  it("skips a fix whose text is not there, is empty or changes nothing", () => {
    const text = "Курси на Udemy.";
    expect(
      applyFixes(text, [
        { wrong: "Coursera", right: "Курсера" },
        { wrong: "", right: "x" },
        { wrong: "Udemy", right: "Udemy" },
      ]),
    ).toBe(text);
  });
});

describe("proofread", () => {
  it("sends the video, the transcript and the text, then applies Claude's fixes", async () => {
    const run = vi.fn(async () => '[{"wrong": "Мейвен", "right": "Maven"}]');
    const text = await proofread(
      info,
      "[0:00] про Maven",
      "Когорти на Мейвен.",
      run,
    );
    expect(text).toBe("Когорти на Maven.");
    const [prompt, input, , options] = run.mock.calls[0] as unknown as [
      string,
      string,
      unknown,
      { effort?: string },
    ];
    expect(options.effort).toBe("medium");
    expect(prompt).toMatch(/prompt-proofread\.md$/);
    expect(input).toContain("Title: Udemy у 2027");
    expect(input).toContain("<transcript>\n[0:00] про Maven\n</transcript>");
    expect(input).toContain("<summary>\nКогорти на Мейвен.\n</summary>");
  });
});
