import { describe, expect, it } from "vitest";
import {
  MIN_TRACK_CHARS,
  TRACK_CHARS,
  chapters,
  groupChapters,
  stripUrls,
  bookParts,
} from "./tracks.ts";

const chapter = (title: string, size: number) => ({
  title,
  text: "а".repeat(size),
});

describe("groupChapters by the book's chapters", () => {
  const sized = (title: string, size: number, level?: number) => ({
    title,
    text: "а".repeat(size),
    level,
  });

  it("makes each top-level chapter one track, however long, with its sections", () => {
    const tracks = groupChapters([
      sized("Intro", 100, 1),
      sized("One", TRACK_CHARS, 1),
      sized("One A", TRACK_CHARS, 2),
      sized("Two", TRACK_CHARS, 1),
    ]);
    expect(tracks.map((t) => t.title)).toEqual(["Intro", "One", "Two"]);
    expect(tracks[1].text).toContain("\nOne A\n");
  });

  it("guesses chapters from numbered titles in a flat list", () => {
    const tracks = groupChapters([
      sized("About the book", TRACK_CHARS),
      sized("About the author", TRACK_CHARS),
      sized("Chapter 1 | Summary", TRACK_CHARS),
      sized("Key ideas", TRACK_CHARS),
      sized("Chapter 2 | Summary", TRACK_CHARS),
      sized("3.Question", TRACK_CHARS),
      sized("Afterword", TRACK_CHARS),
      sized("Copyright", TRACK_CHARS),
    ]);
    expect(tracks.map((t) => t.title)).toEqual([
      "About the book",
      "Chapter 1 | Summary",
      "Chapter 2 | Summary",
      "Afterword",
    ]);
  });

  it("counts «1. X» titles only in a run from 1", () => {
    const run = ["1. A", "2. B", "3. C"].map((t) => sized(t, TRACK_CHARS));
    expect(groupChapters(run)).toHaveLength(3);
    const loose = ["3. A", "5. B", "9. C"].map((t) => sized(t, 10));
    expect(groupChapters(loose)).toHaveLength(1);
  });

  it("joins a chapter of under about 2 minutes to the track before it", () => {
    const tracks = groupChapters([
      sized("About the book", 100),
      sized("Chapter 1 Summary", TRACK_CHARS),
      sized("Chapter 1 Quotes", MIN_TRACK_CHARS - 1),
      sized("Chapter 2 Quotes", TRACK_CHARS),
      sized("Chapter 1 Quiz", 10),
      sized("Chapter 2 Quiz", 10),
    ]);
    expect(tracks.map((t) => t.title)).toEqual([
      "About the book",
      "Chapter 1 Summary",
      "Chapter 2 Quotes",
    ]);
    expect(tracks[2].text).toContain("\nChapter 2 Quiz\n");
  });

  it("knows Ukrainian and Cyrillic-lookalike numerals", () => {
    const titles = ["Частина друга", "Розділ ХІІ. X", "Глава 5", "Книга перша"];
    expect(
      groupChapters(titles.map((t) => sized(t, TRACK_CHARS))),
    ).toHaveLength(4);
  });
});

describe("groupChapters", () => {
  it("joins short neighbours and puts the later titles on their own lines", () => {
    const [track, ...rest] = groupChapters([
      chapter("One", 300),
      chapter("Two", 400),
    ]);
    expect(rest).toEqual([]);
    expect(track.title).toBe("One");
    expect(track.text).toBe(`${"а".repeat(300)}\nTwo\n${"а".repeat(400)}`);
  });

  it("does not repeat a title the text already starts with", () => {
    const [track] = groupChapters([
      chapter("One", 10),
      { title: "Two", text: "Two\nbody" },
    ]);
    expect(track.text).toBe(`${"а".repeat(10)}\nTwo\nbody`);
  });

  it("starts a new track when the next chapter would not fit", () => {
    const tracks = groupChapters([
      chapter("A", TRACK_CHARS - 100),
      chapter("B", 200),
      chapter("C", 200),
    ]);
    expect(tracks.map((t) => t.title)).toEqual(["A", "B"]);
  });

  it("leaves Verne-like chapters, where no two neighbours fit, untouched", () => {
    const input = [6259, 11582, 12771, 5741, 5448].map((size, i) =>
      chapter(`Розділ ${i + 1}`, size),
    );
    expect(groupChapters(input)).toEqual(input);
  });

  it("keeps a chapter longer than a track on its own", () => {
    const input = [chapter("Long", TRACK_CHARS * 2), chapter("Short", 10)];
    expect(groupChapters(input).map((t) => t.title)).toEqual(["Long", "Short"]);
  });
});

