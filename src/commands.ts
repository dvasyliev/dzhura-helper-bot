import type { BotCommand } from "grammy/types";
import { PUBLISH_COMMAND } from "./features/library/index.ts";
import { QUEUE_COMMAND } from "./features/queue/index.ts";
import type { MenuItem } from "./features/index.ts";
import type { Feature } from "./lib/feature/types.ts";
import { missingFor, type Tool } from "./lib/tools/tools.ts";

/** An item's name in the menu; one whose features need a program that is missing gets ⚠️. */
export function label(item: MenuItem, missing: ReadonlySet<Tool>): string {
  return item.features.some((f) => missingFor(f.needs, missing).length)
    ? `${item.title} ⚠️`
    : item.title;
}

/** The «Menu» list next to the input field: /menu and the extra commands, one short line with an emoji each. */
export function menuCommands(features: Feature[]): BotCommand[] {
  return [
    { command: "menu", description: "📋 Menu" },
    ...features.flatMap((f) => f.commands ?? []),
    PUBLISH_COMMAND,
    QUEUE_COMMAND,
  ];
}
