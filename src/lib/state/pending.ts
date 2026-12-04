import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { readJsonSync } from "../fs/json.ts";
import { versionSchema } from "../video/version.ts";

const PENDING_FILE = "data/pending.json";

const folder = z.object({ folder: z.string() });
const folderVoice = z.object({ folder: z.string(), voice: z.string() });

const pendingSchema = z.object({
  picking: folder.optional(),
  current: folderVoice.optional(),
  found: z.array(z.string()).optional(),
  awaiting: z
    .object({
      url: z.string(),
      id: z.string(),
      versions: z.array(versionSchema),
    })
    .optional(),
});

export type Pending = z.infer<typeof pendingSchema>;

let path = PENDING_FILE;
let state: Pending | undefined;

function load(): Pending {
  if (state) return state;
  try {
    state = readJsonSync(path, pendingSchema, {}, "a pending-steps file");
  } catch (error) {
    console.error(`${path} unreadable:`, error);
    state = {};
  }
  return state;
}

/** The step waiting for the owner's answer under `key`, kept across restarts. */
export function getPending<K extends keyof Pending>(key: K): Pending[K] {
  return load()[key];
}

/** Stores `value` under `key` and saves the file; undefined removes the key. */
export function setPending<K extends keyof Pending>(
  key: K,
  value: Pending[K],
): void {
  const current = load();
  if (value === undefined) delete current[key];
  else current[key] = value;
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, JSON.stringify(current, null, 2));
  renameSync(temp, path);
}

/** Tests: forget the in-memory state (a restart) and optionally point the store at another file. */
export function resetPendingForTests(file: string = PENDING_FILE): void {
  path = file;
  state = undefined;
}
