import type { Context } from "grammy";
import { describe, expect, it } from "vitest";
import { origin, originOf, replyToOrigin, withOrigin } from "./origin.ts";

const ctx = (update: object) => update as unknown as Context;
const chat = { id: 5 };

describe("originOf", () => {
  it("a message is its own origin", () => {
    expect(originOf(ctx({ message: { message_id: 3, chat }, chat }))).toEqual({
      chatId: 5,
      messageId: 3,
    });
  });

  it("a button points to the message the pressed message answers", () => {
    const callbackQuery = {
      message: {
        message_id: 9,
        chat,
        reply_to_message: { message_id: 2, chat },
      },
    };
    expect(originOf(ctx({ callbackQuery }))).toEqual({
      chatId: 5,
      messageId: 2,
    });
  });

  it("a button under a message that answers nothing points to that message", () => {
    const callbackQuery = { message: { message_id: 9, chat } };
    expect(originOf(ctx({ callbackQuery }))).toEqual({
      chatId: 5,
      messageId: 9,
    });
  });

  it("anything else has no origin", () => {
    expect(originOf(ctx({}))).toBeUndefined();
  });
});

describe("replyToOrigin", () => {
  it("is empty outside an update", () => {
    expect(origin()).toBeUndefined();
    expect(replyToOrigin(5)).toEqual({});
  });

  it("replies to the origin of the running update", () => {
    const run = { chatId: 5, messageId: 3 };
    withOrigin(run, () => {
      expect(origin()).toEqual(run);
      expect(replyToOrigin(5)).toEqual({
        reply_parameters: {
          message_id: 3,
          chat_id: 5,
          allow_sending_without_reply: true,
        },
      });
    });
  });

  it("is empty for a message sent to another chat than the origin's", () => {
    withOrigin({ chatId: -1001, messageId: 3 }, () => {
      expect(replyToOrigin(5)).toEqual({});
    });
  });
});
