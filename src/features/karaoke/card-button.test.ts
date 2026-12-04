import "./setup.testing.ts";
import { describe, expect, it, vi } from "vitest";
import { isMaking } from "../../lib/library/karaoke.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { karaoke } from "./index.ts";
import { runKaraoke } from "./pipeline.ts";
import { startJob } from "../../lib/jobs/jobs.ts";

/** A bot API that spies on the two calls the card button makes; any other call just succeeds. */
function fakeApi() {
  const spies = {
    answerCallbackQuery: vi.fn(async (_id: string, _other?: object) => true),
    editMessageReplyMarkup: vi.fn(
      async (_chat: number, _message: number, _other?: object) => true,
    ),
  };
  return new Proxy(spies, {
    get: (target, name) =>
      Reflect.get(target, name) ?? vi.fn(async () => ({ message_id: 1 })),
  });
}

describe("karaoke card button", () => {
  const card = {
    reply_markup: {
      inline_keyboard: [
        [{ text: "🎤 Karaoke", callback_data: "karaoke:open:aaaaaaaaaaa" }],
        [{ text: "📝 Summary", callback_data: "summary:go:aaaaaaaaaaa" }],
      ],
    },
  };

  it("turns into ⏳ and keeps the other buttons", async () => {
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:open:aaaaaaaaaaa", card);
    expect(api.editMessageReplyMarkup.mock.calls[0]?.[2]).toEqual({
      reply_markup: {
        inline_keyboard: [
          [{ text: "⏳ Karaoke", callback_data: "karaoke:busy:aaaaaaaaaaa" }],
          card.reply_markup.inline_keyboard[1],
        ],
      },
    });
  });

  it("a second press while making says so and starts no job", async () => {
    vi.mocked(runKaraoke).mockClear();
    vi.mocked(isMaking).mockReturnValueOnce(true);
    const api = fakeApi();
    await pressButton(karaoke.composer!, api, "karaoke:open:aaaaaaaaaaa", card);
    expect(api.answerCallbackQuery.mock.calls[0]).toContainEqual({
      text: "Being made",
    });
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    expect(runKaraoke).not.toHaveBeenCalled();
  });

  it("the ⏳ button answers while making and goes when the jobs are over", async () => {
    const api = fakeApi();
    vi.mocked(isMaking).mockReturnValueOnce(true);
    await pressButton(karaoke.composer!, api, "karaoke:busy:aaaaaaaaaaa");
    expect(api.answerCallbackQuery.mock.calls[0]).toContainEqual({
      text: "Being made",
    });
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    await pressButton(karaoke.composer!, api, "karaoke:busy:aaaaaaaaaaa");
    expect(api.editMessageReplyMarkup).toHaveBeenCalledOnce();
  });

  const press = (api: ReturnType<typeof fakeApi>, data: string) =>
    pressButton(karaoke.composer!, api, data, card);
  const toasts = (api: ReturnType<typeof fakeApi>) =>
    api.answerCallbackQuery.mock.calls.map((call) => call[1]);

  it("a press while the job waits in the queue starts no second job and ⏳ keeps its button", async () => {
    vi.mocked(startJob).mockClear();
    vi.mocked(startJob).mockImplementationOnce(() => {}); // queued, never started
    const api = fakeApi();
    await press(api, "karaoke:open:qqqqqqqqqqq");
    await press(api, "karaoke:open:qqqqqqqqqqq");
    await press(api, "karaoke:busy:qqqqqqqqqqq");
    expect(startJob).toHaveBeenCalledOnce();
    expect(toasts(api)).toContainEqual({ text: "Being made" });
    expect(api.editMessageReplyMarkup).toHaveBeenCalledOnce(); // only the first press's ⏳
  });

  it("two presses fired together start one job", async () => {
    vi.mocked(startJob).mockClear();
    vi.mocked(startJob).mockImplementationOnce(() => {});
    const api = fakeApi();
    await Promise.all([
      press(api, "karaoke:open:wwwwwwwwwww"),
      press(api, "karaoke:open:wwwwwwwwwww"),
    ]);
    expect(startJob).toHaveBeenCalledOnce();
  });

  it("the id is free again once the job has ended", async () => {
    vi.mocked(runKaraoke).mockClear();
    const api = fakeApi();
    await press(api, "karaoke:open:eeeeeeeeeee");
    await vi.waitFor(() => expect(runKaraoke).toHaveBeenCalledOnce());
    await vi.waitFor(async () => {
      await press(api, "karaoke:open:eeeeeeeeeee");
      expect(runKaraoke).toHaveBeenCalledTimes(2);
    });
  });
});
