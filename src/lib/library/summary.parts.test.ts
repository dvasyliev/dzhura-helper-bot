import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  migrateLegacyFiles,
  PARTS,
  partAudioFile,
  partMarkdown,
  summaryFile,
} from "./summary.parts.ts";

const SOURCE = "C · https://youtu.be/abcdefghijk";
const BRIEF = `# T\n\n## Стисло\n\n${SOURCE}\n\n### Тема\n\n- а\n`;
const DETAILED = `# T\n\n## Детально\n\n${SOURCE}\n\n### Зміст\n\n- [0:00] А\n\n### [0:00] А\n\n- б [0:05]\n`;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "summary-parts-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = (name: string, text: string) =>
  writeFile(path.join(dir, name), text);

describe("file names", () => {
  it("names the summary and the part audio", () => {
    expect(PARTS).toEqual(["brief", "detailed"]);
    expect(summaryFile("/d", "uk")).toBe("/d/summary.md");
    expect(summaryFile("/d", "en")).toBe("/d/summary.en.md");
    expect(partAudioFile("/d", "brief", "Лада")).toBe("/d/brief - Лада.mp3");
  });
});

describe("partMarkdown", () => {
  const md = `# T\n\nsrc\n\n## Коротко\n\n### Тема\n\n- а\n\n## Зміст\n\n- [0:00] А\n\n## Детально\n\n### [0:00] А\n\n- б\n`;

  it("returns the title and the brief section only", () => {
    const part = partMarkdown(md, "brief");
    expect(part).toContain("# T");
    expect(part).toContain("### Тема");
    expect(part).not.toContain("Детально");
    expect(part).not.toContain("[0:00]");
    expect(part).not.toContain("src");
  });

  it("returns the title and the detailed section only", () => {
    const part = partMarkdown(md, "detailed");
    expect(part).toContain("# T");
    expect(part).toContain("### [0:00] А");
    expect(part).not.toContain("Тема");
    expect(part).not.toContain("## Зміст");
  });

  it("is undefined without the section", () => {
    expect(
      partMarkdown("# T\n\n## Коротко\n\n- а\n", "detailed"),
    ).toBeUndefined();
  });

  it("is undefined for an empty section", () => {
    expect(
      partMarkdown("# T\n\n## Коротко\n\n- а\n\n## Детально\n", "detailed"),
    ).toBeUndefined();
    expect(
      partMarkdown("# T\n\n## Детально\n\n## Зміст\n\n- x\n", "detailed"),
    ).toBeUndefined();
  });

  it("reads English headings", () => {
    const en = "# T\n\n## Brief\n\n- a\n\n## Detailed\n\n### x\n";
    expect(partMarkdown(en, "brief")).toContain("- a");
    expect(partMarkdown(en, "detailed")).toContain("### x");
  });
});

describe("migrateLegacyFiles", () => {
  it("joins brief.md and detailed.md into summary.md", async () => {
    await write("brief.md", BRIEF);
    await write("detailed.md", DETAILED);
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "uk"), "utf8");
    const brief = partMarkdown(md, "brief");
    expect(brief).toContain("### Тема");
    expect(brief).not.toContain("[0:00]");
    expect(partMarkdown(md, "detailed")).toContain("### [0:00] А");
    expect(md).toContain(SOURCE);
    expect(md).toMatch(/## Зміст\n\n- \[0:00\] А/);
    expect((await stat(path.join(dir, "brief.md"))).isFile()).toBe(true);
    expect((await stat(path.join(dir, "detailed.md"))).isFile()).toBe(true);
  });

  it("leaves out the detailed sections of a brief-only folder", async () => {
    await write("brief.md", BRIEF);
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "uk"), "utf8");
    expect(md).not.toContain("## Детально");
    expect(md).not.toContain("## Зміст");
    expect(partMarkdown(md, "brief")).toContain("### Тема");
  });

  it("migrates the English files with English headings", async () => {
    await write("brief.en.md", "# T\n\n## Brief\n\nsrc\n\n### Topic\n\n- a\n");
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "en"), "utf8");
    expect(md).toContain("## Brief");
    expect(partMarkdown(md, "brief")).toContain("### Topic");
  });

  it("changes nothing on a second call", async () => {
    await write("brief.md", BRIEF);
    await migrateLegacyFiles(dir);
    const before = (await stat(summaryFile(dir, "uk"))).mtimeMs;
    await migrateLegacyFiles(dir);
    expect((await stat(summaryFile(dir, "uk"))).mtimeMs).toBe(before);
  });

  it("does not overwrite an existing summary.md", async () => {
    await write("brief.md", BRIEF);
    await write("summary.md", "mine");
    await migrateLegacyFiles(dir);
    expect(await readFile(summaryFile(dir, "uk"), "utf8")).toBe("mine");
  });

  it("leaves no empty brief section for an old brief without topics", async () => {
    await write("brief.md", `# T\n\n## Стисло\n\n${SOURCE}\n`);
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "uk"), "utf8");
    expect(md).not.toContain("## Коротко");
    expect(partMarkdown(md, "brief")).toBeUndefined();
  });

  it("keeps the prose before the first topic of an old brief", async () => {
    await write(
      "brief.md",
      `# T\n\n## Стисло\n\n${SOURCE}\n\nВступ.\n\n### Тема\n\n- а\n`,
    );
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "uk"), "utf8");
    expect(partMarkdown(md, "brief")).toContain("Вступ.");
  });

  it("reads a hand-made file with no level heading, its title is not the source", async () => {
    await write("brief.md", "# T\n\n### Тема\n\n- а\n");
    await migrateLegacyFiles(dir);
    const md = await readFile(summaryFile(dir, "uk"), "utf8");
    expect(md).toBe("# T\n\n## Коротко\n\n### Тема\n\n- а\n");
  });

  it("logs a file it cannot migrate and does not throw", async () => {
    await mkdir(path.join(dir, "brief.md"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await migrateLegacyFiles(dir);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });
});
