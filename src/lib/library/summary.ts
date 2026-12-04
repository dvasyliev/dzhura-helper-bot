import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Api } from "grammy";
import { statOrUndefined } from "../fs/absent.ts";
import { bold, escape } from "../text/format.ts";
import { aboutMessage } from "../video/summary.ts";
import { contentsItem, coverUrl } from "./contents.ts";
import {
  ABOUT_MD,
  AUDIO_SUMMARY_DIR,
  SUMMARY_DIR,
  videoFolders,
} from "./summary.folders.ts";
import { withGroup } from "./group.ts";
import type { Item } from "./reconcile.ts";
import { slotItems } from "./summary.slots.ts";
import { cardButtons, shownSummary, videoLanguages } from "./summary.shown.ts";
import { LIBRARY_FILE, type LibraryState } from "./state.ts";
import {
  syncTopic,
  TOPIC_ICONS,
  type Synced,
  type SyncOptions,
} from "./topic/topic.ts";

const SUMMARY_TOPIC = "summary";
const TOPIC = { name: "YouTube summary", icon: TOPIC_ICONS.summary };
const AUDIO_TOPIC_KEY = "audio-summary";
const AUDIO_TOPIC = { name: "Audio summary", icon: TOPIC_ICONS.audioSummary };

export {
  ABOUT_MD,
  AUDIO_SUMMARY_DIR,
  findVideo,
  newVideoDir,
  renameVideoDir,
  SUMMARY_DIR,
  videoFolderName,
  type SummaryMeta,
} from "./summary.folders.ts";
export { isMaking, setMaking, writeTimecodes } from "./summary.slots.ts";
export {
  audioMenu,
  audioOf,
  cardButtons,
  partName,
  showSummary,
  shownSummary,
  summaryName,
  videoLanguages,
  type Shown,
} from "./summary.shown.ts";

/** The pinned first message: each video's title, a link to its description once it is posted. */
function contents(
  videos: { id: string; title: string }[],
  link: (key: string) => string | undefined,
  audio: boolean,
): Item {
  const lines = videos.map(({ id, title }) => {
    const url = link(`${id}/about`);
    return url
      ? `• <a href="${escape(url)}">${escape(title)}</a>`
      : `• ${escape(title)}`;
  });
  return contentsItem(
    audio
      ? `🎙 ${bold("Audio summary")} · ${videos.length} recordings\n`
      : `📝 ${bold("Summary")} · ${videos.length} videos\n`,
    lines,
  );
}

/** The files a video folder's slots read: its meta.json, about.md, summaries, voiced parts and their timecodes; shown.json and transcripts are not. */
export const SUMMARY_SHOWN =
  /(?:^|\/)(?:meta\.json|about\.md|summary(?:\.en)?\.md|(?:brief|detailed) - [^/]+\.(?:mp3|json))$/;

/** Where the summaries, the recordings' summaries and the library state live; tests point them at a temp dir. */
type Dirs = { summary: string; audio: string; state: string };

const DIRS: Dirs = {
  summary: SUMMARY_DIR,
  audio: AUDIO_SUMMARY_DIR,
  state: LIBRARY_FILE,
};

/**
 * Each described video, oldest first: its card (description under its cover, with its buttons), then its two slots.
 * The cards of sent recordings (`source`) have no cover and no link.
 */
export async function summaryItems(
  dir: string = SUMMARY_DIR,
  link: (key: string) => string | undefined = () => undefined,
  source?: "audio",
): Promise<Item[]> {
  const videos = [];
  for (const { dir: folder, info } of await videoFolders(dir)) {
    const about = path.join(folder, ABOUT_MD);
    const stats = await statOrUndefined(about);
    if (stats)
      videos.push({
        id: info.id,
        folder,
        about,
        at: stats.mtimeMs,
        title: info.title,
        info,
      });
  }
  videos.sort((a, b) => a.at - b.at);
  const items: Item[] = [contents(videos, link, source === "audio")];
  for (const { id, folder, about, title, info } of videos) {
    const shown = await shownSummary(folder, info);
    const text = await readFile(about, "utf8");
    items.push(
      {
        key: `${id}/about`,
        kind: "text",
        buttons: cardButtons(id, !!shown, videoLanguages(info)),
        ...(source === "audio"
          ? { text: aboutMessage(title, text) }
          : { text: aboutMessage(title, text, id), preview: coverUrl(id) }),
      },
      ...(await slotItems(folder, info, shown)),
    );
  }
  return items;
}

/**
 * Each video had a document and an audio message per level; now it has one slot of each. The brief's messages become
 * the slots and the detailed ones go (their files stay on disk), so every other message keeps its place.
 */
async function migrateSlots(api: Api, state: LibraryState): Promise<void> {
  const topic = state.topics[SUMMARY_TOPIC];
  if (!topic || state.chatId === undefined) return;
  const chatId = state.chatId;
  const kept = [];
  for (const message of topic.messages) {
    const [id, level, part] = message.key.split("/");
    if (level === "audio") {
      message.key = `${id}/audio-brief`;
      kept.push(message);
      continue;
    }
    if (level === "detailed" || part === "title") {
      await api.deleteMessage(chatId, message.messageId).catch((error) => {
        console.error(
          `Deleting summary message ${message.messageId} failed:`,
          error,
        );
      });
      continue;
    }
    if (level === "brief")
      message.key = part ? `${id}/audio-brief` : `${id}/summary`;
    kept.push(message);
  }
  topic.messages = kept;
}

/** Syncs the Summary topic and the Audio summary topic (`probe`: see `syncTopic`); undefined = no group. */
export async function syncSummaries(
  api: Api,
  dirs: Dirs = DIRS,
  options: SyncOptions = {},
): Promise<Synced | undefined> {
  return withGroup(
    api,
    async (state) => {
      await migrateSlots(api, state);
      const sync = async (
        key: string,
        topic: { name: string; icon: string },
        root: string,
        source?: "audio",
      ): Promise<Synced> => {
        const pass = (items: Item[]) =>
          syncTopic(api, state, key, topic, items, dirs.state, options);
        const synced = await pass(await summaryItems(root, undefined, source));
        // The contents links the descriptions, known only once they are posted: a second pass edits it.
        const again = await pass(await summaryItems(root, synced.link, source));
        return {
          ...again,
          changed: [...new Set([...synced.changed, ...again.changed])],
        };
      };
      const videos = await sync(SUMMARY_TOPIC, TOPIC, dirs.summary);
      // No topic for recordings until the first one is described.
      if (!(await summaryItems(dirs.audio, undefined, "audio")).slice(1).length)
        return videos;
      const audio = await sync(
        AUDIO_TOPIC_KEY,
        AUDIO_TOPIC,
        dirs.audio,
        "audio",
      );
      return {
        ...videos,
        changed: [...videos.changed, ...audio.changed],
        link: (key) => videos.link(key) ?? audio.link(key),
      };
    },
    dirs.state,
    { quiet: options.quiet },
  );
}
