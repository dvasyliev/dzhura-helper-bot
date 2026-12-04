import { describe, expect, it, vi } from "vitest";
import { runPython } from "../python/python.ts";
import {
  summaryVoices,
  voiceChapters,
  voiceLabel,
  voicesFor,
} from "./voice.ts";

vi.mock("../python/python.ts", () => ({
  runPython: vi.fn(async function* () {}),
}));

describe("summaryVoices", () => {
  it("offers two voices a language: Ukrainian sped up, English as is", () => {
    const tempos = (language: "uk" | "en") =>
      summaryVoices(language).map((v) => [v.name, v.gender, v.summaryTempo]);
    expect(tempos("uk")).toEqual([
      ["Oksana", "woman", 1.15],
      ["Andrii", "man", 1.15],
    ]);
    expect(tempos("en")).toEqual([
      ["Heart", "woman", 1],
      ["George", "man", 1],
    ]);
    // Audiobooks offer the same two voices.
    expect(voicesFor("en")).toEqual(summaryVoices("en"));
  });
});

describe("voiceLabel", () => {
  it("names a voice by its gender and language, never by its name", () => {
    expect(voiceLabel("Oksana")).toBe("👩 Woman (UA)");
    expect(voiceLabel("Andrii")).toBe("👨 Man (UA)");
    expect(voiceLabel("Heart")).toBe("👩 Woman (EN)");
    expect(voiceLabel("George")).toBe("👨 Man (EN)");
  });

  it("keeps the folder name of a voice no longer offered", () => {
    expect(voiceLabel("Bella")).toBe("Bella");
  });
});

describe("voiceChapters", () => {
  const job = {
    voice: voicesFor("uk")[0]!,
    textDir: "t",
    audioDir: "a",
    dictionary: "d",
    chapters: [],
  };
  const sent = async (extra: object) => {
    for await (const _ of voiceChapters({ ...job, ...extra }));
    return vi.mocked(runPython).mock.lastCall![1] as {
      cache_dir: unknown;
      book: unknown;
      author: unknown;
      cover: unknown;
    };
  };

  it("sends the cache folder, or null when there is none", async () => {
    expect((await sent({ cacheDir: "c" })).cache_dir).toBe("c");
    expect((await sent({})).cache_dir).toBeNull();
  });

  it("sends the book's tags, or nulls for an untagged job", async () => {
    expect(
      await sent({ book: "B", author: "A", cover: "c.jpg" }),
    ).toMatchObject({ book: "B", author: "A", cover: "c.jpg" });
    expect(await sent({})).toMatchObject({
      book: null,
      author: null,
      cover: null,
    });
  });
});
