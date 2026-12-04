import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Seconds by file path, with the size and mtime they were read at: a changed file is probed again. */
const cache = new Map<string, { stamp: string; seconds: number }>();

/** An mp3's length in whole seconds (for Telegram's `duration`), read with `ffprobe` once per file version; undefined when it cannot be read (not cached). */
export async function mp3Seconds(file: string): Promise<number | undefined> {
  try {
    const { size, mtimeMs } = await stat(file);
    const stamp = `${size}:${mtimeMs}`;
    const known = cache.get(file);
    if (known?.stamp === stamp) return known.seconds;
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        file,
      ],
      { timeout: 30_000 },
    );
    const seconds = Math.round(Number(stdout.trim()));
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    cache.set(file, { stamp, seconds });
    return seconds;
  } catch {
    return undefined;
  }
}
