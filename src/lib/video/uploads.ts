import { readJsonSync } from "../fs/json.ts";
import { z } from "zod";

const STORE = z.object({
  refreshToken: z.string().optional(),
  videos: z.record(z.string(), z.string()).default({}),
});

/** What the YouTube store file holds: the refresh token and the id of every upload by its title. */
export type Store = z.infer<typeof STORE>;

/** The store file, or an empty store when it is missing. A file of the wrong shape throws, naming the file. */
export function readStore(storeFile: string): Store {
  return readJsonSync(storeFile, STORE, { videos: {} }, "a YouTube store");
}

/** The id of every upload by its title, from the store file; empty when it is missing. The refresh token stays inside. */
export function uploads(storeFile: string): Record<string, string> {
  return readStore(storeFile).videos;
}
