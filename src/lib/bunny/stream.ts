import { createReadStream, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { z } from "zod";
import { readJsonSync } from "../fs/json.ts";
import { bunnyFetch } from "./http.ts";

/** Uploads karaoke videos to a Bunny Stream library, into one collection, over its REST API. */

export type BunnyOptions = {
  libraryId: string;
  apiKey: string;
  /** JSON: the library, its collection and the guid of every upload by its title. */
  storeFile: string;
};

const API = "https://video.bunnycdn.com";
const PLAYER = "https://player.mediadelivery.net/play";
const COLLECTION = "Karaoke";
/** Longest wait for the video upload. */
const UPLOAD_MS = 60 * 60_000;

const STORE = z.object({
  libraryId: z.string().optional(),
  collectionId: z.string().optional(),
  videos: z.record(z.string(), z.string()).default({}),
});
type Store = z.infer<typeof STORE>;
const CREATED = z.object({ guid: z.string() });

function readStore(storeFile: string): Store {
  return readJsonSync(storeFile, STORE, { videos: {} }, "a Bunny store");
}

const playUrl = (libraryId: string, guid: string) =>
  `${PLAYER}/${libraryId}/${guid}`;

/** The play page of every upload by its title; empty when the store is missing. */
export function bunnyLinks(storeFile: string): Record<string, string> {
  const store = readStore(storeFile);
  const libraryId = store.libraryId;
  if (!libraryId) return {};
  return Object.fromEntries(
    Object.entries(store.videos).map(([title, guid]) => [
      title,
      playUrl(libraryId, guid),
    ]),
  );
}

export function bunnyStream(options: BunnyOptions) {
  const library = `${API}/library/${options.libraryId}`;
  const load = () => readStore(options.storeFile);
  /** Re-reads the store before writing, so uploads side by side keep each other's changes; no await in between. */
  const update = (change: (store: Store) => void) => {
    const store = load();
    change(store);
    store.libraryId = options.libraryId;
    writeFileSync(options.storeFile, JSON.stringify(store, null, 1));
  };

  const call = (url: string, init: RequestInit, timeoutMs?: number) =>
    bunnyFetch(url, { ...init, key: options.apiKey }, timeoutMs);

  const post = async (url: string, body: object): Promise<string> => {
    const res = await call(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return CREATED.parse(await res.json()).guid;
  };

  /** An old copy that cannot be deleted stays in the library; the failure is logged by `call`. */
  const deleteVideo = (guid: string) =>
    call(`${library}/videos/${guid}`, { method: "DELETE" }).then(
      () => {},
      () => {}, // already logged by `call`; a leftover video only takes space
    );

  async function collection(): Promise<string> {
    const known = load().collectionId;
    if (known) return known;
    const guid = await post(`${library}/collections`, { name: COLLECTION });
    update((store) => (store.collectionId = guid));
    return guid;
  }

  return {
    /** Uploads into the collection, replaces an earlier upload with the same title; resolves with the play page. */
    async publish(video: { file: string; title: string }): Promise<string> {
      const collectionId = await collection();
      const guid = await post(`${library}/videos`, {
        title: video.title,
        collectionId,
      });
      const size = (await stat(video.file)).size;
      try {
        await call(
          `${library}/videos/${guid}`,
          {
            method: "PUT",
            headers: {
              "content-type": "application/octet-stream",
              "content-length": String(size),
            },
            body: Readable.toWeb(
              createReadStream(video.file),
            ) as ReadableStream,
            duplex: "half",
          } as RequestInit,
          UPLOAD_MS,
        );
      } catch (error) {
        await deleteVideo(guid);
        throw error;
      }
      const old = load().videos[video.title];
      update((store) => (store.videos[video.title] = guid));
      if (old && old !== guid) await deleteVideo(old);
      return playUrl(options.libraryId, guid);
    },
  };
}
