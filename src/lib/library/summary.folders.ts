import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { readdirEntriesOrEmpty, statOrUndefined } from "../fs/absent.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { MAX_NAME_CHARS, safeFilename } from "../shelf/names.ts";
import { VIDEO_INFO, type VideoInfo } from "../video/info.ts";

/**
 * One folder per video, «Channel - Title» like the karaoke songs: meta.json (its VideoInfo and YouTube id),
 * transcript.txt, about.md, and summary.md (summary.en.md) once asked for.
 */
export const SUMMARY_DIR = "data/summary";
/** The same for each sent recording, named after the title Claude gives it; the recording itself is «source.<ext>». */
export const AUDIO_SUMMARY_DIR = "data/audio-summary";
const META_JSON = "meta.json";
export const ABOUT_MD = "about.md";

/** A video folder's meta.json: the folder is found by the id in it; a sent recording has `source: "audio"` and its Telegram file id. */
const SUMMARY_META = VIDEO_INFO.extend({
  id: z.string(),
  source: z.literal("audio").optional(),
});
export type SummaryMeta = z.infer<typeof SUMMARY_META>;

/** «Channel - Title», or the title alone; safe as a folder name. */
export function videoFolderName(info: VideoInfo): string {
  const name = info.channel ? `${info.channel} - ${info.title}` : info.title;
  // A leading «.» would hide the folder.
  return safeFilename(name)
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, MAX_NAME_CHARS)
    .trim();
}

/** Each video folder in `root` with its meta.json; folders without a valid one are left out. */
export async function videoFolders(
  root: string,
): Promise<{ dir: string; info: SummaryMeta }[]> {
  const entries = await readdirEntriesOrEmpty(root);
  const folders = [];
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const dir = path.join(root, entry.name);
    const info = await readJsonOrUndefined(
      path.join(dir, META_JSON),
      SUMMARY_META,
    );
    if (info) folders.push({ dir, info });
  }
  return folders;
}

/** The folder of video or recording `id` in `roots` (both by default) and its metadata, if it was read before. */
export async function findVideo(
  id: string,
  ...roots: string[]
): Promise<{ dir: string; info: SummaryMeta } | undefined> {
  for (const root of roots.length ? roots : [SUMMARY_DIR, AUDIO_SUMMARY_DIR]) {
    const found = (await videoFolders(root)).find((f) => f.info.id === id);
    if (found) return found;
  }
  return undefined;
}

/** A free folder for `info` in `root`: «Channel - Title», with the id after it when another has that name. */
async function freeDir(
  root: string,
  id: string,
  info: VideoInfo,
): Promise<string> {
  const dir = path.join(root, videoFolderName(info));
  return (await statOrUndefined(dir)) ? `${dir} (${id})` : dir;
}

async function writeMeta(dir: string, meta: SummaryMeta): Promise<void> {
  await writeFile(path.join(dir, META_JSON), JSON.stringify(meta, null, 1));
}

/** Makes video `id`'s folder with its meta.json; another video of the same name gets its id after it. */
export async function newVideoDir(
  id: string,
  info: VideoInfo & { source?: "audio" },
  root: string = SUMMARY_DIR,
): Promise<string> {
  const dir = await freeDir(root, id, info);
  await mkdir(dir, { recursive: true });
  await writeMeta(dir, { id, ...info });
  return dir;
}

/** Saves `info` into the folder's meta.json and renames the folder after its title; returns where it is now. */
export async function renameVideoDir(
  dir: string,
  info: SummaryMeta,
): Promise<string> {
  await writeMeta(dir, info);
  if (path.basename(dir) === videoFolderName(info)) return dir;
  const to = await freeDir(path.dirname(dir), info.id, info);
  await rename(dir, to);
  return to;
}
