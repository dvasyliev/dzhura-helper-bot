import { randomInt, timingSafeEqual } from "node:crypto";

/** No 0, O, 1 or I: the owner may type the code from a screen. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 8;
/** Wrong tries before the code is replaced: a stranger cannot guess it by trying. */
const MAX_WRONG = 5;

function newCode(): string {
  return Array.from(
    { length: LENGTH },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join("");
}

export type Pairing = {
  /** The code the owner must send now. */
  readonly code: string;
  /** True once for the right code, never again; five wrong tries replace the code. */
  attempt(code: string): boolean;
  /** Wrong tries since the code was made. */
  readonly wrong: number;
};

/** A one-time code that binds the owner. */
export function createPairing(): Pairing {
  let code = newCode();
  let wrong = 0;
  let used = false;
  return {
    get code() {
      return code;
    },
    get wrong() {
      return wrong;
    },
    attempt(guess) {
      if (used) return false;
      const a = Buffer.from(guess);
      const b = Buffer.from(code);
      if (a.length === b.length && timingSafeEqual(a, b)) {
        used = true;
        return true;
      }
      wrong += 1;
      if (wrong >= MAX_WRONG) {
        code = newCode();
        wrong = 0;
      }
      return false;
    },
  };
}
