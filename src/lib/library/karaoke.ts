import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Api } from "grammy";
import { z } from "zod";
import { readdirEntriesOrEmpty, statOrUndefined } from "../fs/absent.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import { bold, escape } from "../text/format.ts";
import type { Version } from "../video/version.ts";
import { uploads } from "../video/uploads.ts";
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
const TOPIC = { name: "Karaoke", icon: TOPIC_ICONS.karaoke };

export type Song = {
  folder: string;
  /** The song's name in its file names: the folder's, without the YouTube id added to a second clip's folder. */
  name: string;
  id: string;
  meta: { duration: number; width: number; height: number };
  files: Partial<
    Record<Version, { file: string; size: number; mtime: number }>
  >;
  /** The version the video slot shows, as its button last picked it. */
  shown?: Version;
};

/** The name each version has in the file name and the YouTube title. */
const VERSION_NAMES: Record<Version, string> = {
  music: "Karaoke",
  vocals: "Vocals",
};

const VERSIONS = Object.keys(VERSION_NAMES) as Version[];

/** Each version's icon on its button and in the contents. */
const VERSION_ICONS: Record<Version, string> = { music: "🎵", vocals: "🎤" };

/** shown.json in a song folder: the version the video slot shows. */
const SHOWN_JSON = "shown.json";
const SHOWN = z.object({ version: z.enum(["music", "vocals"]) });

/** Where the songs, the YouTube uploads and the library state live; tests point them at a temp dir. */
type Dirs = { karaoke: string; youtube: string; state: string };

const DIRS: Dirs = {
  karaoke: "data/karaoke",
  youtube: "data/youtube.json",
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
    const shown = await readJsonOrUndefined(
      path.join(dir, folder, SHOWN_JSON),
      SHOWN,
    );
    result.push({
      folder,
      name,
      id,
      meta: video,
      files,
      ...(shown ? { shown: shown.version } : {}),
    });
  }
  return result.sort((a, b) => (a.folder < b.folder ? -1 : 1));
}

/** Makes the video slot of the song with YouTube id `id` show `version`; false if no such song. */
export async function showVersion(
  id: string,
  version: Version,
  dir: string = DIRS.karaoke,
): Promise<boolean> {
  const song = (await songs(dir)).find((s) => s.id === id);
  if (!song) return false;
  await writeFile(
    path.join(dir, song.folder, SHOWN_JSON),
    JSON.stringify({ version }),
  );
  return true;
}

/** `<id>:<version>` of the versions a job is making now; in memory, so a restart clears them. */
const making = new Set<string>();

/** Marks a version of the song with YouTube id `id` as being made, or no longer. */
export function setMaking(id: string, version: Version, on: boolean): void {
  if (on) making.add(`${id}:${version}`);
  else making.delete(`${id}:${version}`);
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
const versionTitle = (song: Song, version: Version): string =>
  `${song.name} (${VERSION_NAMES[version]})`;

/** The versions made but not on YouTube; the video slot shows one of them. */
const local = (song: Song, youtube: Record<string, string>): Version[] =>
  VERSIONS.filter((v) => song.files[v] && !youtube[versionTitle(song, v)]);

/** The version the song's video slot shows: the one picked last, else the first made; none without a slot. */
function slotVersion(
  song: Song,
  youtube: Record<string, string>,
): Version | undefined {
  const versions = local(song, youtube);
  return song.shown && versions.includes(song.shown) ? song.shown : versions[0];
}

/** A version's button on the card: being made, open on YouTube, show in the slot, or make it. */
function versionButton(
  song: Song,
  version: Version,
  youtube: Record<string, string>,
): Button {
  const label = `${VERSION_ICONS[version]} ${VERSION_NAMES[version]}`;
  const uploaded = youtube[versionTitle(song, version)];
  if (making.has(`${song.id}:${version}`))
    return { text: `⏳ ${VERSION_NAMES[version]}…`, data: "karaoke:busy" };
  if (uploaded) return { text: label, url: `https://youtu.be/${uploaded}` };
  if (song.files[version])
    return { text: label, data: `karaoke:show:${song.id}:${version}` };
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
 * version) and, when a version is made but not on YouTube, the video slot (`<folder>/video`): posted songs keep
 * their place, new ones go at the end, oldest first.
 */
export function karaokeItems(
  all: Song[],
  posted: string[],
  youtube: Record<string, string>,
  link: (key: string) => string | undefined = () => undefined,
): Item[] {
  const place = (song: Song): number => {
    const index = posted.findIndex((key) => key.startsWith(`${song.folder}/`));
    return index === -1 ? Infinity : index;
  };
  const ordered = [...all].sort((a, b) => {
    const [pa, pb] = [place(a), place(b)];
    return pa === pb ? newest(a) - newest(b) : pa < pb ? -1 : 1;
  });
  const songItems = ordered.flatMap((song): Item[] => {
    const card: Item = {
      key: `${song.folder}/song`,
      kind: "text",
      text: `🎤 ${bold(escape(song.name))}\nhttps://youtu.be/${song.id}`,
      preview: coverUrl(song.id),
      buttons: VERSIONS.map((v) => versionButton(song, v, youtube)),
    };
    const shown = slotVersion(song, youtube);
    const made = shown && song.files[shown];
    if (!shown || !made) return [card];
    return [
      card,
      {
        key: `${song.folder}/video`,
        kind: "video",
        ...made,
        caption: `🎤 ${bold(escape(versionTitle(song, shown)))}`,
        video: song.meta,
      },
    ];
  });
  return [contents(ordered, link), ...songItems];
}

/**
 * Each song had a message per version; now it has its card and at most one video slot. The old message of the
 * slot's version, if it is a video, becomes the slot, and the others go, so every other message keeps its place.
 */
async function migrateVersions(
  api: Api,
  state: LibraryState,
  all: Song[],
  youtube: Record<string, string>,
): Promise<void> {
  const topic = state.topics[KARAOKE_TOPIC];
  if (!topic || state.chatId === undefined) return;
  const chatId = state.chatId;
  const kept = [];
  for (const message of topic.messages) {
    const slash = message.key.lastIndexOf("/");
    const [folder, part] = [
      message.key.slice(0, slash),
      message.key.slice(slash + 1),
    ];
    if (!VERSIONS.includes(part as Version)) {
      kept.push(message);
      continue;
    }
    const song = all.find((s) => s.folder === folder);
    if (
      song &&
      message.kind === "video" &&
      slotVersion(song, youtube) === part &&
      !topic.messages.some((m) => m.key === `${folder}/video`)
    ) {
      message.key = `${folder}/video`;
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
      await migrateVersions(api, state, all, youtube);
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
