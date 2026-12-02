/** A chat the sidebar lists; `hash` is its address in Telegram Web A (`#<hash>`). */
export type Entry = {
  hash: string;
  title: string;
  section: "bot" | "topics" | "books";
};

/** What the sidebar hears from main. */
export type WindowEvent =
  | {
      type: "process";
      state: "starting" | "running" | "stopped" | "taken-over" | "crashed";
      log?: string[];
      local: boolean;
    }
  /** The chats to list and the one Telegram shows. */
  | { type: "chats"; entries: Entry[]; open?: string };

/** The one object the preload exposes as `window.dzhura`. */
export type DzhuraApi = {
  /** Opens chat `hash` in Telegram. */
  select(hash: string): void;
  restart(): void;
  /** Tells main the sidebar listens now: it answers with the bot's state and the chats. */
  ready(): void;
  onEvent(fn: (e: WindowEvent) => void): () => void;
};
