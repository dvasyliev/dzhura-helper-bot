import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { readJsonSync } from "../fs/json.ts";
import { bunnyFetch } from "./http.ts";

/**
 * A static site on Bunny: a storage zone behind a pull zone (CDN), both made on first use with the account API key and
 * a random name, so the site is found only by its link. Changed files are put into the zone, then the CDN cache is purged.
 * The zone's password is asked from the account API on each publish, never kept on disk, so a reset one still works.
 */

export type SiteOptions = {
  /** The account API key (Account settings → API). */
  apiKey: string;
  /** JSON: the zones made for the site and the hash of each file put there. */
  storeFile: string;
};

const API = "https://api.bunny.net";
/** The storage zone's main region: Falkenstein, Germany, served by storage.bunnycdn.com. */
const REGION = "DE";
const STORAGE = "https://storage.bunnycdn.com";
/** Pull zone origin type «storage zone». */
const STORAGE_ORIGIN = 2;

const ZONES = z.object({
  storageZone: z.string(),
  pullZoneId: z.number(),
  host: z.string(),
});
const STORE = z.object({
  zones: ZONES.optional(),
  files: z.record(z.string(), z.string()).default({}),
});
type Store = z.infer<typeof STORE>;
type Zones = z.infer<typeof ZONES>;
const STORAGE_ZONE = z.object({ Id: z.number() });
const STORAGE_ZONES = z.array(
  z.object({ Name: z.string(), Password: z.string() }),
);
const PULL_ZONE = z.object({ Id: z.number() });

const readStore = (storeFile: string): Store =>
  readJsonSync(storeFile, STORE, { files: {} }, "a Bunny site store");

const hash = (body: string | Uint8Array) =>
  createHash("sha256").update(body).digest("hex");

/** The site's address once its zones exist; undefined before the first publish. */
export function siteUrl(storeFile: string): string | undefined {
  const zones = readStore(storeFile).zones;
  return zones && `https://${zones.host}/`;
}

export function bunnySite(options: SiteOptions) {
  /** Re-reads the store before writing, so its other fields stay; no await in between. */
  const update = (change: (store: Store) => void) => {
    const store = readStore(options.storeFile);
    change(store);
    writeFileSync(options.storeFile, JSON.stringify(store, null, 1));
  };

  const create = async (path: string, body: object) =>
    (
      await bunnyFetch(`${API}${path}`, {
        method: "POST",
        key: options.apiKey,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json();

  /** The site's zones: from the store, or made now and stored. */
  async function zones(): Promise<Zones> {
    const stored = readStore(options.storeFile).zones;
    if (stored) return stored;
    const name = `karaoke-${randomBytes(6).toString("hex")}`;
    const storage = STORAGE_ZONE.parse(
      await create("/storagezone", { Name: name, Region: REGION }),
    );
    const pull = PULL_ZONE.parse(
      await create("/pullzone", {
        Name: name,
        OriginType: STORAGE_ORIGIN,
        StorageZoneId: storage.Id,
      }),
    );
    const made: Zones = {
      storageZone: name,
      pullZoneId: pull.Id,
      host: `${name}.b-cdn.net`,
    };
    update((store) => (store.zones = made));
    return made;
  }

  /** The storage zone's current password. */
  async function password(storageZone: string): Promise<string> {
    const list = STORAGE_ZONES.parse(
      await (
        await bunnyFetch(`${API}/storagezone?perPage=1000`, {
          key: options.apiKey,
        })
      ).json(),
    );
    const zone = list.find((z) => z.Name === storageZone);
    if (!zone) throw new Error(`No Bunny storage zone ${storageZone}`);
    return zone.Password;
  }

  return {
    /**
     * Puts each file (path in the site → content) that differs from what was put before, then purges the CDN cache if
     * any did; resolves with the site's address.
     */
    async publish(files: Record<string, string | Uint8Array>): Promise<string> {
      const site = await zones();
      const known = readStore(options.storeFile).files;
      const changed = Object.entries(files).filter(
        ([path, body]) => known[path] !== hash(body),
      );
      const key = changed.length ? await password(site.storageZone) : "";
      for (const [path, body] of changed) {
        const sum = hash(body);
        await bunnyFetch(`${STORAGE}/${site.storageZone}/${path}`, {
          method: "PUT",
          key,
          headers: { "content-type": "application/octet-stream" },
          body,
        });
        update((store) => (store.files[path] = sum));
      }
      if (changed.length)
        await bunnyFetch(`${API}/pullzone/${site.pullZoneId}/purgeCache`, {
          method: "POST",
          key: options.apiKey,
        });
      return `https://${site.host}/`;
    },
  };
}
