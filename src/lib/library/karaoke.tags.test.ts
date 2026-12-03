import { describe, expect, it } from "vitest";
import { artistNames, hashtag, songLanguage } from "./karaoke.tags.ts";

describe("songLanguage", () => {
  it("Ukrainian letters make it Ukrainian", () => {
    expect(songLanguage("Ти будеш моїм Фігаро")).toBe("uk");
  });

  it("Russian letters put it in Other", () => {
    expect(songLanguage("Одни хотят и молчат, всё")).toBe("other");
  });

  it("plain Latin is English", () => {
    expect(songLanguage("Look at the stars")).toBe("en");
  });

  it("Latin with letters English has not is Other", () => {
    expect(songLanguage("No co ty, przełam")).toBe("other");
  });

  it("no letters is Other", () => {
    expect(songLanguage("???")).toBe("other");
  });
});

describe("artistNames", () => {
  it("splits on commas, & and feat./ft.", () => {
    expect(artistNames("Mirami feat. VovaZiL'vova")).toEqual([
      "Mirami",
      "VovaZiL'vova",
    ]);
    expect(artistNames("Vova Zi Lvova ft. Іван Дорн")).toEqual([
      "Vova Zi Lvova",
      "Іван Дорн",
    ]);
    expect(artistNames("MANARITA & KUZMER")).toEqual(["MANARITA", "KUZMER"]);
    expect(artistNames("DOVI, Averin, CHURSANOV")).toEqual([
      "DOVI",
      "Averin",
      "CHURSANOV",
    ]);
  });
});

describe("hashtag", () => {
  it("keeps only letters, digits and _", () => {
    expect(hashtag("Jerry Heil")).toBe("#JerryHeil");
    expect(hashtag("O.Torvald")).toBe("#OTorvald");
    expect(hashtag("100лиця")).toBe("#100лиця");
  });

  it("a name with no letters is no tag", () => {
    expect(hashtag("2024")).toBeUndefined();
    expect(hashtag("!!")).toBeUndefined();
  });
});
