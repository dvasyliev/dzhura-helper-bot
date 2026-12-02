import { readdir } from "node:fs/promises";
import path from "node:path";
import type { Api } from "grammy";
import { z } from "zod";
import { readdirEntriesOrEmpty, statOrUndefined } from "../fs/absent.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { bold, escape } from "../text/format.ts";
import type { Version } from "../video/version.ts";
import { uploads } from "../video/uploads.ts";
import { bunnyLinks } from "../bunny/stream.ts";
import { contentsItem, coverUrl } from "./contents.ts";
import { withGroup } from "./group.ts";
import type { Button, Item } from "./reconcile.ts";
import { LIBRARY_FILE, type LibraryState } from "./state.ts";
import {
  syncTopic,
  TOPIC_ICONS,
  type Synced,
  type SyncOptions,
} from "./topic/topic.ts";

const KARAOKE_TOPIC = "karaoke";
const TOPIC = { name: "Karaoke videos", icon: TOPIC_ICONS.karaoke };

export type Song = {
  folder: string;
  /** The song's name in its file names: the folder's, without the YouTube id added to a second clip's folder. */
  name: string;
  id: string;
  meta: { duration: number; width: number; height: number };
  files: Partial<
    Record<Version, { file: string; size: number; mtime: number }>
  >;
  /** poster.jpg: the landscape cover the karaoke step makes; a song without one shows its YouTube thumbnail. */
  poster?: { file: string; size: number; mtime: number };
};

/** The name each version has in the file name and the YouTube title. */
const VERSION_NAMES: Record<Version, string> = {
  music: "Karaoke",
  vocals: "Vocals",
};

const VERSIONS = Object.keys(VERSION_NAMES) as Version[];

/** Each version's icon on its button and in the contents. */
const VERSION_ICONS: Record<Version, string> = { music: "🎵", vocals: "🎤" };

/** Where the songs, the YouTube and Bunny uploads and the library state live; tests point them at a temp dir. */
type Dirs = { karaoke: string; youtube: string; bunny?: string; state: string };

const DIRS: Dirs = {
  karaoke: "data/karaoke",
  youtube: "data/youtube.json",
  bunny: "data/bunny.json",
  state: LIBRARY_FILE,
};

/** The karaoke video's meta.json, as dzhura_helper_bot.karaoke.karaoke writes it. */
export const KARAOKE_META = z.object({
  id: z.string(),
  duration: z.number(),
  width: z.number(),
  height: z.number(),
});

/** «S (Karaoke).mp4» → name S, version music; HQ copies and other files don't match. */
const VIDEO = new RegExp(
  `^(.*) \\((${Object.values(VERSION_NAMES).join("|")})\\)\\.mp4$`,
);

/** Songs in data/karaoke with a valid meta.json and at least one current version file. */
export async function songs(dir: string = DIRS.karaoke): Promise<Song[]> {
  const entries = await readdirEntriesOrEmpty(dir);
  const result: Song[] = [];
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const folder = entry.name;
    const meta = await readJsonOrUndefined(
      path.join(dir, folder, "meta.json"),
      KARAOKE_META,
    );
    if (!meta) continue;
    const files: Song["files"] = {};
    let name = folder;
    for (const file of await readdir(path.join(dir, folder))) {
      const match = file.match(VIDEO);
      const version = VERSIONS.find((v) => VERSION_NAMES[v] === match?.[2]);
      if (!match || !version) continue;
      const full = path.join(dir, folder, file);
      const stats = await statOrUndefined(full);
      if (!stats) continue;
      name = match[1]!;
      files[version] = { file: full, size: stats.size, mtime: stats.mtimeMs };
    }
    if (Object.keys(files).length === 0) continue;
    const { id, ...video } = meta;
    const posterFile = path.join(dir, folder, "poster.jpg");
    const posterStats = await statOrUndefined(posterFile);
    const poster = posterStats && {
      file: posterFile,
      size: posterStats.size,
      mtime: posterStats.mtimeMs,
    };
    result.push({
      folder,
      name,
      id,
      meta: video,
      files,
      ...(poster && { poster }),
    });
  }
  return result.sort((a, b) => (a.folder < b.folder ? -1 : 1));
}

/** `<id>:<version>` of each version a job is making now, with its progress («3/7»); in memory, so a restart clears them. */
const making = new Map<string, string>();

/** Shows `progress` on the button of a version of the song with YouTube id `id` while it is made; undefined: made no longer. */
export function setMaking(
  id: string,
  version: Version,
  progress: string | undefined,
): void {
  if (progress === undefined) making.delete(`${id}:${version}`);
  else making.set(`${id}:${version}`, progress);
}

/** Whether a version of the song with YouTube id `id` is being made. */
export function isMaking(id: string, version: Version): boolean {
  return making.has(`${id}:${version}`);
}

/** The button that makes a missing version of the song with YouTube id `id`. */
export function makeButton(
  id: string,
  version: Version,
): { text: string; data: string } {
  return {
    text: `${VERSION_ICONS[version]} Make ${VERSION_NAMES[version]}`,
    data: `karaoke:make:${id}:${version}`,
  };
}

