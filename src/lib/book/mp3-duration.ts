import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** An mp3's length in whole seconds (for Telegram's `duration`), read with `ffprobe`; undefined when it cannot be read. */
export async function mp3Seconds(file: string): Promise<number | undefined> {
  try {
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
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  } catch {
    return undefined;
  }
}
