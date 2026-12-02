import { create } from "zustand";
import type {
  MirrorMessage,
  MirrorTopic,
} from "../../../../src/lib/mirror/protocol";
import type { WindowEvent } from "../../shared/types";

type Commands = Extract<WindowEvent, { type: "commands" }>["commands"];
type ProcessEvent = Extract<WindowEvent, { type: "process" }>;

/** A message from the bot waiting to be shown: a toast, or an alert that needs OK. */
type Notice = { id: number; text: string; alert: boolean };

type DzhuraState = {
  /** The chat with the bot, ordered by id. */
  messages: MirrorMessage[];
  topics: MirrorTopic[];
  /** "chat" or a topic key. */
  selected: string;
  commands: Commands;
  status: "running" | "offline";
  /** The bot's chat action ("typing", "upload_video"...) while it is fresh (5 s). */
  typing?: string;
  /** Toasts and alerts not yet shown or dismissed, oldest first. */
  notices: Notice[];
  /** The latest state of the bot process, as main reports it. */
  process?: ProcessEvent;
  select(key: string): void;
  dismissNotice(id: number): void;
  apply(e: WindowEvent): void;
};

/** How long a chat action from the bot counts as current; Telegram clients show it for about this long. */
const TYPING_FRESH_MS = 5_000;

let nextNoticeId = 0;
let typingTimer: ReturnType<typeof setTimeout> | undefined;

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
  // The bot reports only a change, "offline" and back, so a healthy bot never says "running".
  status: "running",
  notices: [],
  select: (key) => set({ selected: key }),
  dismissNotice: (id) =>
    set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  apply: (e) => {
    if (e.type === "typing") {
      clearTimeout(typingTimer);
      typingTimer = setTimeout(
        () => set({ typing: undefined }),
        TYPING_FRESH_MS,
      );
    }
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
          return {
            process: e,
            // A new run starts online; a stale "offline" from the last one would stick otherwise.
            ...(e.state === "starting" || e.state === "running"
              ? { status: "running" as const }
              : {}),
          };
        case "toast":
          return {
            notices: [
              ...s.notices,
              { id: nextNoticeId++, text: e.text, alert: e.alert },
            ],
          };
        default:
          return {}; // queue is for the part that shows it
      }
    });
  },
}));
