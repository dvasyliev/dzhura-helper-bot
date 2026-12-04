import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { resetPendingForTests } from "./pending.ts";

let dir = "";

/** The pending file of the running test: a temp file, never the real data/pending.json. */
export function pendingTestFile(): string {
  return join(dir, "pending.json");
}

// Every test gets its own empty pending store in a temp folder, removed afterwards.
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pending-"));
  resetPendingForTests(pendingTestFile());
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
