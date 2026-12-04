import { Context, type Api } from "grammy";
import type { Update } from "grammy/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as shelf from "../../lib/shelf/shelf.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { VOICES } from "../../lib/tts/voice.ts";
import { api } from "./api.testing.ts";
import { audiobook } from "./index.ts";
import { voiceBook } from "./deliver.ts";
import { remaining, SEND_AGAIN } from "./offer.ts";
import { resetPendingForTests, setPending } from "../../lib/state/pending.ts";
import { pendingTestFile } from "../../lib/state/pending.setup.testing.ts";

const FOLDER = "Nobody - Not a real book";
const BOOK = {
  folder: FOLDER,
  title: "Not a real book",
  author: "Nobody",
  chapters: [
    {
      title: "Розділ 1",
      text: "Перший розділ. ".repeat(500),
      level: 1,
    },
    { title: "Примітки", text: "нотатки ".repeat(400), level: 1 },
  ],
};
const UK = VOICES.find((v) => v.language === "uk")!;

vi.mock("./offer.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./offer.ts")>()),
  remaining: vi.fn(async () => []),
}));
vi.mock("./deliver.ts", () => ({
  audiobookName: () => "Audiobook",
  voiceBook: vi.fn(async () => {}),
}));
vi.mock("../../lib/shelf/shelf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/shelf/shelf.ts")>()),
  tryLoadBook: vi.fn(async () => BOOK),
}));
// Runs the job at once, so the voicing can be checked.
vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn((...args: unknown[]) => (args[2] as () => Promise<void>)()),
}));

beforeEach(() => {
  vi.mocked(voiceBook).mockClear();
});

const regen = async (bot: ReturnType<typeof api>, text: string) => {
  const update = {
    update_id: 1,
    message: {
      message_id: 3,
      date: 0,
      chat: { id: 7, type: "private", first_name: "Owner" },
      from: { id: 7, is_bot: false, first_name: "Owner" },
      text,
      entities: [{ type: "bot_command", offset: 0, length: 6 }],
    },
  } as unknown as Update;
  const ctx = new Context(update, bot as unknown as Api, {} as never);
  await audiobook.composer!.middleware()(ctx, async () => {});
};

describe("/regen with a skipped track in the book", () => {
  it("states the real highest number and points to the card button", async () => {
    setPending("picking", { folder: FOLDER });
    vi.mocked(remaining).mockResolvedValue([]);
    const bot = api();
    // a fully voiced book sets the book /regen works on
    await pressButton(audiobook.composer!, bot, `voice:${UK.id}`);
    bot.sendMessage.mockClear();
    await regen(bot, "/regen 9");
    expect(bot.sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringMatching(/from 1 to 2[\s\S]*button on the book's card/),
      expect.anything(),
      undefined,
    );
  });
});

describe("audiobook after a restart", () => {
  it("a voice press voices the book picked before the restart", async () => {
    const saved = pendingTestFile();
    setPending("picking", { folder: FOLDER });
    resetPendingForTests(saved);
    vi.mocked(remaining).mockResolvedValue([
      { index: 0, name: "1", text: "x", title: "1" },
    ]);
    await pressButton(audiobook.composer!, api(), `voice:${UK.id}`);
    expect(vi.mocked(voiceBook).mock.calls[0]![2]).toMatchObject({
      folder: FOLDER,
    });
  });

  it("/regen after a restart re-voices in the saved book and voice", async () => {
    const saved = pendingTestFile();
    setPending("current", { folder: FOLDER, voice: UK.id });
    resetPendingForTests(saved);
    await regen(api(), "/regen 1");
    await vi.waitFor(() => expect(voiceBook).toHaveBeenCalled());
    const call = vi.mocked(voiceBook).mock.calls[0]!;
    expect(call[2]).toMatchObject({ folder: FOLDER });
    expect(call[3]).toBe(UK);
  });

  it("answers Send the book again when the saved folder is gone", async () => {
    setPending("picking", { folder: "gone" });
    vi.mocked(shelf.tryLoadBook).mockResolvedValueOnce(undefined);
    const bot = api();
    await pressButton(audiobook.composer!, bot, `voice:${UK.id}`);
    expect(bot.sendMessage).toHaveBeenCalledWith(
      expect.anything(),
      SEND_AGAIN,
      expect.anything(),
      undefined,
    );
  });

  it("/regen answers Send the book again when the saved folder is gone", async () => {
    setPending("current", { folder: "gone", voice: UK.id });
    vi.mocked(shelf.tryLoadBook).mockResolvedValueOnce(undefined);
    const bot = api();
    await regen(bot, "/regen 1");
    expect(bot.sendMessage).toHaveBeenCalledWith(
      expect.anything(),
      SEND_AGAIN,
      expect.anything(),
      undefined,
    );
    expect(voiceBook).not.toHaveBeenCalled();
  });
});
