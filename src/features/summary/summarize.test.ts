import { describe, expect, it, vi } from "vitest";
import {
  levelMarkdown,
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

describe("levelMarkdown", () => {
  it("puts the title, the level, the channel and the link above the linked reply", () => {
    expect(
      levelMarkdown(INFO, "abc", "brief", "### Тема\n\n- Думка. [0:07]\n"),
    ).toBe(
      "# Big <Talk>\n\n## Стисло\n\nTED · https://youtu.be/abc\n\n### Тема\n\n- Думка. [0:07](https://youtu.be/abc?t=7)\n",
    );
    expect(levelMarkdown(INFO, "abc", "detailed", "x")).toContain(
      "## Детально",
    );
    expect(levelMarkdown(INFO, "abc", "brief", "x", "en")).toContain(
      "## Brief",
    );
  });
});

describe("levelMarkdown of a recording", () => {
  it("has no link line and keeps its times plain", () => {
    expect(
      levelMarkdown(
        { ...INFO, channel: undefined, source: "audio" },
        "AgADrecording1",
        "brief",
        "- Думка. [1:05]\n",
      ),
    ).toBe("# Big <Talk>\n\n## Стисло\n\n- Думка. [1:05]\n");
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
    await writeLevel("brief", { ...INFO, source: "audio" }, "[0:00] hi", run);
    expect(run.mock.calls[1]![0]).toMatch(/prompt-brief\.md$/);
  });

  it("asks Claude with the level's prompt", async () => {
    const run = vi.fn(async (_prompt: string, _input: string) => "reply");
    expect(await writeLevel("detailed", INFO, "[0:00] hi", run)).toBe("reply");
    expect(run.mock.calls[0]![0]).toMatch(/prompt-detailed\.md$/);
    await writeLevel("brief", INFO, "[0:00] hi", run, "en");
    expect(run.mock.calls[1]![0]).toMatch(/prompt-brief\.md$/);
    expect(run.mock.calls[1]![1]).toMatch(/^<language>English<\/language>/);
  });

  it("asks Claude with the summary prompt and the summary input", async () => {
    const run = vi.fn(async (_prompt: string, _input: string) => "reply");
    await writeLevel("summary", INFO, "[0:00] hi", run, "en");
    expect(run.mock.calls[0]![0]).toMatch(/prompt-summary\.md$/);
    expect(run.mock.calls[0]![1]).toBe(summaryInput(INFO, "[0:00] hi", "en"));
  });
});
