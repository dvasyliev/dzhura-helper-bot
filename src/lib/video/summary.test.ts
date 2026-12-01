import { describe, expect, it } from "vitest";
import { aboutMessage } from "./summary.ts";

describe("aboutMessage", () => {
  it("is the escaped title, the link and the paragraphs", () => {
    expect(aboutMessage("Big <Talk>", "Перше.\n\nДруге.\n", "abc")).toBe(
      "📝 <b>Big &lt;Talk&gt;</b>\nhttps://youtu.be/abc\n\nПерше.\n\nДруге.",
    );
  });

  it("is a recording's title under 🎙 with no link without a video id", () => {
    expect(aboutMessage("Про сон", "Перше.")).toBe(
      "🎙 <b>Про сон</b>\n\nПерше.",
    );
  });

  it("keeps within Telegram's 4096 characters by dropping the last paragraphs", () => {
    const text = aboutMessage(
      "T",
      Array(10).fill("x".repeat(1000)).join("\n\n"),
      "abc",
    );
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text).toContain("x");
  });
});
