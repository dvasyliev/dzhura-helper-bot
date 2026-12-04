import { useState } from "react";
import { RotateCwIcon } from "lucide-react";
import { useDzhura } from "@/shared/store";
import { Button } from "@/shared/ui/button";

/** How many of the bot's last log lines the panel shows. */
const LOG_LINES = 8;

/** When the bot has stopped or crashed: its last log lines and a way to start it again. */
export function CrashPanel() {
  const process = useDzhura((s) => s.process);
  // The state Restart was clicked in: the button waits for the next one, so a second click cannot restart twice.
  const [clickedIn, setClickedIn] = useState<typeof process>();
  if (process?.state !== "crashed" && process?.state !== "stopped") return null;
  if (process.needsToken) return null; // the token form is the way out

  const lines = (process.log ?? []).slice(-LOG_LINES);
  const crashed = process.state === "crashed";

  return (
    <section
      role="alert"
      className="shrink-0 rounded-xl border border-destructive/30 bg-destructive/5 p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">
          {crashed ? "The bot stopped unexpectedly" : "The bot is stopped"}
        </h2>
        <Button
          size="sm"
          disabled={clickedIn === process}
          onClick={() => {
            setClickedIn(process);
            window.dzhura.restart();
          }}
        >
          <RotateCwIcon data-icon="inline-start" />
          Restart
        </Button>
      </div>
      {lines.length > 0 && (
        <pre
          aria-label="Last lines of the bot log"
          className="mt-2 max-h-32 overflow-auto rounded-lg bg-muted p-2 font-mono text-xs break-words whitespace-pre-wrap"
        >
          {lines.join("\n")}
        </pre>
      )}
    </section>
  );
}
