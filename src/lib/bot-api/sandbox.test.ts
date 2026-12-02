import { describe, expect, it } from "vitest";
import { sandboxProfile } from "./sandbox.ts";

describe("sandboxProfile", () => {
  const profile = sandboxProfile({
    bin: "/Users/me/bot/data/bot-api-bin/telegram-bot-api",
    dir: "/Users/me/bot/data/bot-api",
    home: "/Users/me",
  });

  it("denies the home folder, then opens only the working folder and the binary's folder", () => {
    const lines = profile.split("\n");
    const denyHome = lines.findIndex((l) =>
      l.includes('(deny file-read* file-write* (subpath "/Users/me"))'),
    );
    const allowDir = lines.findIndex((l) =>
      l.includes(
        '(allow file-read* file-write* (subpath "/Users/me/bot/data/bot-api"))',
      ),
    );
    const allowBin = lines.findIndex((l) =>
      l.includes(
        '(allow file-read* (subpath "/Users/me/bot/data/bot-api-bin"))',
      ),
    );
    expect(denyHome).toBeGreaterThan(-1);
    expect(allowDir).toBeGreaterThan(denyHome); // the last matching rule wins
    expect(allowBin).toBeGreaterThan(denyHome);
  });

  it("lets it write nowhere else", () => {
    expect(profile).toContain('(deny file-write* (subpath "/"))');
    expect(profile.indexOf('(deny file-write* (subpath "/"))')).toBeLessThan(
      profile.indexOf("(allow file-read* file-write* (subpath"),
    );
  });

  it("lets it look up the folders above its working folder, nothing more", () => {
    expect(profile).toContain(
      '(allow file-read-metadata (literal "/") (literal "/Users") (literal "/Users/me") (literal "/Users/me/bot") (literal "/Users/me/bot/data"))',
    );
  });

  it("escapes quotes in paths", () => {
    expect(sandboxProfile({ bin: '/a"b/x', dir: "/d", home: "/h" })).toContain(
      '(subpath "/a\\"b")',
    );
  });
});
