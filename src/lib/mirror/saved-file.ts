import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/** Saves what `contents` returns to the JSON file `file`, one write after another, so an older save never lands over a newer one. */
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
        await writeFile(this.file, JSON.stringify(this.contents()));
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
