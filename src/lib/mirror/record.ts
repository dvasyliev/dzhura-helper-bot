import { z } from "zod";
import { SavedFile } from "./saved-file.ts";
import { readJsonOrUndefined } from "../fs/json.ts";
import {
  messageSchema,
  type MirrorFile,
  type MirrorMessage,
  type ToApp,
} from "./protocol.ts";

const FILE_SCHEMA = z.array(messageSchema);

/** The owner's private chat with the bot, kept in memory and saved to a JSON file after each change. */
export class ChatRecord {
  private readonly messages = new Map<number, MirrorMessage>();
  private readonly listeners: ((change: ToApp) => void)[] = [];
  private readonly saved: SavedFile;

  constructor(private readonly file = "data/mirror/history.json") {
    this.saved = new SavedFile(file, () => this.all());
  }

  /** Reads the saved chat. A damaged file is logged; a missing or damaged one starts the record empty. */
  async load(): Promise<void> {
    const saved = await readJsonOrUndefined(this.file, FILE_SCHEMA);
    this.messages.clear();
    for (const message of saved ?? []) this.messages.set(message.id, message); // no saved chat yet: start empty
  }

  all(): MirrorMessage[] {
    return [...this.messages.values()];
  }

  get(id: number): MirrorMessage | undefined {
    return this.messages.get(id);
  }

  upsert(message: MirrorMessage): void {
    this.messages.set(message.id, message);
    this.changed({ type: "upsert", message });
  }

  /** Merges `change` into message `id`; `edited` is set when the text changed. Unknown id: nothing. */
  patch(id: number, change: Partial<MirrorMessage>): void {
    const message = this.messages.get(id);
    if (!message) return;
    const textChanged =
      (change.html !== undefined && change.html !== message.html) ||
      (change.text !== undefined && change.text !== message.text);
    this.upsert(
      textChanged
        ? { ...message, ...change, edited: true }
        : { ...message, ...change },
    );
  }

  delete(id: number): void {
    if (!this.messages.delete(id)) return;
    this.changed({ type: "delete", id });
  }

  /** Adds `files` to message `id`. Unknown id: nothing. */
  attach(id: number, files: MirrorFile[]): void {
    const message = this.messages.get(id);
    if (!message) return;
    this.upsert({ ...message, files: [...(message.files ?? []), ...files] });
  }

  onChange(listener: (change: ToApp) => void): void {
    this.listeners.push(listener);
  }

  /** Resolves when every change so far is on disk. */
  flush(): Promise<void> {
    return this.saved.flush();
  }

  private changed(change: ToApp): void {
    this.saved.save();
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch (error) {
        // a broken listener (a closed window) must not fail the bot's send or the owner's update
        console.error(`mirror: a listener failed on ${change.type}:`, error);
      }
    }
  }
}
