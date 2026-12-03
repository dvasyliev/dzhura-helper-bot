import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runClaude } from "../../lib/claude/claude.ts";
import { reviewStoryboard } from "./review.ts";

vi.mock("../../lib/claude/claude.ts", () => ({ runClaude: vi.fn() }));

/** data/karaoke/<song>/storyboard/expected.json in a temporary folder. */
function storyboardOf(song: string) {
  const data = mkdtempSync(path.join(tmpdir(), "review-"));
  const dir = path.join(data, song, "storyboard");
  mkdirSync(dir, { recursive: true });
  return {
    data,
    dir,
    sheets: [path.join(dir, "sheet-01.jpg")],
    expected: path.join(dir, "expected.json"),
  };
}

describe("reviewStoryboard", () => {
  beforeEach(() => vi.mocked(runClaude).mockReset());

  it("asks Claude to read the sheets, with the storyboard folder as its working folder", async () => {
    const { dir, sheets, expected } = storyboardOf("Song");
    vi.mocked(runClaude).mockResolvedValueOnce("[]");
    await reviewStoryboard(sheets, expected);
    const [prompt, input, , options] = vi.mocked(runClaude).mock.calls[0]!;
    expect(prompt).toMatch(/review\.md$/);
    expect(input).toBe([...sheets, expected].join("\n"));
    expect(options).toMatchObject({
      model: "sonnet",
      tools: ["Read"],
      cwd: dir,
      timeoutMs: 5 * 60_000,
    });
  });

  it("reads the answer, also in a json fence, and logs each problem with the song", async () => {
    const { data, sheets, expected } = storyboardOf("Coldplay - Yellow");
    vi.mocked(runClaude).mockResolvedValueOnce(
      '```json\n[{"at":"0:12.40","kind":"cut-off","line":"look at the stars","note":"the last word is cut"}]\n```',
    );
    expect(await reviewStoryboard(sheets, expected)).toEqual([
      {
        at: "0:12.40",
        kind: "cut-off",
        line: "look at the stars",
        note: "the last word is cut",
      },
    ]);
    const logged = readFileSync(path.join(data, "review-log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, string>);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      song: "Coldplay - Yellow",
      at: "0:12.40",
      kind: "cut-off",
      line: "look at the stars",
      note: "the last word is cut",
    });
    expect(Number.isNaN(Date.parse(logged[0]!.date!))).toBe(false);
  });

  it("finds the list in a sentence around it", async () => {
    const { sheets, expected } = storyboardOf("Song");
    vi.mocked(runClaude).mockResolvedValueOnce(
      'Here is what I found:\n[{"at":"0:01.00","kind":"overlap","line":"x","note":"n"}]\nThat is all.',
    );
    expect(await reviewStoryboard(sheets, expected)).toMatchObject([
      { kind: "overlap", at: "0:01.00" },
    ]);
  });

  it("still gives the problems when the log cannot be written", async () => {
    const { data, sheets, expected } = storyboardOf("Song");
    mkdirSync(path.join(data, "review-log.jsonl")); // a folder: the append fails
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runClaude).mockResolvedValueOnce(
      '[{"at":"0:03.00","kind":"colours","line":"a","note":"n"}]',
    );
    expect(await reviewStoryboard(sheets, expected)).toMatchObject([
      { kind: "colours" },
    ]);
    expect(error).toHaveBeenCalledWith(
      "Review log not written:",
      expect.anything(),
    );
    error.mockRestore();
  });

  it("calls a kind it does not know «other»", async () => {
    const { sheets, expected } = storyboardOf("Song");
    vi.mocked(runClaude).mockResolvedValueOnce(
      '[{"at":"0:01.00","kind":"typo","line":"x","note":"n"}]',
    );
    expect(await reviewStoryboard(sheets, expected)).toMatchObject([
      { kind: "other" },
    ]);
  });

  it("logs nothing when there is nothing to report", async () => {
    const { data, sheets, expected } = storyboardOf("Song");
    vi.mocked(runClaude).mockResolvedValueOnce("[]");
    expect(await reviewStoryboard(sheets, expected)).toEqual([]);
    expect(() => readFileSync(path.join(data, "review-log.jsonl"))).toThrow();
  });

  it("rejects on an answer that is not the list", async () => {
    const { sheets, expected } = storyboardOf("Song");
    vi.mocked(runClaude).mockResolvedValueOnce("Looks fine to me");
    await expect(reviewStoryboard(sheets, expected)).rejects.toThrow();
  });
});
