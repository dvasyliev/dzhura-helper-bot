/** Import this first in a karaoke test: it mocks what the feature uses, which only works before the feature is loaded. */
import { vi } from "vitest";
import { enableYoutube } from "./index.ts";

const fakes = await vi.hoisted(() => import("./index.testing.ts"));
vi.mock("../../lib/telegram/owner.ts", () => fakes.ownerMock);
vi.mock("./youtube.ts", () => fakes.youtubeMock);
vi.mock("../../lib/library/karaoke.ts", async (original) =>
  fakes.libraryMock(await original()),
);
vi.mock("../../lib/jobs/jobs.ts", () => fakes.jobsMock);
vi.mock("./pipeline.ts", () => fakes.pipelineMock);
vi.mock("../../lib/video/info.ts", async (original) =>
  fakes.videoInfoMock(await original()),
);

enableYoutube({ clientId: "id", clientSecret: "secret", playlistId: "list" });

/** A bot API whose `sendMessage` keeps what was sent (as message `messageId`); the other calls (typing, edits, deleting the status) just succeed. */
export function fakeApi(messageId: number) {
  const sendMessage = vi.fn(
    async (_chat: number, _text: string, _options?: object) => ({
      message_id: messageId,
    }),
  );
  return new Proxy(
    { sendMessage, editMessageText: vi.fn(async () => true) },
    {
      get: (target, name) =>
        Reflect.get(target, name) ?? vi.fn(async () => true),
    },
  );
}
