import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findVideo, newVideoDir, videoFolderName } from "./summary.ts";

describe("video folders", () => {
  it("names a folder «Channel - Title», safe as a file name, like the karaoke songs", () => {
    expect(
      videoFolderName({
        title: "AI: the end?",
        channel: "Lex",
        categories: [],
        chapters: [],
      }),
    ).toBe("Lex - AI_ the end_");
    expect(
      videoFolderName({ title: "...Hidden.", categories: [], chapters: [] }),
    ).toBe("Hidden");
    expect(
      videoFolderName({
        title: "x".repeat(200),
        categories: [],
        chapters: [],
      }),
    ).toHaveLength(100);
  });

  it("makes a video's folder with its id in meta.json, and finds it by that id", async () => {
    const root = await mkdtemp(join(tmpdir(), "summary-"));
    const info = {
      title: "Talk",
      channel: "Lex",
      categories: [],
      chapters: [],
    };
    const dir = await newVideoDir("aaaaaaaaaaa", info, root);
    expect(dir).toBe(join(root, "Lex - Talk"));
    expect(await findVideo("aaaaaaaaaaa", root)).toEqual({
      dir,
      info: { id: "aaaaaaaaaaa", ...info },
    });
    expect(await findVideo("bbbbbbbbbbb", root)).toBeUndefined();
    // A plain file (Finder's .DS_Store) is not a video folder.
    await writeFile(join(root, ".DS_Store"), "");
    expect(await findVideo("aaaaaaaaaaa", root)).toEqual({
      dir,
      info: { id: "aaaaaaaaaaa", ...info },
    });
    // Another video with the same name gets its id after it.
    expect(await newVideoDir("bbbbbbbbbbb", info, root)).toBe(
      join(root, "Lex - Talk (bbbbbbbbbbb)"),
    );
  });
});
