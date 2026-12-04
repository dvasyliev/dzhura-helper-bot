import { GrammyError, HttpError, type Api } from "grammy";
import { ownerId } from "../telegram/owner.ts";
import { bold, escape, HTML } from "../text/format.ts";
import { LIBRARY_FILE, loadState, serial, type LibraryState } from "./state.ts";
import type { Synced } from "./topic/topic.ts";

/** Set once the owner was told the group is unavailable, so the note is sent once. */
let told = false;

/** Lets the next failure tell the owner again; called when a group is saved. */
export function resetUnavailable(): void {
  told = false;
}

/** True when a library group is set. */
export async function hasGroup(file = LIBRARY_FILE): Promise<boolean> {
  return (await loadState(file)).chatId !== undefined;
}

/**
 * Runs `work` on the library state, one sync at a time. Undefined means "send to the private chat": no group is
 * set, or the group failed (the owner is told once why; with `quiet` nobody is told, the error is only logged).
 */
export function withGroup(
  api: Api,
  work: (state: LibraryState) => Promise<Synced>,
  file = LIBRARY_FILE,
  { quiet = false }: { quiet?: boolean } = {},
): Promise<Synced | undefined> {
  return serial(async () => {
    const state = await loadState(file);
    if (state.chatId === undefined) return undefined;
    try {
      return await work(state);
    } catch (error) {
      if (quiet) {
        console.error("Library sync failed:", error);
        return undefined;
      }
      // Telegram refused or could not be reached: the group is unavailable, said once. Anything else (a file that
      // can't be read) is this sync's own failure, said every time.
      const telegram =
        error instanceof GrammyError || error instanceof HttpError;
      if (telegram && told) return undefined;
      if (telegram) told = true;
      const reason =
        error instanceof GrammyError ? error.description : message(error);
      await api
        .sendMessage(
          ownerId(),
          telegram
            ? `⚠️ ${bold("The library group is unavailable")}\n${escape(reason)}\nSending here.`
            : `⚠️ ${bold("Couldn't update the library")}\n${escape(reason)}\nSending here.`,
          HTML,
        )
        .catch((sendError) => console.error("sendMessage failed:", sendError));
      return undefined;
    }
  });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
