import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadOwner, saveOwner } from "./owner-file.ts";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "owner-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe("owner file", () => {
  it("gives back what was saved and leaves no temp file", async () => {
    await saveOwner(dir, 123);
    expect(await loadOwner(dir)).toBe(123);
    expect(await readdir(dir)).toEqual(["owner.json"]);
  });

  it("reads a missing file as not bound", async () => {
    expect(await loadOwner(dir)).toBeUndefined();
  });

  it("reads a corrupt file or a wrong shape as not bound", async () => {
    await writeFile(join(dir, "owner.json"), "{nope");
    expect(await loadOwner(dir)).toBeUndefined();
    await writeFile(join(dir, "owner.json"), '{"ownerId":"x"}');
    expect(await loadOwner(dir)).toBeUndefined();
  });

  it.each(["0", "-1", "1.5"])("reads the id %s as not bound", async (id) => {
    await writeFile(join(dir, "owner.json"), `{"ownerId":${id}}`);
    expect(await loadOwner(dir)).toBeUndefined();
  });

  it("refuses the real data folder under Vitest", async () => {
    await expect(saveOwner("data", 1)).rejects.toThrow("real data/owner.json");
  });
});
