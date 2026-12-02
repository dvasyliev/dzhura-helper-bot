import { cn } from "cn";
import type { Entry } from "../../shared/types";
import { useDzhura } from "@/shared/store";

/** Section labels; the bot's chat has none. */
const LABELS: Record<Entry["section"], string | undefined> = {
  bot: undefined,
  topics: "Library",
  books: "Books",
};

function EntryButton({ entry }: { entry: Entry }) {
  const active = useDzhura((s) => s.open === entry.hash);
  return (
    <li>
      <button
        type="button"
        aria-current={active ? "true" : undefined}
        title={entry.title}
        className={cn(
          "w-full truncate rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-sidebar-accent",
          active && "bg-sidebar-accent font-medium",
        )}
        onClick={() => window.dzhura.select(entry.hash)}
      >
        {entry.title}
      </button>
    </li>
  );
}

/** Джура's chats, by section; a click opens one in Telegram. */
export function ChatList() {
  const entries = useDzhura((s) => s.entries);
  if (entries.length === 0)
    return (
      <p className="px-4 text-sm text-muted-foreground">
        The chats show once the bot is up.
      </p>
    );
  const sections = (["bot", "topics", "books"] as const)
    .map((section) => ({
      section,
      items: entries.filter((e) => e.section === section),
    }))
    .filter(({ items }) => items.length > 0);

  return (
    <nav
      aria-label="Chats"
      className="flex flex-col gap-3 overflow-y-auto px-2"
    >
      {sections.map(({ section, items }) => (
        <section key={section} aria-label={LABELS[section] ?? "Bot"}>
          {LABELS[section] && (
            <h2 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
              {LABELS[section]}
            </h2>
          )}
          <ul className="flex flex-col gap-0.5">
            {items.map((entry) => (
              <EntryButton key={entry.hash} entry={entry} />
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
