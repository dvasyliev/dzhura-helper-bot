import type { Context } from "grammy";
import type { Pairing } from "./pairing.ts";

export type Binding = {
  pairing: Pairing;
  /** Called with the Telegram id of the user who sent the right code. */
  onBound(id: number): void | Promise<void>;
  /** Called when five wrong tries replaced the code: the owner has to see the new one. */
  onNewCode(code: string): void;
};

const START_WITH_CODE = /^\/start(?:@\w+)?\s+(\S+)\s*$/;

/**
 * The handler for updates while no owner is bound: only a private `/start <code>` counts. A wrong code, and anything
 * else, gets no answer, so a stranger learns nothing, not even that a code is expected.
 */
export function bindOwner({ pairing, onBound, onNewCode }: Binding) {
  return async (ctx: Context): Promise<void> => {
    const guess = START_WITH_CODE.exec(ctx.message?.text ?? "")?.[1];
    if (guess === undefined || ctx.chat?.type !== "private" || !ctx.from)
      return;
    const before = pairing.code;
    if (!pairing.attempt(guess)) {
      if (pairing.code !== before) onNewCode(pairing.code);
      return;
    }
    await onBound(ctx.from.id);
    await ctx.reply("Done, I answer only you now.");
  };
}
