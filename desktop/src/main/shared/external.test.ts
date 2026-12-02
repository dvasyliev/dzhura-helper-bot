import { describe, expect, it, vi } from "vitest";

// The real module is Electron itself, which only runs inside Electron.
vi.mock("electron", () => ({
  BrowserWindow: class {},
  session: {},
  shell: {},
}));

const { isAllowedExternal } = await import("./index");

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
