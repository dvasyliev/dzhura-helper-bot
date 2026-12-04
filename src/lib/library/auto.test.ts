import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLibrarySync } from "./auto.ts";

const mocks = vi.hoisted(() => ({
  syncKaraoke: vi.fn(),
  syncSummaries: vi.fn(),
  syncBooks: vi.fn(),
  syncBook: vi.fn(),
}));

// Each mock runs through the real `serial`, as the real sync functions do through `withGroup`.
vi.mock("./karaoke.ts", async () => {
  const { serial } = await import("./state.ts");
  return {
    syncKaraoke: (...args: unknown[]) =>
      serial(async () => mocks.syncKaraoke(...args)),
  };
});
vi.mock("./summary.ts", async (original) => {
  const { serial } = await import("./state.ts");
  return {
    ...(await original<typeof import("./summary.ts")>()),
    syncSummaries: (...args: unknown[]) =>
      serial(async () => mocks.syncSummaries(...args)),
  };
});
vi.mock("./books.ts", async (original) => {
  const { serial } = await import("./state.ts");
  return {
    ...(await original<typeof import("./books.ts")>()),
    syncBooks: (...args: unknown[]) =>
      serial(async () => mocks.syncBooks(...args)),
    syncBook: (...args: unknown[]) =>
      serial(async () => mocks.syncBook(...args)),
  };
});

const api = {} as Api;
const DELAY = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let root: string;

async function writeSummary(): Promise<void> {
  const audio = options!.dirs!.audio!;
  await mkdir(join(audio, "A - B"), { recursive: true });
  await writeFile(join(audio, "A - B/summary.md"), "x");
}

let options: Parameters<typeof startLibrarySync>[2];
let stop: (() => void) | undefined;

beforeEach(async () => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  root = await mkdtemp(join(tmpdir(), "auto-"));
  const dirs = {
    books: join(root, "books"),
    summary: join(root, "summary"),
    audio: join(root, "audio-summary"),
    karaoke: join(root, "karaoke"),
  };
  await Promise.all(Object.values(dirs).map((d) => mkdir(d)));
  options = { dirs, delayMs: DELAY };
});

afterEach(() => {
  stop?.();
  stop = undefined;
});

describe("startLibrarySync", () => {
  it("syncs karaoke, summaries and books once at start", async () => {
    stop = startLibrarySync(api, undefined, options);
    await wait(10);
    expect(mocks.syncKaraoke).toHaveBeenCalledTimes(1);
    expect(mocks.syncSummaries).toHaveBeenCalledTimes(1);
    expect(mocks.syncBooks).toHaveBeenCalledTimes(1);
  });

  it("goes on with the next sync when one fails, and logs it", async () => {
    mocks.syncKaraoke.mockRejectedValue(new Error("boom"));
    const log = vi.fn();
    stop = startLibrarySync(api, log, options);
    await wait(10);
    expect(mocks.syncSummaries).toHaveBeenCalledTimes(1);
    expect(mocks.syncBooks).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("syncs only the changed book, once for a burst", async () => {
    stop = startLibrarySync(api, undefined, options);
    await wait(10);
    await mkdir(join(options!.dirs!.books!, "Orig/audio/V"), {
      recursive: true,
    });
    const book = join(options!.dirs!.books!, "Orig");
    await writeFile(join(book, "book.epub"), "1");
    await writeFile(join(book, "audio/V/001 A.mp3"), "1");
    await writeFile(join(book, "book.epub"), "2");
    await wait(DELAY * 4);
    expect(mocks.syncBook).toHaveBeenCalledTimes(1);
    expect(mocks.syncBook.mock.calls[0]![1]).toBe("Orig");
  });

  it("ignores a thumbnail written by the bot itself", async () => {
    stop = startLibrarySync(api, undefined, options);
    await wait(10);
    const book = join(options!.dirs!.books!, "Orig");
    await mkdir(book);
    await writeFile(join(book, "thumb.jpg"), "1");
    await writeFile(join(book, "info.json"), "{}");
    await wait(DELAY * 4);
    expect(mocks.syncBook).not.toHaveBeenCalled();
  });

  it("syncs summaries when a summary file changes", async () => {
    stop = startLibrarySync(api, undefined, options);
    await wait(10);
    await writeSummary();
    await wait(DELAY * 4);
    expect(mocks.syncSummaries).toHaveBeenCalledTimes(2);
  });

  it("runs a watcher's sync only after the start sync finished", async () => {
    let release!: () => void;
    mocks.syncKaraoke.mockImplementation(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    stop = startLibrarySync(api, undefined, options);
    await wait(10);
    await writeSummary();
    await wait(DELAY * 4);
    expect(mocks.syncSummaries).not.toHaveBeenCalled();
    release();
    await wait(30);
    expect(mocks.syncSummaries).toHaveBeenCalledTimes(2);
  });
});
