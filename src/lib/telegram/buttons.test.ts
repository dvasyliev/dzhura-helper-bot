import { GrammyError, type Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearButtons, isHarmless, replaceButton } from "./buttons.ts";

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

const failing = (error: unknown) =>
  ({
    editMessageReplyMarkup: () => Promise.reject(error),
  }) as unknown as Context;

const telegram = (description: string) =>
  new GrammyError(
    "Call failed",
    { ok: false, error_code: 400, description },
    "editMessageReplyMarkup",
    {},
  );

describe("isHarmless", () => {
  it("accepts «message is not modified» and «message to edit not found»", () => {
    expect(
      isHarmless(telegram("Bad Request: message is not modified: same")),
    ).toBe(true);
    expect(isHarmless(telegram("Bad Request: message to edit not found"))).toBe(
      true,
    );
  });

  it("rejects other Telegram errors and non-Telegram errors", () => {
    expect(isHarmless(telegram("Bad Request: chat not found"))).toBe(false);
    expect(isHarmless(new Error("message is not modified"))).toBe(false);
  });
});

describe("clearButtons", () => {
  it("removes the buttons", async () => {
    const edit = vi.fn().mockResolvedValue(true);
    await clearButtons({ editMessageReplyMarkup: edit } as unknown as Context);
    expect(edit).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    "Bad Request: message is not modified: specified new message content",
    "Bad Request: message to edit not found",
  ])("ignores «%s»", async (description) => {
    await clearButtons(failing(telegram(description)));
    expect(log).not.toHaveBeenCalled();
  });

  it("logs another Telegram error without throwing", async () => {
    await clearButtons(failing(telegram("Forbidden: bot was blocked")));
    expect(log).toHaveBeenCalledOnce();
  });

  it("logs a network error without throwing", async () => {
    await clearButtons(failing(new Error("socket hang up")));
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("replaceButton", () => {
  const card = {
    callbackQuery: {
      message: {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎤 Karaoke", callback_data: "open:1" }],
            [{ text: "📝 Summary", callback_data: "sum:1" }],
          ],
        },
      },
    },
  };

  it("swaps the pressed button and keeps the others", async () => {
    const edit = vi.fn().mockResolvedValue(true);
    await replaceButton(
      { ...card, editMessageReplyMarkup: edit } as unknown as Context,
      "open:1",
      { text: "⏳ Karaoke", callback_data: "busy:1" },
    );
    expect(edit).toHaveBeenCalledWith({
      reply_markup: {
        inline_keyboard: [
          [{ text: "⏳ Karaoke", callback_data: "busy:1" }],
          [{ text: "📝 Summary", callback_data: "sum:1" }],
        ],
      },
    });
  });

  it("ignores «message is not modified»", async () => {
    await replaceButton(
      {
        ...card,
        ...failing(telegram("Bad Request: message is not modified")),
      } as unknown as Context,
      "open:1",
      { text: "⏳ Karaoke", callback_data: "busy:1" },
    );
    expect(log).not.toHaveBeenCalled();
  });
});
