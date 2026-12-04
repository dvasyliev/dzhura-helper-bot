import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { notify } from "../../lib/telegram/notify.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";
import { translate } from "./index.ts";
import { translateBook } from "./pipeline/pipeline.ts";

vi.mock("../../lib/jobs/jobs.ts", () => ({
  startJob: vi.fn(),
  jobSignal: () => undefined,
  stopKeyboard: () => "STOP",
}));
vi.mock("./library.ts", () => ({
  doneCount: async () => 0,
  unfinishedTranslations: async () => [],
}));
vi.mock("./pipeline/pipeline.ts", () => ({
  PARALLEL: 3,
  translateMinutes: () => 1,
  translateBook: vi.fn(
    async (
      source: unknown,
      options: { onProgress: (p: object) => Promise<void> },
    ) => {
      await options.onProgress({ done: 1, total: 2, ran: 1 });
      return {
        book: { title: "T", author: "A", chapters: [] },
        epub: undefined,
        report: { fixed: 0, problems: 0, unchecked: 0 },
        usage: {
          calls: 0,
          input: 0,
          output: 0,
          cacheWrite: 0,
          cacheRead: 0,
          costUsd: 0,
        },
      };
    },
  ),
}));
vi.mock("../../lib/book/info.ts", () => ({ readInfo: async () => undefined }));
vi.mock("../../lib/claude/ai-usage.ts", () => ({
  reportAi: async () => {},
  spentText: () => "",
}));
vi.mock("../audiobook/index.ts", () => ({
  offer: async () => {},
  SEND_AGAIN: "again",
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
    editMessageText: vi.fn(async () => true),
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
      (
        { reply_markup: { inline_keyboard: { text: string }[][] } } | undefined
      )?,
    ][]
  )
    .filter(([, , o]) => o) // the status message's Stop button is dropped without a keyboard
    .map(([, , o]) =>
      o!.reply_markup.inline_keyboard.map((r) => r.map((b) => b.text)),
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

  it("gives the status message a Stop button and drops it when the job ends", async () => {
    const a = api();
    await press(a);
    await startArgs()[2]();
    expect((a.sendMessage.mock.calls[0] as unknown[])[2]).toMatchObject({
      reply_markup: "STOP",
    });
    const edits = a.editMessageText.mock.calls as unknown as [
      number,
      number,
      string,
      { reply_markup?: string },
    ][];
    expect(edits.map((e) => e[3].reply_markup)).toEqual(["STOP"]);
    const dropped = (
      a.editMessageReplyMarkup.mock.calls as unknown as [
        number,
        number,
        unknown?,
      ][]
    ).filter(([, id, markup]) => id === 5 && markup === undefined);
    expect(dropped).toHaveLength(1);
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

  it("on a stop restores the button, sends no failure text and frees the book", async () => {
    vi.mocked(translateBook).mockRejectedValueOnce(new StoppedError());
    const a = api();
    await press(a);
    await startArgs()[2]().catch(() => {}); // the stop reaches jobs.ts, which answers it itself
    expect(keyboards(a).at(-1)).toEqual([[BUTTON]]);
    expect(notify).not.toHaveBeenCalled();
    await press(api());
    expect(startJob).toHaveBeenCalledTimes(2);
  });
});
