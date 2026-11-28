import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import {
  karaokeItems,
  makeButton,
  setMaking,
  showVersion,
  songs,
  syncKaraoke,
  type Song,
} from "./karaoke.ts";
import { saveState } from "./state.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

const meta = { duration: 10, width: 640, height: 360 };

function song(folder: string, files: Song["files"]): Song {
  return { folder, name: folder, id: `id-${folder}`, meta, files };
}

const file = (name: string, mtime = 1) => ({ file: name, size: 5, mtime });

describe("karaokeItems", () => {
  it("starts with a pinned contents: each song's name, linked to its card once posted", () => {
    const items = karaokeItems(
      [
        song("A & B", { music: file("A (Karaoke).mp4", 1) }),
        song("C", { vocals: file("C (Vocals).mp4", 2) }),
      ],
      [],
      {},
      (key) => (key === "A & B/song" ? "https://t.me/c/1/9/3" : undefined),
    );
    expect(items[0]).toEqual({
      key: "contents",
      kind: "text",
      text: '🎤 <b>Karaoke</b> · 2 songs\n\n• <a href="https://t.me/c/1/9/3">A &amp; B</a>\n• C',
      pin: true,
    });
  });

  it("a song uploaded to YouTube is one card: original link under its cover, URL buttons to the uploads", () => {
    const items = karaokeItems(
      [
        song("Song", {
          music: file("Song (Karaoke).mp4"),
          vocals: file("Song (Vocals).mp4"),
        }),
      ],
      [],
      { "Song (Karaoke)": "abc", "Song (Vocals)": "def" },
    );
    expect(items.map((i) => i.key)).toEqual(["contents", "Song/song"]);
    expect(items[1]).toEqual({
      key: "Song/song",
      kind: "text",
      text: "🎤 <b>Song</b>\nhttps://youtu.be/id-Song",
      preview: "https://i.ytimg.com/vi/id-Song/maxresdefault.jpg",
      buttons: [
        { text: "🎵 Karaoke", url: "https://youtu.be/abc" },
        { text: "🎤 Vocals", url: "https://youtu.be/def" },
      ],
    });
  });

  it("a version not made yet gets a button that makes it", () => {
    const [, card] = karaokeItems(
      [song("Song", { music: file("Song (Karaoke).mp4") })],
      [],
      { "Song (Karaoke)": "abc" },
    );
    expect(card).toMatchObject({
      buttons: [
        { text: "🎵 Karaoke", url: "https://youtu.be/abc" },
        { text: "🎤 Make Vocals", data: "karaoke:make:id-Song:vocals" },
      ],
    });
  });

  it("a version being made shows ⏳ on its button", () => {
    setMaking("id-Song", "vocals", true);
    const [, card] = karaokeItems(
      [song("Song", { music: file("Song (Karaoke).mp4") })],
      [],
      { "Song (Karaoke)": "abc" },
    );
    setMaking("id-Song", "vocals", false);
    expect(card).toMatchObject({
      buttons: [
        { text: "🎵 Karaoke", url: "https://youtu.be/abc" },
        { text: "⏳ Vocals…", data: "karaoke:busy" },
      ],
    });
  });

  it("a version made but not on YouTube goes in the video slot under the card, its button shows it there", () => {
    const items = karaokeItems(
      [
        song("Song", {
          music: file("Song (Karaoke).mp4"),
          vocals: file("Song (Vocals).mp4"),
        }),
      ],
      [],
      {},
    );
    expect(items.map((i) => i.key)).toEqual([
      "contents",
      "Song/song",
      "Song/video",
    ]);
    expect(items[1]).toMatchObject({
      buttons: [
        { text: "🎵 Karaoke", data: "karaoke:show:id-Song:music" },
        { text: "🎤 Vocals", data: "karaoke:show:id-Song:vocals" },
      ],
    });
    expect(items[2]).toMatchObject({
      key: "Song/video",
      kind: "video",
      file: "Song (Karaoke).mp4",
      caption: "🎤 <b>Song (Karaoke)</b>",
      video: meta,
    });
  });

  it("the slot shows the version picked last", () => {
    const picked = {
      ...song("Song", {
        music: file("Song (Karaoke).mp4"),
        vocals: file("Song (Vocals).mp4"),
      }),
      shown: "vocals" as const,
    };
    const items = karaokeItems([picked], [], {});
    expect(items[2]).toMatchObject({
      file: "Song (Vocals).mp4",
      caption: "🎤 <b>Song (Vocals)</b>",
    });
  });

  it("posted songs keep their order, new songs go last", () => {
    const a = song("A", { music: file("A (Karaoke).mp4", 5) });
    const b = song("B", { music: file("B (Karaoke).mp4", 3) });
    const c = song("C", { music: file("C (Karaoke).mp4", 1) });
    const keys = karaokeItems([a, b, c], ["contents", "B/song", "B/video"], {
      "A (Karaoke)": "a",
      "B (Karaoke)": "b",
      "C (Karaoke)": "c",
    }).map((i) => i.key);
    expect(keys).toEqual(["contents", "B/song", "C/song", "A/song"]);
  });
});

