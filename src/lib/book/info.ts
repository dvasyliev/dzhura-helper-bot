import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { aiMeter, reportAi } from "../claude/ai-usage.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { tryLoadBook } from "../shelf/shelf.ts";
import { BOOKS_DIR, originalFolder } from "../shelf/names.ts";
import { runClaude } from "../claude/claude.ts";
import { StoppedError } from "../jobs/stop.ts";
import { epubCover } from "./cover.ts";
import type { Book } from "./epub.ts";
import {
  downloadCover,
  findBook,
  type OpenLibraryBook,
} from "./openlibrary.ts";
import { pdfCover } from "./pdf-cover.ts";

/** What the card shows besides the title: the cover file, the year, the pages and a short description. */
export type BookInfo = {
  /** Path of the cover image. */
  cover?: string;
  year?: number;
  pages?: number;
  description?: string;
};

type Run = typeof runClaude;
type Options = { root?: string; run?: Run };

const INFO_FILE = "info.json";
const DESCRIPTION_PROMPT = fileURLToPath(
  new URL("description-prompt.md", import.meta.url),
);
/** Characters of a page, to estimate the pages of a book Open Library does not know. */
const PAGE_CHARS = 1800;
/** How much of the book's beginning Claude reads for the description. */
const SAMPLE_CHARS = 6000;
/** The card waits this long for the info; a slower one finishes in the background for next time. */
const WAIT_MS = 30_000;

const SAVED = z.object({
  cover: z.string().optional(),
  year: z.number().optional(),
  pages: z.number().optional(),
  description: z.string().optional(),
});
type Saved = z.infer<typeof SAVED>;

async function readSaved(dir: string): Promise<Saved | undefined> {
  // A damaged file is logged and computed again.
  return readJsonOrUndefined(path.join(dir, INFO_FILE), SAVED);
}

function withCover(saved: Saved, dir: string): BookInfo {
  const { cover, ...rest } = saved;
  return { ...rest, ...(cover ? { cover: path.join(dir, cover) } : {}) };
}

/**
 * The info saved for the book of `folder`, or undefined when none was computed yet. A translation shows its
 * original's cover, year and pages with its own description.
 */
export async function readInfo(
  folder: string,
  root = BOOKS_DIR,
): Promise<BookInfo | undefined> {
  const dir = path.join(root, folder);
  const own = await readSaved(dir);
  const original = originalFolder(folder);
  if (original === folder) return own && withCover(own, dir);
  const base = await readSaved(path.join(root, original));
  if (!own && !base) return undefined;
  return {
    ...(base ? withCover(base, path.join(root, original)) : {}),
    description: own?.description,
  };
}

/** Runs `part`; a failure is logged and leaves that part out. A stop is thrown on, so nothing half-made is saved. */
async function attempt<T>(
  name: string,
  part: () => Promise<T | undefined>,
): Promise<T | undefined> {
  try {
    return await part();
  } catch (error) {
    if (error instanceof StoppedError) throw error;
    console.error(
      `Book info: ${name} failed:`,
      error instanceof Error ? error.message : error,
    );
    return undefined;
  }
}

async function describe(book: Book, run: Run): Promise<string | undefined> {
  const text = book.chapters
    .map((c) => c.text)
    .join("\n\n")
    .slice(0, SAMPLE_CHARS);
  const input = `Title: ${book.title}\nAuthor: ${book.author ?? "unknown"}\n\n${text}`;
  const meter = aiMeter();
  const reply = await run(DESCRIPTION_PROMPT, input, meter.add);
  await reportAi(meter.record(`📚 Book description · ${book.title}`));
  return reply.trim() || undefined;
}

/** Writes the cover next to info.json; returns its file name. */
async function saveCover(
  dir: string,
  data: Buffer,
  ext: string,
): Promise<string> {
  const name = `cover.${ext}`;
  await writeFile(path.join(dir, name), data);
  return name;
}

