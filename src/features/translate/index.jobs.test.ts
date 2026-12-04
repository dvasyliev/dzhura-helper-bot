import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { notify } from "../../lib/telegram/notify.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { translate } from "./index.ts";

vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn(),
  jobSignal: () => undefined,
  stopKeyboard: () => undefined,
}));
vi.mock("../../lib/telegram/notify.ts", () => ({ notify: vi.fn() }));
vi.mock("../../lib/shelf/shelf.ts", () => ({
  folders: async () => ["A - T", "B - U"],
  tryLoadBook: async (folder: string) => ({
    title: folder.split(" - ")[1],
    author: folder.split(" - ")[0],
    chapters: [],
  }),
  loadBook: vi.fn(),
}));

const key = folderKey("A - T");
const data = `translate:${key}`;
const BUTTON = "🌐 Translate to Ukrainian";

function api() {
  return {
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    sendMessage: vi.fn(async () => ({ message_id: 5 })),
  };
}

const press = (a: ReturnType<typeof api>, callback = data) =>
  pressButton(translate.composer!, a, callback, {
    reply_markup: {
      inline_keyboard: [[{ text: BUTTON, callback_data: callback }]],
    },
  });

const answers = (a: ReturnType<typeof api>) =>
  (
    a.answerCallbackQuery.mock.calls as unknown as [
      string,
      { text?: string }?,
    ][]
  ).map(([, options]) => options?.text);

const keyboards = (a: ReturnType<typeof api>) =>
  (
    a.editMessageReplyMarkup.mock.calls as unknown as [
      number,
      number,
      { reply_markup: { inline_keyboard: { text: string }[][] } },
    ][]
  ).map(([, , o]) =>
    o.reply_markup.inline_keyboard.map((r) => r.map((b) => b.text)),
  );

const startArgs = () => vi.mocked(startJob).mock.lastCall!;

beforeEach(() => {
  vi.mocked(startJob).mockClear();
  vi.mocked(notify).mockClear();
});

// Releases the books a test left marked.
afterEach(async () => {
  for (const call of vi.mocked(startJob).mock.calls)
    await call[3](new Error("reset"));
});

describe("translation in the job queue", () => {
  it("queues the book under its translation name and marks the button ⏳", async () => {
    const a = api();
    await press(a);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startArgs()[1]).toBe("Book Translation (UA) - T");
    expect(keyboards(a).at(-1)).toEqual([[`⏳ ${BUTTON}`]]);
  });

  it("answers «Already working on it» to a second press of the same book and starts nothing", async () => {
    await press(api());
    const again = api();
    await press(again);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(answers(again)).toContain("Already working on it");
  });

  it("queues a different book, with no «Please wait»", async () => {
    await press(api());
    const other = api();
    await press(other, `translate:${folderKey("B - U")}`);
    expect(startJob).toHaveBeenCalledTimes(2);
    expect(answers(other)).not.toContain("Already working on it");
    expect(JSON.stringify(other.sendMessage.mock.calls)).not.toContain(
      "Please wait",
    );
  });

  it("on error tells the owner, restores the button and frees the book", async () => {
    const a = api();
    await press(a);
    await startArgs()[3](new Error("boom"));
    expect(vi.mocked(notify).mock.lastCall![2]).toMatch(
      /boom[\s\S]*Continue from the menu\./,
    );
    expect(keyboards(a).at(-1)).toEqual([[BUTTON]]);
    await press(api());
    expect(startJob).toHaveBeenCalledTimes(2);
  });

  it("on a cancel from the queue restores the button and frees the book", async () => {
    const a = api();
    await press(a);
    await startArgs()[4]!();
    expect(keyboards(a).at(-1)).toEqual([[BUTTON]]);
    await press(api());
    expect(startJob).toHaveBeenCalledTimes(2);
  });
});
