import { describe, expect, it } from "vitest";
import type { Song } from "../../lib/library/karaoke.ts";
import { pageFiles } from "./page.ts";

const meta = { duration: 10, width: 640, height: 360 };
const file = (name: string) => ({ file: name, size: 5, mtime: 1 });

function song(name: string, extra: Partial<Song> = {}): Song {
  return {
    folder: name,
    name,
    id: `id-${name}`,
    meta,
    files: { music: file("m.mp4"), vocals: file("v.mp4") },
    language: "uk",
    artists: [],
    ...extra,
  };
}

/** The songs the page shows, read back from its data. */
function shown(html: string) {
  const json =
    /<script id="songs" type="application\/json">(.*?)<\/script>/s.exec(
      html,
    )![1]!;
  return JSON.parse(json);
}

const play = (guid: string) =>
  `https://player.mediadelivery.net/play/7/${guid}`;

describe("pageFiles", () => {
  it("lists the songs on Bunny by name, each version with its player, the cover from its poster", async () => {
    const files = await pageFiles(
      [
        song("Б", { poster: file("poster.jpg") }),
        song("А"),
        song("Not uploaded"),
      ],
      {
        "Б (Karaoke)": play("b1"),
        "Б (Vocals)": play("b2"),
        "А (Vocals)": play("a2"),
      },
      async () => new Uint8Array([1]),
    );
    expect(shown(files["index.html"] as string)).toEqual([
      {
        name: "А",
        cover: "https://i.ytimg.com/vi/id-А/maxresdefault.jpg",
        vocals: "https://player.mediadelivery.net/embed/7/a2",
      },
      {
        name: "Б",
        cover: "covers/id-Б.jpg",
        karaoke: "https://player.mediadelivery.net/embed/7/b1",
        vocals: "https://player.mediadelivery.net/embed/7/b2",
      },
    ]);
    expect(files["covers/id-Б.jpg"]).toEqual(new Uint8Array([1]));
  });

  it("keeps a song name from closing the data script", async () => {
    const files = await pageFiles(
      [song("</script><b>x")],
      { "</script><b>x (Karaoke)": play("g") },
      async () => new Uint8Array(),
    );
    const html = files["index.html"] as string;
    expect(shown(html)[0].name).toBe("</script><b>x");
  });
});
