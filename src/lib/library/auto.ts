import type { Api } from "grammy";
import { AUDIO_SUMMARY_DIR, SUMMARY_DIR } from "./summary.folders.ts";
import { BOOK_SHOWN, syncBook, syncBooks } from "./books.ts";
import { syncKaraoke } from "./karaoke.ts";
import { watchKaraoke } from "./karaoke.watch.ts";
import { SUMMARY_SHOWN, syncSummaries } from "./summary.ts";
import { watchDir } from "./watch.ts";
import { BOOKS_DIR } from "../shelf/names.ts";

/** Background syncs never message the owner; a failure is logged. */
const QUIET = { quiet: true };

/** The folders to watch; tests point them at a temp dir. */
type Options = {
  dirs?: { books?: string; summary?: string; audio?: string; karaoke?: string };
  delayMs?: number;
};

/**
 * Brings the library group up to date now and after every change on disk: karaoke, summaries and books at start, then
 * a watcher on each folder. Quiet: no message to the owner. Returns the function that stops the watchers.
 */
export function startLibrarySync(
  api: Api,
  log: (message: string, error: unknown) => void = console.error,
  { dirs = {}, delayMs }: Options = {},
): () => void {
  const run = (what: string, work: () => Promise<unknown>) => {
    work().catch((error: unknown) => {
      log(`Syncing ${what} failed:`, error);
    });
  };
  // At start each topic is probed, so one deleted while the bot was off is created again.
  run("the karaoke topic at start", () =>
    syncKaraoke(api, undefined, { ...QUIET, probe: true }),
  );
  run("the summary topics at start", () =>
    syncSummaries(api, undefined, { ...QUIET, probe: true }),
  );
  run("the book topics at start", () => syncBooks(api));
  const stops = [
    watchKaraoke(
      () =>
        run("the karaoke topic after a change", () =>
          syncKaraoke(api, undefined, QUIET),
        ),
      dirs.karaoke,
      delayMs,
    ),
    watchDir(
      dirs.books ?? BOOKS_DIR,
      BOOK_SHOWN,
      (files) => {
        const folders = new Set([...files].map((file) => file.split("/")[0]!));
        for (const folder of folders)
          run(`the book ${folder} after a change`, () =>
            syncBook(api, folder, undefined, { ...QUIET, probe: true }),
          );
      },
      delayMs,
    ),
    ...[dirs.summary ?? SUMMARY_DIR, dirs.audio ?? AUDIO_SUMMARY_DIR].map(
      (dir) =>
        watchDir(
          dir,
          SUMMARY_SHOWN,
          () =>
            run("the summary topics after a change", () =>
              syncSummaries(api, undefined, QUIET),
            ),
          delayMs,
        ),
    ),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
