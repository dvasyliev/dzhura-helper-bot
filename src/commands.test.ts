import { describe, expect, it } from "vitest";
import { label, menuCommands } from "./commands.ts";
import { FEATURES, MENU } from "./features/index.ts";

describe("menuCommands", () => {
  const commands = menuCommands(FEATURES);

  it("lists the menu, the extra commands and no per-feature entry", () => {
    expect(commands.map((c) => c.command)).toEqual([
      "menu",
      "regen",
      "publish",
      "queue",
    ]);
  });

  it.each(commands.map((c) => [c.command, c.description]))(
    "/%s is short and starts with an emoji: %s",
    (_command, description) => {
      expect(description).toMatch(/^\p{Extended_Pictographic}/u);
      expect(description.length).toBeLessThanOrEqual(25);
    },
  );
});

describe("MENU", () => {
  it("has three items", () => {
    expect(MENU.map((m) => m.title)).toEqual([
      "📚 Books",
      "🎤 Karaoke",
      "📝 Summary",
    ]);
  });
});

describe("label", () => {
  it("marks an item whose program is missing", () => {
    expect(label(MENU[2]!, new Set(["ffmpeg"]))).toBe("📝 Summary ⚠️");
  });

  it("leaves an item alone when only programs it does not need are missing", () => {
    expect(label(MENU[1]!, new Set(["pandoc"]))).toBe("🎤 Karaoke");
  });
});
