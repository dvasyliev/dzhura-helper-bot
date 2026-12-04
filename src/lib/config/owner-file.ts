import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { readJsonOrUndefined } from "../fs/json.ts";

const ownerSchema = z.object({ ownerId: z.number().int().positive() });

const ownerFile = (dataDir: string) => join(dataDir, "owner.json");

/** The owner bound earlier; a missing or damaged file is read as «not bound». */
export async function loadOwner(dataDir: string): Promise<number | undefined> {
  return (await readJsonOrUndefined(ownerFile(dataDir), ownerSchema))?.ownerId;
}

/** Writes a temp file, then renames it over `owner.json`: a kill mid-write keeps the old file whole. */
export async function saveOwner(dataDir: string, id: number): Promise<void> {
  if (process.env.VITEST && resolve(dataDir) === resolve("data"))
    throw new Error("Tests must not use the real data/owner.json");
  await mkdir(dataDir, { recursive: true });
  const temp = `${ownerFile(dataDir)}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify({ ownerId: id }, null, 2));
  await rename(temp, ownerFile(dataDir));
}
