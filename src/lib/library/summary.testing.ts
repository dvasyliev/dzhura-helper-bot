import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A summary file with the three parts. */
export const SUMMARY =
  "# T\n\nsrc\n\n## Коротко\n\n- а\n\n## Зміст\n\n- [0:00] А\n\n## Детально\n\n### [0:00] А\n\n- б\n";

/** The legacy brief and detailed files of an old folder. */
export const LEGACY_BRIEF =
  "# T\n\n## Стисло\n\nC · https://youtu.be/abcdefghijk\n\n### Тема\n\n- а\n";
export const LEGACY_DETAILED =
  "# T\n\n## Детально\n\nC · https://youtu.be/abcdefghijk\n\n### Зміст\n\n- [0:00] А\n\n### [0:00] А\n\n- б [0:05]\n";

/** A described video in `root`: its folder with meta.json and about.md (dated `at`), and the given files (name → text, or "x"). */
export async function video(
  root: string,
  id: string,
  title: string,
  at: number,
  files: string[] = [],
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
  for (const file of files) await writeFile(join(dir, file), SUMMARY);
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

/** An old folder's files: brief.md and detailed.md, both voiced by Andrii. */
export async function legacyFiles(dir: string) {
  await writeFile(join(dir, "brief.md"), LEGACY_BRIEF);
  await writeFile(join(dir, "detailed.md"), LEGACY_DETAILED);
  await writeFile(join(dir, "brief - Andrii.mp3"), "a");
  await writeFile(join(dir, "detailed - Andrii.mp3"), "b");
}