const newest = (song: Song): number =>
  Math.max(...Object.values(song.files).map((f) => f.mtime));

/** «S (Karaoke)»: a version's file name and YouTube title. */
export const versionTitle = (song: Song, version: Version): string =>
  `${song.name} (${VERSION_NAMES[version]})`;

/** A version's button on the card: being made, open on Bunny Stream or YouTube, or make it (a video not uploaded is not posted). */
function versionButton(
  song: Song,
  version: Version,
  youtube: Record<string, string>,
  bunny: Record<string, string>,
): Button {
  const label = `${VERSION_ICONS[version]} ${VERSION_NAMES[version]}`;
  const title = versionTitle(song, version);
  const uploaded = youtube[title];
  const progress = making.get(`${song.id}:${version}`);
  if (progress !== undefined)
    return {
      text: `⏳ ${VERSION_NAMES[version]} ${progress}`,
      data: "karaoke:busy",
    };
  const onBunny = bunny[title];
  if (onBunny) return { text: label, url: onBunny };
  if (uploaded) return { text: label, url: `https://youtu.be/${uploaded}` };
  return makeButton(song.id, version);
}

/** The pinned first message: each song's name, a link to its card once posted. */
function contents(
  ordered: Song[],
  link: (key: string) => string | undefined,
): Item {
  const lines = ordered.map((song) => {
    const url = link(`${song.folder}/song`);
    const name = escape(song.name);
    return url ? `• <a href="${escape(url)}">${name}</a>` : `• ${name}`;
  });
  return contentsItem(
    `🎤 ${bold("Karaoke")} · ${ordered.length} songs\n`,
    lines,
  );
}

/**
 * The contents, then per song its card (`<folder>/song`: name and original clip under its cover, a button per
 * version); no video is posted. Posted songs keep their place, new ones go at the end, oldest first.
 */
export function karaokeItems(
  all: Song[],
  posted: string[],
  youtube: Record<string, string>,
  link: (key: string) => string | undefined = () => undefined,
  /** The Bunny Stream play page of each upload by title; it wins over YouTube. */
  bunny: Record<string, string> = {},
): Item[] {
  const place = (song: Song): number => {
    const index = posted.findIndex((key) => key.startsWith(`${song.folder}/`));
    return index === -1 ? Infinity : index;
  };
  const ordered = [...all].sort((a, b) => {
    const [pa, pb] = [place(a), place(b)];
    return pa === pb ? newest(a) - newest(b) : pa < pb ? -1 : 1;
  });
  const cards = ordered.map((song): Item => {
    const key = `${song.folder}/song`;
    const text = `🎤 ${bold(escape(song.name))}\nhttps://youtu.be/${song.id}`;
    const buttons = VERSIONS.map((v) => versionButton(song, v, youtube, bunny));
    return song.poster
      ? { key, kind: "photo", ...song.poster, caption: text, buttons }
      : { key, kind: "text", text, preview: coverUrl(song.id), buttons };
  });
  return [contents(ordered, link), ...cards];
}

/** Each song had a message per version, then a video slot; now only its card: those messages go. */
async function dropVideos(api: Api, state: LibraryState): Promise<void> {
  const topic = state.topics[KARAOKE_TOPIC];
  if (!topic || state.chatId === undefined) return;
  const chatId = state.chatId;
  const kept = [];
  for (const message of topic.messages) {
    const part = message.key.slice(message.key.lastIndexOf("/") + 1);
    if (!["music", "vocals", "video"].includes(part)) {
      kept.push(message);
      continue;
    }
    await api.deleteMessage(chatId, message.messageId).catch((error) => {
      console.error(
        `Deleting karaoke message ${message.messageId} failed:`,
        error,
      );
    });
  }
  topic.messages = kept;
}

/** Syncs the karaoke topic (`probe`: see `syncTopic`); undefined = no group. */
export async function syncKaraoke(
  api: Api,
  dirs: Dirs = DIRS,
  options: SyncOptions = {},
): Promise<Synced | undefined> {
  return withGroup(
    api,
    async (state) => {
      const all = await songs(dirs.karaoke);
      const youtube = uploads(dirs.youtube);
      const bunny = dirs.bunny ? bunnyLinks(dirs.bunny) : {};
      await dropVideos(api, state);
      const sync = (link?: (key: string) => string | undefined) =>
        syncTopic(
          api,
          state,
          KARAOKE_TOPIC,
          TOPIC,
          karaokeItems(
            all,
            state.topics[KARAOKE_TOPIC]?.messages.map((m) => m.key) ?? [],
            youtube,
            link,
            bunny,
          ),
          dirs.state,
          options,
        );
      const synced = await sync();
      // The contents links the cards, known only once they are posted: a second pass edits it.
      const again = await sync(synced.link);
      return {
        ...again,
        changed: [...new Set([...synced.changed, ...again.changed])],
      };
    },
    dirs.state,
  );
}
