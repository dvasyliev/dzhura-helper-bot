import path from "node:path";
import { z } from "zod";
import { readJsonOrUndefined } from "../fs/json.ts";
import type { Item, Posted } from "../library/reconcile.ts";
import {
  messageSchema,
  type MirrorMessage,
  type MirrorTopic,
} from "./protocol.ts";
import { SavedFile } from "./saved-file.ts";

const FILE_SCHEMA = z.array(
  z.object({
    key: z.string(),
    name: z.string(),
    book: z.boolean(),
    messages: z.array(messageSchema),
  }),
);

/** Topics that are not a book's. */
const OTHER_TOPICS = new Set(["karaoke", "summary", "audio-summary"]);

/** Library message `messageId` as the app shows it, built from the `item` the library posted. */
export function itemMessage(item: Item, messageId: number): MirrorMessage {
  const base = {
    id: messageId,
    date: Math.floor(Date.now() / 1000),
    from: "bot" as const,
    ...(item.buttons?.length && { buttons: [item.buttons] }),
  };
  if (item.kind === "text") return { ...base, html: item.text };
  return {
    ...base,
    ...(item.caption !== undefined && { html: item.caption }),
    files: [
      {
        path: path.resolve(item.file),
        name: item.name ?? path.basename(item.file),
        kind: item.kind,
      },
    ],
  };
}

/** The library topics, kept in memory and saved to a JSON file after each change. */
export class TopicRecord {
  private readonly topics = new Map<string, MirrorTopic>();
  private readonly saved: SavedFile;

  constructor(private readonly file = "data/mirror/topics.json") {
    this.saved = new SavedFile(file, () => this.all());
  }

  /** Reads the saved topics. A damaged file is logged; a missing or damaged one starts the record empty. */
  async load(): Promise<void> {
    const saved = await readJsonOrUndefined(this.file, FILE_SCHEMA);
    this.topics.clear();
    for (const topic of saved ?? []) this.topics.set(topic.key, topic); // no saved topics yet: start empty
  }

  all(): MirrorTopic[] {
    return [...this.topics.values()];
  }

  /** Replaces topic `key` with one message per item; `posted[i]` is the message of `items[i]`. */
  set(key: string, name: string, items: Item[], posted: Posted[]): MirrorTopic {
    const topic: MirrorTopic = {
      key,
      name,
      book: !OTHER_TOPICS.has(key),
      messages: posted.flatMap((p, i) => {
        const item = items[i];
        return item ? [itemMessage(item, p.messageId)] : [];
      }),
    };
    this.topics.set(key, topic);
    this.saved.save();
    return topic;
  }

  /** Message `messageId` of whichever topic holds it. */
  message(messageId: number): MirrorMessage | undefined {
    for (const topic of this.topics.values()) {
      const found = topic.messages.find((m) => m.id === messageId);
      if (found) return found;
    }
    return undefined;
  }

  /** Merges `change` into message `messageId`; returns its topic, or undefined when no topic holds it. */
  patch(
    messageId: number,
    change: Partial<MirrorMessage>,
  ): MirrorTopic | undefined {
    return this.change(messageId, (messages) =>
      messages.map((m) => (m.id === messageId ? { ...m, ...change } : m)),
    );
  }

  /** Removes message `messageId`; returns its topic, or undefined when no topic holds it. */
  delete(messageId: number): MirrorTopic | undefined {
    return this.change(messageId, (messages) =>
      messages.filter((m) => m.id !== messageId),
    );
  }

  /** Replaces the messages of the topic holding `messageId` with `edit` of them, and saves. */
  private change(
    messageId: number,
    edit: (messages: MirrorMessage[]) => MirrorMessage[],
  ): MirrorTopic | undefined {
    for (const topic of this.topics.values()) {
      if (!topic.messages.some((m) => m.id === messageId)) continue;
      const changed = { ...topic, messages: edit(topic.messages) };
      this.topics.set(topic.key, changed);
      this.saved.save();
      return changed;
    }
    return undefined;
  }

  /** Resolves when every change so far is on disk. */
  flush(): Promise<void> {
    return this.saved.flush();
  }
}
