import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import {
  findVideo,
  setMaking,
  summaryItems,
  syncSummaries,
} from "../../lib/library/summary.ts";
import { SUMMARY } from "../../lib/library/summary.testing.ts";
import { startJob } from "../../lib/jobs/jobs.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { prepare } from "./transcript.ts";
import { summary } from "./index.ts";

/** The owner presses a button under the card (message 9) in the library group. */
export function pressApi() {
  return {
    answerCallbackQuery: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
    sendMessage: vi.fn(async () => ({ message_id: 5 })),
    sendDocument: vi.fn(async () => ({})),
    sendAudio: vi.fn(async () => ({})),
  };
}

/** The texts the owner was answered with. */
export const answered = (api: ReturnType<typeof pressApi>) =>
  (
    api.answerCallbackQuery.mock.calls as unknown as [
      string,
      { text?: string }?,
    ][]
  ).map(([, options]) => options?.text);

/** The texts of each keyboard put in place of the card's buttons. */
export const keyboards = (api: ReturnType<typeof pressApi>) =>
  (
    api.editMessageReplyMarkup.mock.calls as unknown as [
      number,
      number,
      { reply_markup: { inline_keyboard: { text: string }[][] } },
    ][]
  ).map(([, , options]) =>
    options.reply_markup.inline_keyboard.map((row) => row.map((b) => b.text)),
  );

/** Presses `data`; returns the texts of each keyboard put in place of the card's buttons. */
export async function press(data: string, api = pressApi()) {
  await pressButton(summary.composer!, api, data, { text: "📝 Lecture" });
  return keyboards(api);
}

/** A video's folder holding `files` (summary files get the three-part text) and showing `shown`; the chat gets what the topic would show. */
export async function folder(
  files: string[],
  shown?: object,
  language?: string,
) {
  const root = await mkdtemp(join(tmpdir(), "summary-"));
  const dir = join(root, "Lecture");
  await mkdir(dir);
  const info = {
    id: "lecture0000",
    title: "L",
    categories: [],
    chapters: [],
    language,
  };
  await writeFile(join(dir, "meta.json"), JSON.stringify(info));
  await writeFile(join(dir, "about.md"), "Про що.\n");
  for (const file of files)
    await writeFile(join(dir, file), file.endsWith(".md") ? SUMMARY : "x");
  if (shown) await writeFile(join(dir, "shown.json"), JSON.stringify(shown));
  vi.mocked(findVideo).mockResolvedValue({ dir, info });
  vi.mocked(syncSummaries).mockResolvedValue(undefined);
  vi.mocked(prepare).mockResolvedValue({ dir, info, transcript: "[0:00] hi" });
  const lib = await vi.importActual<
    typeof import("../../lib/library/summary.ts")
  >("../../lib/library/summary.ts");
  vi.mocked(summaryItems).mockImplementation((_root, link) =>
    lib.summaryItems(root, link),
  );
  return dir;
}
export const shownOf = async (dir: string) =>
  JSON.parse(await readFile(join(dir, "shown.json"), "utf8")) as unknown;

/** Runs the job the last press queued, as the queue does: a failure goes to its handler. */
export async function runJob() {
  const [, , job, failed] = vi.mocked(startJob).mock.lastCall!;
  await job().catch(failed);
}

export const KEYS = [
  "lecture0000/summary",
  "lecture0000/audio-brief",
  "lecture0000/audio-detailed",
];

export function resetSlots() {
  vi.clearAllMocks();
  for (const key of KEYS) setMaking(key, false);
}