/** The cover's file name in `dir`: the EPUB's own picture, else the PDF's first upright one, else Open Library's. */
async function findCover(
  dir: string,
  found: OpenLibraryBook | undefined,
): Promise<string | undefined> {
  const files = await readdir(dir);
  const epub = files.find((f) => /\.epub$/i.test(f));
  const own = epub && (await epubCover(await readFile(path.join(dir, epub))));
  if (own) return saveCover(dir, own.data, own.ext);
  const pdf = files.find((f) => /\.pdf$/i.test(f));
  if (pdf && (await pdfCover(path.join(dir, pdf), path.join(dir, "cover.jpg"))))
    return "cover.jpg";
  return found?.coverId === undefined
    ? undefined
    : saveCover(dir, await downloadCover(found.coverId), "jpg");
}

/** An original's info: its cover (see findCover), year, pages and Claude's description. */
async function originalInfo(
  folder: string,
  book: Book,
  { root = BOOKS_DIR, run = runClaude }: Options,
): Promise<Saved> {
  const dir = path.join(root, folder);
  const found = await attempt("Open Library", () =>
    findBook(book.title, book.author),
  );
  const [coverName, description] = await Promise.all([
    attempt("cover", () => findCover(dir, found)),
    attempt("description", () => describe(book, run)),
  ]);
  const chars = book.chapters.reduce((sum, c) => sum + c.text.length, 0);
  const saved: Saved = {
    cover: coverName,
    year: found?.year,
    pages: found?.pages ?? Math.max(1, Math.round(chars / PAGE_CHARS)),
    description,
  };
  await writeFile(path.join(dir, INFO_FILE), JSON.stringify(saved, null, 2));
  return saved;
}

/**
 * Looks again for the cover of an original saved without one (Open Library may have been down then); the rest of
 * its info stays, with Open Library's year and pages filled in when it answers now.
 */
async function addCover(dir: string, book: Book, saved: Saved): Promise<void> {
  const found = await attempt("Open Library", () =>
    findBook(book.title, book.author),
  );
  const cover = await attempt("cover", () => findCover(dir, found));
  if (!cover) return;
  const updated: Saved = {
    ...saved,
    cover,
    year: saved.year ?? found?.year,
    pages: found?.pages ?? saved.pages,
  };
  await writeFile(path.join(dir, INFO_FILE), JSON.stringify(updated, null, 2));
}

async function compute(
  folder: string,
  book: Book,
  options: Options,
): Promise<void> {
  const root = options.root ?? BOOKS_DIR;
  const original = originalFolder(folder);
  const base = await readSaved(path.join(root, original));
  if (!base?.cover) {
    const source =
      original === folder ? book : await tryLoadBook(original, root);
    if (source && base) await addCover(path.join(root, original), source, base);
    else if (source) await originalInfo(original, source, options);
  }
  if (original === folder || (await readSaved(path.join(root, folder)))) return;
  const description = await attempt("description", () =>
    describe(book, options.run ?? runClaude),
  );
  await writeFile(
    path.join(root, folder, INFO_FILE),
    JSON.stringify({ description }, null, 2),
  );
}

/** Computations under way, so a second request for the same book waits for the first instead of calling Claude again. */
const running = new Map<string, Promise<void>>();

/**
 * The info of `book` in `folder`: read from info.json, or computed once and saved there (Open Library and Claude
 * can take a while, so after `waitMs` this returns what is saved so far and the computation goes on in the
 * background). Parts that failed are left out; this never throws.
 */
export async function bookInfo(
  folder: string,
  book: Book,
  options: Options & { waitMs?: number } = {},
): Promise<BookInfo> {
  const root = options.root ?? BOOKS_DIR;
  const key = path.join(root, folder);
  if (await saved(folder, root)) return (await readInfo(folder, root)) ?? {};
  const job =
    running.get(key) ??
    compute(folder, book, options)
      .catch((error: unknown) => console.error("Book info failed:", error))
      .finally(() => running.delete(key));
  running.set(key, job);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, options.waitMs ?? WAIT_MS);
  });
  await Promise.race([job, late]);
  clearTimeout(timer);
  return (await readInfo(folder, root)) ?? {};
}

/**
 * Whether the info of `folder` was computed before: its own info.json (for a translation, and its original's), with
 * a cover; one without is looked for again.
 */
async function saved(folder: string, root: string): Promise<boolean> {
  const original = originalFolder(folder);
  return Boolean(
    (await readSaved(path.join(root, folder))) &&
    (await readSaved(path.join(root, original)))?.cover,
  );
}