describe("makeButton", () => {
  it("data fits 64 bytes", () => {
    const button = makeButton("dQw4w9WgXcQ", "vocals");
    expect(button).toEqual({
      text: "🎤 Make Vocals",
      data: "karaoke:make:dQw4w9WgXcQ:vocals",
    });
    expect(Buffer.byteLength(button.data)).toBeLessThanOrEqual(64);
  });
});

describe("songs", () => {
  it("songs ignores HQ copies, clip.mp4 and folders without current versions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "karaoke-"));
    const put = async (path: string, text = "x") => {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text);
    };
    const m = JSON.stringify({
      id: "i1",
      title: "t",
      artist: "a",
      track: "k",
      ...meta,
    });
    await put("X/meta.json", m);
    await put("X/X (Karaoke).mp4");
    await put("X/X (Karaoke) (HQ).mp4");
    await put("X/X (без голосу).mp4");
    await put("X/clip.mp4");
    await put("Old/meta.json", m);
    await put("Old/Old (без голосу).mp4");
    await put("Old/clip.mp4");
    await put("NoMeta/NoMeta (Karaoke).mp4");
    await utimes(join(dir, "X/X (Karaoke).mp4"), 100, 100);

    const result = await songs(dir);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ folder: "X", id: "i1", meta });
    expect(Object.keys(result[0]!.files)).toEqual(["music"]);
    expect(result[0]!.files.music).toMatchObject({
      file: join(dir, "X/X (Karaoke).mp4"),
      size: 1,
      mtime: 100000,
    });
  });

  it("finds the videos of a song whose folder has its YouTube id added", async () => {
    const dir = await mkdtemp(join(tmpdir(), "karaoke-"));
    await mkdir(join(dir, "S (abc)"));
    await writeFile(
      join(dir, "S (abc)/meta.json"),
      JSON.stringify({ id: "abc", ...meta }),
    );
    await writeFile(join(dir, "S (abc)/S (Vocals).mp4"), "x");

    const [found] = await songs(dir);
    expect(found).toMatchObject({ folder: "S (abc)", name: "S" });
    expect(found!.files.vocals?.file).toBe(join(dir, "S (abc)/S (Vocals).mp4"));
    const items = karaokeItems([found!], [], {});
    expect(items.map((i) => i.key)).toEqual([
      "contents",
      "S (abc)/song",
      "S (abc)/video",
    ]);
    expect(items[2]).toMatchObject({ caption: "🎤 <b>S (Vocals)</b>" });
  });

  it("skips a song whose meta.json lacks what the video needs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "karaoke-"));
    await mkdir(join(dir, "S"));
    await writeFile(join(dir, "S/meta.json"), JSON.stringify({ id: "abc" }));
    await writeFile(join(dir, "S/S (Vocals).mp4"), "x");
    expect(await songs(dir)).toEqual([]);
  });
});