describe("bookParts", () => {
  const track = (first: string) => ({ text: `${first}\nтекст` });

  it("gives each track the book part it is in, from the heading on a part's first track", () => {
    expect(
      bookParts([
        track("Вступ"),
        track("Частина перша"),
        track("Розділ 2"),
        track("PART II"),
        track("Книга третя"),
        track("Примітки"),
      ]),
    ).toEqual([
      undefined,
      "Частина перша",
      "Частина перша",
      "PART II",
      "Книга третя",
      "Книга третя",
    ]);
  });

  it("does not take a longer line or a chapter heading for a part", () => {
    expect(
      bookParts([
        track("Частина перша, у якій ми знайомимось"),
        track("Розділ 2"),
      ]),
    ).toEqual([undefined, undefined]);
  });
});

describe("skipped back matter and URLs", () => {
  const sec = (title: string, size: number, level = 1) => ({
    title,
    text: "а".repeat(size),
    level,
  });
  const book = (sections: ReturnType<typeof sec>[]) => ({
    chapters: sections,
  });
  const body = [
    sec("Вступ", 100),
    sec("Розділ 1", TRACK_CHARS),
    sec("Розділ 2", TRACK_CHARS),
  ];

  it("hides a tail of notes, index and sources, but keeps it with withSkipped", () => {
    const b = book([
      ...body,
      sec("Примітки", 200),
      sec("Покажчик", 200),
      sec("Джерела", 200),
    ]);
    const shown = chapters(b as never);
    const all = chapters(b as never, true);
    expect(all).toHaveLength(4);
    expect(all.map((c) => c.skipped)).toEqual([false, false, false, true]);
    expect(shown).toEqual(all.slice(0, 3));
    expect(all[3]!.text).toContain("Покажчик");
  });

  it("voices an epilogue and drops the notes after it", () => {
    const b = book([
      ...body,
      { title: "Епілог", text: "епілог ".repeat(400), level: 1 },
      { title: "Примітки", text: "нотатки", level: 1 },
    ]);
    const all = chapters(b as never);
    expect(all).toHaveLength(4);
    expect(all[3]!.title).toBe("Епілог");
    expect(all[3]!.text).not.toContain("нотатки");
  });

  it("drops contents before the first chapter and keeps the track numbers", () => {
    const withContents = [
      sec("Вступ", 100),
      { title: "Зміст", text: "зміст-текст", level: 1 },
      ...body.slice(1),
    ];
    const a = chapters(book(withContents) as never, true);
    const without = chapters(book(body) as never, true);
    expect(a).toHaveLength(without.length);
    expect(a.map((c) => c.name)).toEqual(without.map((c) => c.name));
    expect(a[0]!.skipped).toBe(false);
    expect(a[0]!.text).not.toContain("зміст-текст");
  });

  it("skips subsections under the notes too", () => {
    const b = book([
      ...body,
      sec("Примітки", 200),
      sec("До розділу 1", 200, 2),
    ]);
    const all = chapters(b as never, true);
    expect(all).toHaveLength(3 + 1);
    expect(all[3]!.skipped).toBe(true);
    expect(chapters(b as never)).toHaveLength(3);
  });

  it("strips URLs and lines left empty", () => {
    expect(stripUrls("Дивись https://a.b/c далі www.x.y. Кінець")).toBe(
      "Дивись далі. Кінець",
    );
    expect(stripUrls("один\nhttps://a.b/c\nдва\n\nтри")).toBe(
      "один\nдва\n\nтри",
    );
  });
});
