import { describe, expect, it } from "vitest";
import {
  estimate,
  expectedMinutes,
  friendly,
  problemsText,
} from "./messages.ts";

describe("estimate", () => {
  it("counts the upload of each video and the second render", () => {
    expect(estimate({ separated: true, youtube: true })).toBe(
      "Takes ≈2 min, both ≈4 min.",
    );
    expect(estimate({ separated: false, youtube: true })).toBe(
      "Takes ≈3–4 min, both ≈5–6 min.",
    );
    expect(estimate({ separated: true, youtube: false })).toBe(
      "Takes ≈1 min, both ≈2 min.",
    );
  });
});

describe("expectedMinutes", () => {
  it("is the longer end of the estimate, for one version or both", () => {
    expect(
      expectedMinutes({ separated: false, youtube: true, versions: 1 }),
    ).toBe(4);
    expect(
      expectedMinutes({ separated: false, youtube: true, versions: 2 }),
    ).toBe(6);
    expect(
      expectedMinutes({ separated: true, youtube: false, versions: 2 }),
    ).toBe(2);
  });
});

describe("friendly", () => {
  it.each([
    [
      'YouTube 403: {"error":{"errors":[{"reason":"quotaExceeded"}]}}',
      "today's YouTube upload limit is used up, try tomorrow",
    ],
    [
      'YouTube 400: {"error":{"errors":[{"reason":"uploadLimitExceeded"}]}}',
      "today's YouTube upload limit is used up, try tomorrow",
    ],
    ["Google: access_denied", "YouTube sign-in was cancelled"],
    ["Google: expired_token", "the sign-in code expired, send the link again"],
    ["fetch failed", "no internet connection"],
    [
      "DownloadError: ERROR: [youtube] x: Video unavailable",
      "couldn't download the clip from YouTube",
    ],
    [
      "karaoke exited with code 1",
      "processing failed, details in the bot's log",
    ],
    ["YouTube 500: <html>oops</html>", "YouTube answered with error 500"],
    ["The lyrics are empty.", "The lyrics are empty."],
  ])("%s", (raw, text) => {
    expect(friendly(new Error(raw))).toBe(text);
  });
});

describe("problemsText", () => {
  it("is empty when nothing is left to check", () => {
    expect(problemsText([])).toBe("");
  });

  it("puts the problems in a collapsed quote under a bold line, escaped", () => {
    expect(
      problemsText(["0:05.00 squeezed «a & b»", "1:23.40 «<c>» off"]),
    ).toBe(
      "⚠️ <b>Check these places</b>\n<blockquote expandable>0:05.00 squeezed «a &amp; b»\n1:23.40 «&lt;c&gt;» off</blockquote>",
    );
  });

  it("shows the first 10 and counts the rest", () => {
    const many = Array.from(
      { length: 13 },
      (_, i) => `0:${10 + i}.00 line ${i}`,
    );
    const text = problemsText(many);
    expect(text).toContain("0:19.00 line 9");
    expect(text).not.toContain("line 10");
    expect(text).toContain("\n…and 3 more</blockquote>");
  });
});