async function songDirs(youtube: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "karaoke-sync-"));
  const dirs = {
    karaoke: join(root, "karaoke"),
    youtube: join(root, "youtube.json"),
    state: join(root, "library.json"),
  };
  await mkdir(join(dirs.karaoke, "S"), { recursive: true });
  await writeFile(
    join(dirs.karaoke, "S/meta.json"),
    JSON.stringify({ id: "abcdefghijk", ...meta }),
  );
  await writeFile(join(dirs.karaoke, "S/S (Karaoke).mp4"), "x");
  await writeFile(join(dirs.karaoke, "S/S (Vocals).mp4"), "x");
  await writeFile(
    dirs.youtube,
    JSON.stringify({ refreshToken: "secret", videos: youtube }),
  );
  return dirs;
}

describe("showVersion", () => {
  it("saves the picked version, which songs reads back", async () => {
    const dirs = await songDirs({});
    expect(await showVersion("abcdefghijk", "vocals", dirs.karaoke)).toBe(true);
    const [found] = await songs(dirs.karaoke);
    expect(found?.shown).toBe("vocals");
    expect(await showVersion("nonexistent", "vocals", dirs.karaoke)).toBe(
      false,
    );
  });
});

describe("syncKaraoke", () => {
  it("posts each song as one card in the karaoke topic and links it in the contents", async () => {
    const dirs = await songDirs({ "S (Karaoke)": "yt1" });
    await saveState({ chatId: -100, topics: {} }, dirs.state);
    let id = 1;
    const api = {
      createForumTopic: vi.fn(() => Promise.resolve({ message_thread_id: 9 })),
      sendMessage: vi.fn(() => Promise.resolve({ message_id: id++ })),
      sendVideo: vi.fn(() =>
        Promise.resolve({ message_id: id++, video: { file_id: "v" } }),
      ),
      pinChatMessage: vi.fn(() => Promise.resolve(true)),
      editMessageText: vi.fn(() => Promise.resolve(true)),
    };

    const synced = await syncKaraoke(api as unknown as Api, dirs);

    expect(api.createForumTopic).toHaveBeenCalledWith(-100, "Karaoke", {
      icon_custom_emoji_id: "5382003830487523366",
    });
    expect(synced?.changed).toEqual(["contents", "S/song", "S/video"]);
    // A second pass links the posted card in the contents.
    expect(api.editMessageText).toHaveBeenCalledWith(
      -100,
      1,
      expect.stringContaining('/9/2">S</a>'),
      expect.anything(),
    );
  });

  it("moves an old version message into the video slot and deletes the others", async () => {
    const dirs = await songDirs({ "S (Vocals)": "yt2" });
    const posted = (
      key: string,
      messageId: number,
      kind: "text" | "video",
    ) => ({
      key,
      messageId,
      kind,
      version: "old",
    });
    await saveState(
      {
        chatId: -100,
        topics: {
          karaoke: {
            threadId: 9,
            messages: [
              posted("contents", 1, "text"),
              posted("S/song", 2, "text"),
              posted("S/music", 3, "video"),
              posted("S/vocals", 4, "text"),
            ],
            tooBig: {},
          },
        },
      },
      dirs.state,
    );
    const api = {
      deleteMessage: vi.fn(() => Promise.resolve(true)),
      editMessageText: vi.fn(() => Promise.resolve(true)),
      editMessageCaption: vi.fn(() => Promise.resolve(true)),
      editMessageMedia: vi.fn(() =>
        Promise.resolve({ message_id: 3, video: { file_id: "v" } }),
      ),
      pinChatMessage: vi.fn(() => Promise.resolve(true)),
      sendMessage: vi.fn(() => Promise.resolve({ message_id: 99 })),
      sendVideo: vi.fn(() =>
        Promise.resolve({ message_id: 98, video: { file_id: "v" } }),
      ),
    };

    await syncKaraoke(api as unknown as Api, dirs);

    expect(api.deleteMessage).toHaveBeenCalledWith(-100, 4);
    expect(api.deleteMessage).not.toHaveBeenCalledWith(-100, 3);
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendVideo).not.toHaveBeenCalled();
  });
});
