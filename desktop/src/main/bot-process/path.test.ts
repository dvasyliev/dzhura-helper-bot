import { describe, expect, it } from "vitest";
import { botPath } from "./path";

describe("botPath", () => {
  it("puts the node folder first and keeps /usr/bin", () => {
    const path = botPath("/n/bin", "/Users/me");
    expect(path).toBe(
      "/n/bin:/opt/homebrew/bin:/Users/me/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    );
  });

  it("adds the current PATH at the end when given", () => {
    expect(botPath("/n/bin", "/h", "/extra")).toMatch(/:\/sbin:\/extra$/);
  });
});
