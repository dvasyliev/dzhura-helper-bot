import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Saves what `contents` returns to the JSON file `file`, one write after another, so an older save never lands over a newer one.
 * Each save goes to `<file>.tmp` first and is renamed over the file, so a kill mid-write leaves the last whole save.
 */
export class SavedFile {
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly contents: () => unknown,
  ) {}

  save(): void {
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(path.dirname(this.file), { recursive: true });
        const temp = `${this.file}.tmp`;
        await writeFile(temp, JSON.stringify(this.contents()));
        await rename(temp, this.file);
      } catch (error) {
        // a failed save must not stop the chain or the bot; the next change saves everything again
        console.error(`${this.file} not saved:`, error);
      }
    });
  }

  /** Resolves when every save so far is on disk. */
  flush(): Promise<void> {
    return this.writing;
  }
}
