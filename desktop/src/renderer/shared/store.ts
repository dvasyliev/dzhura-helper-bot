import { create } from "zustand";
import type {
  MirrorMessage,
  MirrorTopic,
} from "../../../../src/lib/mirror/protocol";
import type { WindowEvent } from "../../shared/types";

type Commands = Extract<WindowEvent, { type: "commands" }>["commands"];
type ProcessEvent = Extract<WindowEvent, { type: "process" }>;

type DzhuraState = {
  /** The chat with the bot, ordered by id. */
  messages: MirrorMessage[];
  topics: MirrorTopic[];
  /** "chat" or a topic key. */
  selected: string;
  commands: Commands;
  status: "running" | "offline";
  /** The bot's chat action ("typing", "upload_video"...) while it works. */
  typing?: string;
  /** The latest state of the bot process, as main reports it. */
  process?: ProcessEvent;
  select(key: string): void;
  apply(e: WindowEvent): void;
};

const byId = (a: MirrorMessage, b: MirrorMessage) => a.id - b.id;

function upsertById(
  messages: MirrorMessage[],
  message: MirrorMessage,
): MirrorMessage[] {
  const at = messages.findIndex((m) => m.id === message.id);
  if (at >= 0) return messages.with(at, message);
  return [...messages, message].sort(byId);
}

function replaceTopic(
  topics: MirrorTopic[],
  topic: MirrorTopic,
): MirrorTopic[] {
  const at = topics.findIndex((t) => t.key === topic.key);
  return at >= 0 ? topics.with(at, topic) : [...topics, topic];
}

/** A selected topic that no longer exists falls back to the chat. */
function validSelection(selected: string, topics: MirrorTopic[]): string {
  return selected === "chat" || topics.some((t) => t.key === selected)
    ? selected
    : "chat";
}

/** The window's one state: it streams in from the bot over IPC and parts of the screen far apart read it. */
export const useDzhura = create<DzhuraState>()((set) => ({
  messages: [],
  topics: [],
  selected: "chat",
  commands: [],
  status: "offline",
  select: (key) => set({ selected: key }),
  apply: (e) =>
    set((s) => {
      switch (e.type) {
        case "history":
          return { messages: [...e.messages].sort(byId) };
        case "upsert":
          return {
            messages: upsertById(s.messages, e.message),
            typing: e.message.from === "bot" ? undefined : s.typing,
          };
        case "delete":
          return { messages: s.messages.filter((m) => m.id !== e.id) };
        case "topics":
          return {
            topics: e.topics,
            selected: validSelection(s.selected, e.topics),
          };
        case "topic":
          return { topics: replaceTopic(s.topics, e.topic) };
        case "commands":
          return { commands: e.commands };
        case "status":
          return { status: e.status };
        case "typing":
          return { typing: e.action };
        case "process":
          return { process: e };
        default:
          return {}; // toast and queue are for the parts that show them
      }
    }),
}));
