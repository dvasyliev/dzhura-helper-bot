import { audioSummary } from "./audio-summary/index.ts";
import { audiobook } from "./audiobook/index.ts";
import { epub } from "./epub/index.ts";
import { karaoke } from "./karaoke/index.ts";
import { summary } from "./summary/index.ts";
import { translate } from "./translate/index.ts";
import type { Context } from "grammy";
import { bold } from "../lib/text/format.ts";
import type { Feature } from "../lib/feature/types.ts";

/** Every feature, in the order their card buttons and handlers run. */
export const FEATURES: Feature[] = [
  audiobook,
  translate,
  epub,
  karaoke,
  summary,
  audioSummary,
];

/** One button of the /start menu: what to send, plus the features it opens. */
export type MenuItem = {
  id: "books" | "karaoke" | "summary";
  title: string;
  /** What to send to use it, as HTML; shown when its menu button is pressed. */
  hint: string;
  features: Feature[];
  /** Sent after `hint`: lists of unfinished work, as buttons. */
  open?: (ctx: Context) => Promise<unknown>;
};

export const MENU: MenuItem[] = [
  {
    id: "books",
    title: "📚 Books",
    hint: `📚 ${bold("Books")}\nSend an EPUB or PDF book, or write a title or author. Then voice it, translate it or make an EPUB with the buttons on the book's card.`,
    features: [audiobook, translate, epub],
    open: async (ctx) => {
      await audiobook.open?.(ctx);
      await translate.open?.(ctx);
    },
  },
  {
    id: "karaoke",
    title: "🎤 Karaoke",
    hint: `🎤 ${bold("Karaoke")}\nSend a YouTube clip link and I'll make a karaoke video of it.`,
    features: [karaoke],
  },
  {
    id: "summary",
    title: "📝 Summary",
    hint: `📝 ${bold("Summary")}\nSend a YouTube link, or a voice message, an audio or a video recording, and I'll describe it in Ukrainian; a summary and its audio are a button away.`,
    features: [summary, audioSummary],
  },
];
