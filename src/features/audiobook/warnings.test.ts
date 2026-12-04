import type { Api } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { syncBook } from "../../lib/library/books.ts";
import { fakeApi } from "./deliver-fixtures.ts";
import { voiceBook } from "./deliver.ts";
import {
  voiceChapters,
  type Voice,
  type VoiceEvent,
} from "../../lib/tts/voice.ts";

vi.mock("../../lib/tts/voice.ts", () => ({ voiceChapters: vi.fn() }));
vi.mock("../../lib/library/books.ts", () => ({ syncBook: vi.fn() }));

const book = { title: "Book", author: "Author", chapters: [], folder: "A - B" };
const voice = { id: "v", name: "Voice", provider: "holos" } as Voice;
const todo = [
  { index: 0, name: "001 One", text: "one", title: "One" },
  { index: 1, name: "002 Two", text: "two", title: "Two" },
];

const events = (list: VoiceEvent[]) =>
  vi.mocked(voiceChapters).mockImplementation(async function* () {
    yield* list;
  });

const messagesWith = (api: ReturnType<typeof fakeApi>, word: string) =>
  (api.sendMessage.mock.calls as unknown as [number, string][]).filter(
    ([, text]) => text.includes(word),
  );

describe("voiceBook warnings", () => {
  const synced = { changed: [], link: (key: string) => key };
  it("warns once per chapter about its long silences, naming a later file like Telegram does, at most 10 listed", async () => {
    const api = fakeApi();
    vi.mocked(syncBook).mockResolvedValue(synced);
    events([
      {
        chapter: 0,
        files: ["/a/001 One (1).mp3", "/a/001 One (2).mp3"],
        silences: [
          [0, 754, 4.2],
          [0, 800, 3],
          [0, 840, 12.4],
          [1, 61, 2.6],
        ],
      },
      {
        chapter: 1,
        files: ["/a/002 Two.mp3"],
        silences: Array.from({ length: 13 }, (_, i) => [0, 60 * i, 3]),
      },
    ]);
    await voiceBook(api as unknown as Api, 5, book, voice, todo, "new");
    const warnings = messagesWith(api, "silence");
    expect(warnings).toHaveLength(2);
    expect(warnings[1][1].match(/\(3.0 s\)/g)).toHaveLength(10);
    expect(warnings[1][1]).toMatch(/…and 3 more$/);
    expect(warnings[0].slice(0, 2)).toEqual([
      5,
      "⚠️ <b>Long silence in</b> «One»: 12:34 (4.2 s), 13:20 (3.0 s), 14:00 (12 s); «One (2)»: 1:01 (2.6 s)",
    ]);
  });

  it("rounds a silence's length first, then picks its decimals: 9.96 s is «10 s», 4.24 s is «4.2 s»", async () => {
    const api = fakeApi();
    vi.mocked(syncBook).mockResolvedValue(synced);
    events([
      {
        chapter: 0,
        files: ["/a/001 One.mp3"],
        silences: [
          [0, 60, 9.96],
          [0, 120, 4.24],
        ],
      },
    ]);
    await voiceBook(api as unknown as Api, 5, book, voice, todo, "new");
    expect(messagesWith(api, "silence")[0]![1]).toContain(
      "1:00 (10 s), 2:00 (4.2 s)",
    );
  });

  it("warns about a sampled line the sound differs on, quotes clipped to 120 characters", async () => {
    const api = fakeApi();
    vi.mocked(syncBook).mockResolvedValue(synced);
    events([
      { chapter: 0, files: ["/a/001 One.mp3"] },
      {
        mismatch: 0,
        line: 3,
        expected: "e".repeat(130),
        heard: "a <b>",
        score: 0.2,
      },
    ]);
    await voiceBook(api as unknown as Api, 5, book, voice, todo, "new");
    const warnings = messagesWith(api, "differ");
    expect(warnings).toEqual([
      [
        5,
        `⚠️ <b>The sound may differ from the text in</b> «One», line 3: heard «a &lt;b&gt;», expected «${"e".repeat(120)}…»`,
        { parse_mode: "HTML" },
      ],
    ]);
    expect(vi.mocked(voiceChapters).mock.calls[0]![0].check).toBe(true);
  });
});
