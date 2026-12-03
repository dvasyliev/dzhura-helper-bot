import { mkdirSync, watch } from "node:fs";

/** A song's version video or its poster: what the karaoke topic shows. HQ copies and the clip are not. */
const SHOWN = /(?: \((?:Karaoke|Vocals)\)\.mp4|(?:^|\/)poster\.jpg)$/;

/**
 * Calls `onChange` `delayMs` after the last change of a song's version video or poster in `dir`, so a song made
 * outside the bot (a script, another session) reaches the karaoke topic; a render's many writes make one call.
 * Returns the function that stops watching.
 */
export function watchKaraoke(
  onChange: () => void,
  dir = "data/karaoke",
  delayMs = 10_000,
): () => void {
  mkdirSync(dir, { recursive: true });
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (!file || !SHOWN.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(onChange, delayMs);
  });
  watcher.on("error", (error) =>
    console.error(`Watching ${dir} failed:`, error),
  );
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
