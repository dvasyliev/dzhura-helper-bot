import { describe, expect, it } from "vitest";
import { isAllowedExternal } from "./external";

describe("isAllowedExternal", () => {
  it.each([
    ["https://t.me/x", true],
    ["mailto:a@b", true],
    ["tg://resolve?domain=x", true],
    ["http://x", false],
    ["file:///etc", false],
    ["javascript:alert(1)", false],
    ["not a url", false],
  ])("%s -> %s", (url, allowed) => {
    expect(isAllowedExternal(url)).toBe(allowed);
  });
});
