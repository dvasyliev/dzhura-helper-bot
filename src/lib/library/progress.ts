import { bold, escape } from "../text/format.ts";

/** One topic in the /publish status. */
export type Row = {
  name: string;
  state: "waiting" | "running" | "done";
  /** Messages sent or edited so far, of all to send or edit. */
  sent?: readonly [number, number];
  /** Messages changed, once done. */
  changed?: number;
  /** The topic's link, once done. */
  link?: string;
};

/** The /publish status's topics: the summaries and the karaoke, then every book. */
export type Rows = { summaries: Row; karaoke: Row; books: Row[] };

/** ⏳ waiting, 🔄 running, ✅ done with changes, ☑️ done without. */
function icon(state: Row["state"], changed: boolean): string {
  return { waiting: "⏳", running: "🔄", done: changed ? "✅" : "☑️" }[state];
}

function title({ name, link }: Row): string {
  return link ? `<a href="${escape(link)}">${escape(name)}</a>` : escape(name);
}

function topicLine(row: Row): string {
  const detail =
    row.state === "running" && row.sent
      ? ` · ${row.sent[0]}/${row.sent[1]}`
      : row.state === "done"
        ? row.changed
          ? ` · ${row.changed} updated`
          : " · no changes"
        : "";
  return `${icon(row.state, !!row.changed)} ${title(row)}${detail}`;
}

/** All the books in one line: how many are done while publishing, how many changed at the end. */
function booksLine(books: Row[]): string {
  const done = books.filter((b) => b.state === "done").length;
  const changed = books.filter((b) => b.changed).length;
  const state =
    done === books.length
      ? "done"
      : books.every((b) => b.state === "waiting")
        ? "waiting"
        : "running";
  const detail =
    state !== "done"
      ? `${done}/${books.length}`
      : changed
        ? `${changed} of ${books.length} updated`
        : "no changes";
  return `${icon(state, changed > 0)} Books · ${detail}`;
}

/** The /publish status (Telegram HTML): a header, a line for the summaries, the karaoke and the books, then each book that changed. */
export function publishStatus(rows: Rows, end?: "done" | "stopped"): string {
  const all = [rows.summaries, rows.karaoke, ...rows.books];
  const done = all.filter((r) => r.state === "done").length;
  const head =
    end === "done"
      ? `✅ ${bold("Library is up to date")} · ${all.length} topics`
      : end === "stopped"
        ? `⚠️ ${bold("Publishing stopped")} · the library group is unavailable`
        : `📚 ${bold("Publishing the library")} · ${done}/${all.length} topics`;
  const updated = rows.books.filter((b) => b.changed);
  return [
    head,
    "",
    topicLine(rows.summaries),
    topicLine(rows.karaoke),
    ...(rows.books.length ? [booksLine(rows.books)] : []),
    ...(updated.length
      ? [
          "",
          bold("Updated"),
          ...updated.map((b) => `📖 ${title(b)} · ${b.changed}`),
        ]
      : []),
  ].join("\n");
}

/**
 * One status message kept up to date: the first text is sent, later ones edit it at most every `intervalMs` (Telegram
 * limits edits), and a `final` one always; `send` and `edit` learn whether the text is final (to drop its buttons). A
 * failed edit is skipped: the next one catches up.
 */
export function liveStatus(
  send: (text: string, final: boolean) => Promise<number | undefined>,
  edit: (messageId: number, text: string, final: boolean) => Promise<unknown>,
  { intervalMs = 3000, now = Date.now } = {},
): (text: string, final?: boolean) => Promise<void> {
  let messageId: number | undefined;
  let last = 0;
  return async (text, final = false) => {
    if (messageId === undefined) {
      messageId = await send(text, final);
      last = now();
      return;
    }
    if (!final && now() - last < intervalMs) return;
    last = now();
    await edit(messageId, text, final).catch((error: unknown) =>
      console.error("Publish status edit failed:", error),
    );
  };
}
