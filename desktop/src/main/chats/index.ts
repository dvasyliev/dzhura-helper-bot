import type { Chats } from "../../shared/ipc";
import type { Entry } from "../../shared/types";

/** Telegram Web A: every page of it starts with this. */
export const TELEGRAM_URL = "https://web.telegram.org/a/";

/** The topics every library has, in the sidebar's order, with their titles. */
const FIXED_TOPICS = [
  ["summary", "📝 YouTube summary"],
  ["audio-summary", "🎙 Audio summary"],
  ["karaoke", "🎤 Karaoke videos"],
] as const;

/** The sidebar's chats: the bot, the fixed topics, then the books by name; none before the bot has reported. */
export function entries(chats: Chats | undefined): Entry[] {
  if (!chats) return [];
  const bot: Entry = {
    hash: String(chats.botId),
    title: "🤖 Chat with agent",
    section: "bot",
  };
  const { groupId } = chats;
  if (groupId === undefined) return [bot];
  const hash = (threadId: number) => `${groupId}_${threadId}`;
  const fixed = FIXED_TOPICS.flatMap(([key, title]): Entry[] => {
    const topic = chats.topics.find((t) => t.key === key);
    return topic
      ? [{ hash: hash(topic.threadId), title, section: "topics" }]
      : [];
  });
  const books = chats.topics
    .filter((t) => t.book)
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((t): Entry => ({
      hash: hash(t.threadId),
      title: `📚 ${t.name}`,
      section: "books",
    }));
  return [bot, ...fixed, ...books];
}

/** The Web A hash of a `t.me/c/<id>/<thread>` link (with or without a message id): `-100<id>_<thread>`. */
export function hashFromLink(url: string): string | undefined {
  const match =
    /^https:\/\/t\.me\/c\/(\d+)\/(\d+)(?:\/\d+)?\/?(?:[?#].*)?$/.exec(url);
  return match ? `-100${match[1]}_${match[2]}` : undefined;
}

/** The chat a Web A address shows: its hash, "" when none is open. */
export function hashOf(url: string): string {
  try {
    return new URL(url).hash.slice(1);
  } catch {
    return ""; // not a URL: no chat
  }
}
