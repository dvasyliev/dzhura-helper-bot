import { describe, expect, it } from "vitest";
import { BOOK_SHOWN } from "./books.ts";

describe("BOOK_SHOWN", () => {
  it("matches the files a book topic posts", () => {
    for (const file of [
      "x/book.epub",
      "x/book.md",
      "x/Original.pdf",
      "x/translation/source.md",
      "x/audio/Kokoro/001 A.mp3",
      "x/info.json",
      "x/translation/info.json",
    ])
      expect(BOOK_SHOWN.test(file), file).toBe(true);
  });

  it("skips the files the bot writes itself", () => {
    for (const file of [
      "x/thumb.jpg",
      "x/cover.jpg",
      "x/audio/Kokoro/001 A.mp3.part",
    ])
      expect(BOOK_SHOWN.test(file), file).toBe(false);
  });
});
