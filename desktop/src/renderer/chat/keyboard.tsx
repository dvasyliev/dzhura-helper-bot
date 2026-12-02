import { ExternalLink } from "lucide-react";
import type { MirrorButton } from "../../../../src/lib/mirror/protocol";
import { useDzhura } from "@/shared/store";
import { Button } from "@/shared/ui/button";
import { openExternal } from "./html";

/** The inline buttons under a message: `data` presses it through the bot, `url` opens a link. */
export function Keyboard({
  buttons,
  messageId,
  topic,
}: {
  buttons: MirrorButton[][];
  messageId: number;
  /** The topic key when the message is in a library topic. */
  topic?: string;
}) {
  // A press goes through the bot, so it waits for a running bot like the input field; a link needs no bot.
  const running = useDzhura((s) => s.process?.state === "running");
  const press = (data: string) =>
    window.dzhura.send({
      type: "press",
      messageId,
      data,
      ...(topic === undefined ? {} : { topic }),
    });

  return (
    <div className="flex flex-col gap-1">
      {buttons.map((row, r) => (
        <div key={r} className="flex gap-1">
          {row.map((button, b) => (
            <Button
              key={b}
              variant="secondary"
              size="sm"
              className="min-w-0 flex-1"
              disabled={button.data !== undefined && !running}
              onClick={() => {
                if (button.data !== undefined) press(button.data);
                else if (button.url !== undefined) openExternal(button.url);
              }}
            >
              <span className="truncate">{button.text}</span>
              {button.url !== undefined && <ExternalLink aria-hidden />}
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
}
