import type { MirrorTopic } from "../../../../src/lib/mirror/protocol";

/** The chat entry's key in the store. */
export const CHAT_KEY = "chat";
export const CHAT_TITLE = "Chat with agent";

/** The topics every library has, in the order the sidebar shows them. */
export const FIXED_TOPICS = [
  { key: "summary", title: "YouTube summary" },
  { key: "audio-summary", title: "Audio summary" },
  { key: "karaoke", title: "Karaoke videos" },
] as const;

/** The book topics, sorted by name. */
export function bookTopics(topics: MirrorTopic[]): MirrorTopic[] {
  return topics
    .filter((t) => t.book)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The title of the selected entry: the chat, a fixed topic or a book. */
export function entryTitle(selected: string, topics: MirrorTopic[]): string {
  if (selected === CHAT_KEY) return CHAT_TITLE;
  return (
    FIXED_TOPICS.find((t) => t.key === selected)?.title ??
    topics.find((t) => t.key === selected)?.name ??
    selected
  );
}
