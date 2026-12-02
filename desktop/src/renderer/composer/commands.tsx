import { useDzhura } from "@/shared/store";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command";

/** The menu opens on a click, so the cursor moves into its filter. */
const focusOnOpen = (el: HTMLInputElement | null) => el?.focus();

/** The `/` menu: the bot's commands with a filter. Choosing one hands its name to the composer. */
export function CommandMenu({
  onChoose,
  onClose,
}: {
  onChoose(command: string): void;
  onClose(): void;
}) {
  const commands = useDzhura((s) => s.commands);

  return (
    <div className="absolute bottom-full left-0 z-20 mb-2 w-80 max-w-full rounded-xl border bg-popover shadow-lg">
      <Command
        label="Bot commands"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <CommandInput placeholder="Find a command…" ref={focusOnOpen} />
        <CommandList>
          <CommandEmpty>No commands</CommandEmpty>
          {commands.map(({ command, description }) => (
            <CommandItem
              key={command}
              value={command}
              keywords={[description]}
              onSelect={() => onChoose(command)}
            >
              <span className="font-medium">{command}</span>
              <span className="truncate text-xs text-muted-foreground">
                {description}
              </span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </div>
  );
}
