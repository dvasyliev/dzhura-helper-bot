import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  constants,
  mkdir,
  realpath,
  stat,
  utimes,
} from "node:fs/promises";
import { basename, extname, isAbsolute, join, sep } from "node:path";
import { Readable } from "node:stream";
import { protocol, shell } from "electron";

const SCHEME = "dzhura-file";
/** `standard` URLs need a host; the file's absolute path is the one encoded path segment after it. */
const HOST = "file";
const INBOX = ["data", "mirror", "inbox"];

/** What the window plays or shows from data/: audio, video, images and documents the features make. */
const MIME: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json",
};
const OCTET_STREAM = "application/octet-stream";

/** Call before the app is ready: `stream` lets `<audio>` and `<video>` seek. */
export function registerFileScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        stream: true,
        supportFetchAPI: true,
      },
    },
  ]);
}

/** The window's address for a local file. An empty path (a file only the phone has) gives an address `handleFiles` refuses. */
export function fileUrl(path: string): string {
  return `${SCHEME}://${HOST}/${encodeURIComponent(path)}`;
}

/**
 * The real path of `requested` (absolute, as the bot records it) when it is a file inside `dataDir`, else `undefined`.
 * `realpath` resolves `..` and symlinks first, so neither can lead out of the folder.
 */
export async function resolveInside(
  dataDir: string,
  requested: string,
): Promise<string | undefined> {
  if (!isAbsolute(requested)) return undefined; // also an empty path: it would otherwise mean data/ itself
  try {
    const [real, base] = await Promise.all([
      realpath(requested),
      realpath(dataDir),
    ]);
    return real.startsWith(base + sep) ? real : undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // A missing file is expected, so it is refused quietly. Any other failure (EACCES, EIO, ELOOP...) is refused too,
    // but logged: a broken data/ must not look like a missing file.
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      console.warn(`resolveInside refused ${requested}: ${code ?? error}`);
    }
    return undefined;
  }
}

/** The bytes `Range` asks for, as inclusive offsets; `undefined` when the header is not a single byte range. */
function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | "unsatisfiable" | undefined {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header) : null;
  if (!match || (match[1] === "" && match[2] === "")) return undefined;
  const first = match[1] ?? "";
  const last = match[2] ?? "";
  const start = first === "" ? size - Number(last) : Number(first);
  const end =
    first === "" || last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return start >= size || start > end || start < 0 || end < 0
    ? "unsatisfiable"
    : { start, end };
}

async function serve(dataDir: string, request: Request): Promise<Response> {
  let requested: string;
  try {
    requested = decodeURIComponent(new URL(request.url).pathname.slice(1));
  } catch {
    return new Response("Not found", { status: 404 }); // a badly encoded address
  }
  const real = await resolveInside(dataDir, requested);
  if (!real) return new Response("Not found", { status: 404 });

  // Ranges are answered here: `net.fetch` of a file URL gives status 200 and no Content-Range, so media could not seek.
  const { size } = await stat(real);
  const headers: Record<string, string> = {
    "Content-Type": MIME[extname(real).toLowerCase()] ?? OCTET_STREAM,
    "Accept-Ranges": "bytes",
  };
  const range = parseRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers["Content-Length"] = String(size === 0 ? 0 : end - start + 1);
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  const body =
    size === 0
      ? null
      : (Readable.toWeb(
          createReadStream(real, { start, end }),
        ) as ReadableStream);
  return new Response(body, { status: range ? 206 : 200, headers });
}

/** Serves the files of `dataDir`, and nothing else, at `dzhura-file:` addresses. Call after the app is ready. */
export function handleFiles(dataDir: string): void {
  protocol.handle(SCHEME, (request) => serve(dataDir, request));
}

/**
 * Copies a file the owner dropped into the bot's inbox under a unique name and returns the copy's path.
 * The copy gets a fresh mtime: the bot deletes inbox files older than a day by mtime, and a copy can keep the source's.
 */
export async function copyToInbox(
  projectDir: string,
  source: string,
): Promise<string> {
  const dir = join(projectDir, ...INBOX);
  await mkdir(dir, { recursive: true });
  const copy = join(dir, `${randomUUID()}-${basename(source)}`);
  await copyFile(source, copy, constants.COPYFILE_EXCL);
  const now = new Date();
  await utimes(copy, now, now);
  return copy;
}

/** Opens a file of `dataDir` with its default app, or shows it in Finder when `reveal`. Anything else is refused. */
export async function openFile(
  dataDir: string,
  path: string,
  reveal: boolean,
): Promise<void> {
  const real = await resolveInside(dataDir, path);
  if (!real) {
    console.warn(`openFile refused a path outside ${dataDir}: ${path}`);
    return;
  }
  if (reveal) {
    shell.showItemInFolder(real);
    return;
  }
  const failure = await shell.openPath(real); // an empty string means it opened
  if (failure) console.warn(`openFile could not open ${real}: ${failure}`);
}
