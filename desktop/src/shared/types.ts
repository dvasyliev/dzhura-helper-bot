import type { z } from "zod";
import type { ToApp } from "../../../src/lib/mirror/protocol";
import type { fromWindowSchema } from "./ipc";

// Types only, so the window bundle never pulls Zod in: main validates.
type FromWindow = z.infer<typeof fromWindowSchema>;

/** What the window hears: the bot's events plus the state of the bot process. */
export type WindowEvent =
  | ToApp
  | {
      type: "process";
      state: "starting" | "running" | "stopped" | "taken-over" | "crashed";
      log?: string[];
      local: boolean;
    };

/** The one object the preload exposes as `window.dzhura`. */
export type DzhuraApi = {
  send(m: FromWindow): void;
  dropFile(file: File): void;
  pickFile(): void;
  openFile(path: string, reveal: boolean): void;
  restart(): void;
  /** Tells main the window listens now: it answers with the state, and the bot sends the chat again. */
  ready(): void;
  onEvent(fn: (e: WindowEvent) => void): () => void;
};
