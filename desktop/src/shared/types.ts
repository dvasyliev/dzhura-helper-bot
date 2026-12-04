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
      /** The bot stopped for want of a token: the sidebar asks for it. */
      needsToken?: boolean;
    }
  /** The code the owner sends to the bot to bind it; none once the owner is bound. */
  | { type: "pairing"; code?: string }
  /** The chats to list and the one Telegram shows. */
  | { type: "chats"; entries: Entry[]; open?: string };

/** The one object the preload exposes as `window.dzhura`. */
export type DzhuraApi = {
  /** Opens chat `hash` in Telegram. */
  select(hash: string): void;
  restart(): void;
  /** Tells main the sidebar listens now: it answers with the bot's state and the chats. */
  ready(): void;
  /** Whether the app holds a bot token. */
  tokenStatus(): Promise<{ stored: boolean }>;
  /** Stores the token (encrypted) and starts the bot; an error text when it did not work. */
  saveToken(
    token: string,
  ): Promise<{ ok: true } | { ok: false; error: string }>;
  onEvent(fn: (e: WindowEvent) => void): () => void;
};
