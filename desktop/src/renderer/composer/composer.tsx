import { useRef, useState } from "react";
import { ArrowUpIcon, PaperclipIcon } from "lucide-react";
import { useDzhura } from "@/shared/store";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { CommandMenu } from "./commands";

/** The chat's input: text, the `/` command menu, the paperclip. Works only while the bot runs. */
export function Composer() {
  const running = useDzhura((s) => s.process?.state === "running");
  const [text, setText] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  const canSend = running && text.trim() !== "";

  function send() {
    if (!canSend) return;
    window.dzhura.send({ type: "text", text: text.trim() });
    setText("");
  }

  function choose(command: string) {
    setText(`/${command} `);
    setMenuOpen(false);
    input.current?.focus();
  }

  return (
    <div
      className="relative mx-auto w-full max-w-3xl"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setMenuOpen(false);
        }
      }}
    >
      {menuOpen && (
        <CommandMenu onChoose={choose} onClose={() => setMenuOpen(false)} />
      )}
      <div className="flex items-end gap-1 rounded-3xl border bg-background p-1.5 shadow-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          aria-label="Attach a file"
          disabled={!running}
          onClick={() => window.dzhura.pickFile()}
        >
          <PaperclipIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full font-mono text-base"
          aria-label="Commands"
          aria-expanded={menuOpen}
          disabled={!running}
          onClick={() => setMenuOpen((open) => !open)}
        >
          /
        </Button>
        <Textarea
          ref={input}
          rows={1}
          value={text}
          disabled={!running}
          name="message"
          autoComplete="off"
          placeholder="Message…"
          aria-label="Message"
          className="max-h-40 min-h-8 resize-none border-0 bg-transparent px-1 py-1.5 shadow-none focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent"
          onChange={(event) => setText(event.target.value)}
          onFocus={() => setMenuOpen(false)}
          onKeyDown={(event) => {
            // Enter while an input method is composing a character only confirms it.
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              send();
            }
          }}
        />
        <Button
          size="icon"
          className="rounded-full"
          aria-label="Send"
          disabled={!canSend}
          onClick={send}
        >
          <ArrowUpIcon />
        </Button>
      </div>
    </div>
  );
}
