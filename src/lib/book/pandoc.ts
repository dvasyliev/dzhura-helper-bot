import { spawn } from "node:child_process";
import { jobSignal, StoppedError } from "../jobs/stop.ts";

/** The EPUB made from a book folder's book.md. */
export const BOOK_EPUB = "book.epub";

/**
 * Builds an EPUB from a book.md with pandoc; false when pandoc is not installed. A stopped job kills pandoc and
 * rejects with `StoppedError`.
 */
export function buildEpub(
  md: string,
  epub: string,
  { lang, cover }: { lang?: string; cover?: string } = {},
): Promise<boolean> {
  const signal = jobSignal();
  return new Promise((resolve, reject) => {
    const child = spawn(
      "pandoc",
      [
        md,
        "-o",
        epub,
        ...(lang ? ["--metadata", `lang=${lang}`] : []),
        ...(cover ? [`--epub-cover-image=${cover}`] : []),
      ],
      // A book takes pandoc seconds; minutes mean it hangs, and the kill rejects below.
      { stdio: ["ignore", "ignore", "pipe"], timeout: 5 * 60_000, signal },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (signal?.aborted) reject(new StoppedError());
      else if (error.code === "ENOENT") resolve(false);
      else reject(error);
    });
    child.on("close", (code, killedBy) => {
      if (code === 0) resolve(true);
      else if (signal?.aborted) reject(new StoppedError());
      else
        reject(
          new Error(
            `pandoc exited with ${code ?? killedBy}: ${stderr.slice(0, 500)}`,
          ),
        );
    });
  });
}
