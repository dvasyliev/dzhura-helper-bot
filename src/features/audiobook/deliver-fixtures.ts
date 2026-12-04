import { vi } from "vitest";

/** A grammY api whose sends all succeed and are recorded. */
export function fakeApi() {
  return {
    sendAudio: vi.fn(async () => ({})),
    sendMediaGroup: vi.fn(async () => []),
    sendMessage: vi.fn(async () => ({})),
    sendDocument: vi.fn(async () => ({})),
    editMessageText: vi.fn(async () => ({})),
    editMessageReplyMarkup: vi.fn(async () => ({})),
    deleteMessage: vi.fn(async () => true),
  };
}
