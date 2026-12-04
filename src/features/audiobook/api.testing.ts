import { vi } from "vitest";

/** A fake bot API that records the messages and button answers. */
export const api = () => ({
  sendMessage: vi.fn(async () => ({ message_id: 1 })),
  answerCallbackQuery: vi.fn(async () => true),
  editMessageReplyMarkup: vi.fn(async () => true),
});
