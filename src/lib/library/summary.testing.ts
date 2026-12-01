import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A described video in `root`: its folder with meta.json and about.md (dated `at`), and the given level files. */
export async function video(
  root: string,
  id: string,
  title: string,
  at: number,
  levels: string[] = [],
  language?: string,
) {
  const dir = join(root, `Channel - ${id}`);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "meta.json"),
    JSON.stringify({ id, title, categories: [], chapters: [], language }),
  );
  await writeFile(join(dir, "about.md"), "Про що.\n\nЩо каже.\n");
  await utimes(join(dir, "about.md"), at, at);
  for (const level of levels) await writeFile(join(dir, `${level}.md`), "x");
}

/** A temp folder's summary root and library state file. */
export async function syncDirs() {
  const root = await mkdtemp(join(tmpdir(), "summary-sync-"));
  return {
    summary: join(root, "summary"),
    audio: join(root, "audio-summary"),
    state: join(root, "library.json"),
  };
}
