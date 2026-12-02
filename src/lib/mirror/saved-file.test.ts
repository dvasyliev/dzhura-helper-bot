import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rename = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  rename.mockImplementation(fs.rename);
  return { ...fs, rename };
});

const { SavedFile } = await import("./saved-file.ts");

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "saved-file-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it("writes a temp file and renames it over the old one, so a kill mid-write never truncates it", async () => {
  const file = path.join(dir, "sub", "history.json");
  const saved = new SavedFile(file, () => [1, 2]);
  saved.save();
  await saved.flush();
  expect(rename).toHaveBeenCalledWith(`${file}.tmp`, file);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual([1, 2]);
  expect(await readdir(path.dirname(file))).toEqual(["history.json"]);
});
