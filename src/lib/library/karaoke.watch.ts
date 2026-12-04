import { watchDir } from "./watch.ts";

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
  return watchDir(dir, SHOWN, () => onChange(), delayMs);
}
