import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    expect(console.error).toHaveBeenCalled();
  });

  it("survives a wrong shape", () => {
    setPending("found", ["x"]);
    writeFileSync(file, '{"found": 5}');
    resetPendingForTests(file);
    expect(getPending("found")).toBeUndefined();
    expect(console.error).toHaveBeenCalled();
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

  it("leaves no temp file after a write", () => {
    setPending("found", ["x"]);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("keeps the value in memory when the file can't be written", () => {
    const blocker = join(dir, "file");
    writeFileSync(blocker, "x");
    resetPendingForTests(join(blocker, "pending.json"));
    expect(() => setPending("found", ["x"])).not.toThrow();
    expect(getPending("found")).toEqual(["x"]);
    expect(console.error).toHaveBeenCalled();
  });

  it("refuses the real data/pending.json under Vitest", () => {
    expect(() => resetPendingForTests("data/pending.json")).toThrow();
  });
});
