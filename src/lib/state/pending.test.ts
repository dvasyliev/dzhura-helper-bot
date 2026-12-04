import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPending, resetPendingForTests, setPending } from "./pending.ts";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pending-"));
  file = join(dir, "data", "pending.json");
  resetPendingForTests(file);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("pending store", () => {
  it("returns a set value after a restart", () => {
    setPending("picking", { folder: "a" });
    resetPendingForTests(file);
    expect(getPending("picking")).toEqual({ folder: "a" });
  });

  it("removes a key set to undefined", () => {
    setPending("found", ["x"]);
    setPending("found", undefined);
    resetPendingForTests(file);
    expect(getPending("found")).toBeUndefined();
  });

  it("gives undefined for a missing file", () => {
    expect(getPending("current")).toBeUndefined();
  });

  it("survives a corrupt file", () => {
    setPending("found", ["x"]);
    writeFileSync(file, "{not json");
    resetPendingForTests(file);
    expect(getPending("found")).toBeUndefined();
  });

  it("survives a wrong shape", () => {
    setPending("found", ["x"]);
    writeFileSync(file, '{"found": 5}');
    resetPendingForTests(file);
    expect(getPending("found")).toBeUndefined();
  });

  it("keeps two keys set in turn", () => {
    setPending("picking", { folder: "a" });
    setPending("awaiting", { url: "u", id: "i", versions: ["music"] });
    resetPendingForTests(file);
    expect(getPending("picking")).toEqual({ folder: "a" });
    expect(getPending("awaiting")).toEqual({
      url: "u",
      id: "i",
      versions: ["music"],
    });
  });
});
