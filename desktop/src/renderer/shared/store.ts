import { create } from "zustand";
import type { Entry, WindowEvent } from "../../shared/types";

type ProcessEvent = Extract<WindowEvent, { type: "process" }>;

type DzhuraState = {
  /** The chats the sidebar lists. */
  entries: Entry[];
  /** The hash of the chat Telegram shows. */
  open?: string;
  /** The latest state of the bot process, as main reports it. */
  process?: ProcessEvent;
  /** The code to send the bot while no owner is bound. */
  pairingCode?: string;
  apply(e: WindowEvent): void;
};

/** The sidebar's one state: it streams in from main over IPC. */
export const useDzhura = create<DzhuraState>()((set) => ({
  entries: [],
  apply: (e) =>
    set(
      e.type === "process"
        ? { process: e }
        : e.type === "pairing"
          ? { pairingCode: e.code }
          : { entries: e.entries, open: e.open },
    ),
}));
