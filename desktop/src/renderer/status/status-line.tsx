import { cn } from "cn";
import { useDzhura } from "@/shared/store";

type Tone = "ok" | "wait" | "bad";

const TONE_DOT: Record<Tone, string> = {
  ok: "bg-emerald-500",
  wait: "bg-amber-500",
  bad: "bg-destructive",
};

/** What the bot is doing right now: its process, then its link to Telegram. */
function useBotState(): { label: string; tone: Tone; api?: string } {
  const process = useDzhura((s) => s.process);
  const online = useDzhura((s) => s.status === "running");

  switch (process?.state) {
    case undefined:
    case "starting":
      return { label: "Starting…", tone: "wait" };
    case "stopped":
      return { label: "Stopped", tone: "bad" };
    case "crashed":
      return { label: "Stopped unexpectedly", tone: "bad" };
    case "taken-over":
      return { label: "Taken over by npm start", tone: "wait" };
    case "running":
      return {
        label: online ? "Running" : "No connection",
        tone: online ? "ok" : "bad",
        api: process.local ? "Local Bot API" : "Cloud Bot API",
      };
  }
}

/** One line in the header: the bot's state, which Bot API it uses and «typing…». */
export function StatusLine({ className }: { className?: string }) {
  const { label, tone, api } = useBotState();
  const typing = useDzhura((s) => s.typing !== undefined);

  return (
    <output
      className={cn(
        "flex items-center gap-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone])}
      />
      <span className="text-foreground">{label}</span>
      {api && <span className="hidden sm:inline">{api}</span>}
      {typing && <span className="italic">typing…</span>}
    </output>
  );
}
