import { describe, expect, it, vi } from "vitest";
import {
  linkTimes,
  splitTitle,
  summaryInput,
  summaryMarkdown,
  writeLevel,
} from "./summarize.ts";

const INFO = {
  title: "Big <Talk>",
  channel: "TED",
  categories: ["Education"],
  chapters: [
    { start: 0, title: "Intro" },
    { start: 3725, title: "End" },
  ],
};

describe("summaryInput", () => {
  it("gives the title, channel, chapters and the transcript", () => {
    expect(summaryInput(INFO, "[0:00] hello\n")).toBe(
      [
        "<video>",
        "Title: Big <Talk>",
        "Channel: TED",
        "Chapters:",
        "[0:00] Intro",
        "[1:02:05] End",
        "</video>",
        "<transcript>",
        "[0:00] hello",
        "</transcript>",
      ].join("\n"),
    );
  });
});

describe("summaryInput in English", () => {
  it("names the language first", () => {
    expect(summaryInput(INFO, "x", "en").split("\n")[0]).toBe(
      "<language>English</language>",
    );
  });
});

describe("linkTimes", () => {
  it("turns every [time] into a link to that moment, once", () => {
    const md = "### [1:02:05] Кінець\n- Думка. [0:07]\n- [0:08](x) вже";
    expect(linkTimes(md, "abc")).toBe(
      "### [1:02:05](https://youtu.be/abc?t=3725) Кінець\n- Думка. [0:07](https://youtu.be/abc?t=7)\n- [0:08](x) вже",
    );
  });
});

describe("summaryMarkdown", () => {
  it("has the title, the source line and the reply with linked times", () => {
    expect(
      summaryMarkdown(
        { ...INFO, title: "T", channel: "C" },
        "abcdefghijk",
        "## Коротко\n\n- x\n\n## Детально\n\n### [1:02] A",
      ),
    ).toBe(
      "# T\n\nC · https://youtu.be/abcdefghijk\n\n## Коротко\n\n- x\n\n## Детально\n\n### [1:02](https://youtu.be/abcdefghijk?t=62) A\n",
    );
  });

  it("has no source line and no links for a recording", () => {
    expect(
      summaryMarkdown(
        { ...INFO, title: "T", channel: undefined, source: "audio" },
        "AgADrecording1",
        "## Детально\n\n### [1:02] A",
      ),
    ).toBe("# T\n\n## Детально\n\n### [1:02] A\n");
  });
});

describe("splitTitle", () => {
  it("takes the first line as the title, without # and quotes", () => {
    expect(splitTitle("Назва\n\nАбзац 1\n\nАбзац 2\n")).toEqual({
      title: "Назва",
      about: "Абзац 1\n\nАбзац 2",
    });
    expect(splitTitle("# «Назва»\n\nА")).toEqual({
      title: "Назва",
      about: "А",
    });
  });

  it("gives no title for a reply of one paragraph", () => {
    expect(splitTitle("Лише абзац.")).toEqual({ about: "Лише абзац." });
  });
});

describe("writeLevel", () => {
  it("describes a recording with its own prompt", async () => {
    const run = vi.fn(async (_prompt: string, _input: string) => "reply");
    await writeLevel("about", { ...INFO, source: "audio" }, "[0:00] hi", run);
    expect(run.mock.calls[0]![0]).toMatch(/prompt-about-audio\.md$/);
  });

  it("asks Claude with the summary prompt and the summary input", async () => {
    const run = vi.fn(async (_prompt: string, _input: string) => "reply");
    await writeLevel("summary", INFO, "[0:00] hi", run, "en");
    expect(run.mock.calls[0]![0]).toMatch(/prompt-summary\.md$/);
    expect(run.mock.calls[0]![1]).toBe(summaryInput(INFO, "[0:00] hi", "en"));
  });
});
