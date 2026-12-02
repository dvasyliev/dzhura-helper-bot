import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { chatsSchema } from "../../shared/ipc";

const settingsSchema = z.object({
  projectDir: z.string().optional(),
  local: z.boolean(),
  /** The chats the bot last reported, so the sidebar lists them before the bot is up. */
  chats: chatsSchema.optional(),
});

export type Settings = z.infer<typeof settingsSchema>;

const DEFAULTS: Settings = { local: false };

/** The saved settings; a missing, corrupt or wrong-shaped file gives the defaults. */
export async function loadSettings(file: string): Promise<Settings> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`settings: reading ${file} failed:`, error);
    }
    return { ...DEFAULTS }; // no file yet: the first launch
  }
  try {
    const parsed = settingsSchema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
    console.warn(`settings: ${file} has the wrong shape, using defaults`);
  } catch (error) {
    console.warn(`settings: ${file} is not JSON, using defaults:`, error);
  }
  return { ...DEFAULTS };
}

/**
 * Writes a temp file, then renames it over `file`: a kill mid-write keeps the old settings whole. Each save has its own
 * temp name, so two saves at once cannot take each other's.
 */
export async function saveSettings(
  file: string,
  settings: Settings,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(settings, null, 2));
  await rename(temp, file);
}
