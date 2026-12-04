import { Context, type Api, type Composer } from "grammy";
import type { Update } from "grammy/types";
import { vi } from "vitest";

/** What the karaoke feature's tests replace with fakes; each test file passes these to `vi.mock`. */
export const ownerMock = { ownerId: () => 7 };

export const youtubeMock = {
  youtube: () => ({
    publish: vi.fn(async () => ({
      url: "https://youtu.be/x",
      inPlaylist: false,
    })),
  }),
};

/** The library module with no group: nothing syncs until a test says so. */
export const libraryMock = <T extends object>(original: T) => ({
  ...original,
  syncKaraoke: vi.fn(async () => undefined),
  setMaking: vi.fn(),
  isMaking: vi.fn(() => false),
});

/** A job runs at once, in the test's own flow. */
export const jobsMock = {
  startJob: vi.fn((_api: unknown, _name: string, job: () => Promise<void>) => {
    void job();
  }),
  stopKeyboard: () => undefined,
};

export const pipelineMock = {
  isSeparated: vi.fn(() => false),
  runKaraoke: vi.fn(async function* () {}),
};

/** `lecture0000` is not music, `unknown0000` has no info, any other video is a song. */
export const videoInfoMock = <T extends object>(original: T) => ({
  ...original,
  videoInfo: vi.fn(async (id: string) =>
    id === "lecture0000"
      ? { title: "L", categories: ["Education"], chapters: [] }
      : id === "unknown0000"
        ? undefined
        : { title: "S", categories: ["Music"], chapters: [] },
  ),
});

/** A bot API whose calls the karaoke tests spy on; they all succeed. */
export function fakeApi() {
  return {
    sendMessage: vi.fn(async (_chatId: number, _text: string) => ({
      message_id: 1,
    })),
    sendChatAction: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  };
}

/** The owner sends `text` in the private chat, to `composer`. */
export async function sendOwnerText(
  composer: Composer<Context>,
  api: ReturnType<typeof fakeApi>,
  text: string,
) {
  const update = {
    update_id: 2,
    message: {
      message_id: 10,
      date: 0,
      chat: { id: 7, type: "private", first_name: "Owner" },
      from: { id: 7, is_bot: false, first_name: "Owner" },
      text,
    },
  } as unknown as Update;
  const ctx = new Context(update, api as unknown as Api, {} as Context["me"]);
  await composer.middleware()(ctx, async () => {});
}
