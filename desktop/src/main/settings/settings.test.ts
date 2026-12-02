import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as Fs from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSettings, saveSettings } from "./index";

const rename = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  rename.mockImplementation(fs.rename);
  return { ...fs, rename };
});

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dzhura-settings-"));
  file = join(dir, "settings.json");
  rename.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe("loadSettings", () => {
  it("with a corrupt file returns defaults", async () => {
    await writeFile(file, "{not json");
    expect(await loadSettings(file)).toEqual({ local: false });
  });

  it("with a file of the wrong shape returns defaults", async () => {
    await writeFile(file, JSON.stringify({ projectDir: 5, local: "yes" }));
    expect(await loadSettings(file)).toEqual({ local: false });
  });

  it("with no file returns defaults", async () => {
    expect(await loadSettings(file)).toEqual({ local: false });
  });

  it("returns what saveSettings wrote", async () => {
    await saveSettings(file, { projectDir: "/proj", local: true });
    expect(await loadSettings(file)).toEqual({
      projectDir: "/proj",
      local: true,
    });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      projectDir: "/proj",
      local: true,
    });
  });

  it("saveSettings writes a temp file and renames it, so a kill mid-write keeps the old settings", async () => {
    await saveSettings(file, { local: true });
    const [temp, target] = rename.mock.calls[0] as [string, string];
    expect(temp.startsWith(`${file}.`) && temp.endsWith(".tmp")).toBe(true);
    expect(target).toBe(file);
    expect(await readdir(dir)).toEqual(["settings.json"]);
  });

  it("two saves at once both land, each through its own temp file", async () => {
    await Promise.all([
      saveSettings(file, { local: true }),
      saveSettings(file, { local: false }),
    ]);
    expect(new Set(rename.mock.calls.map((c) => c[0])).size).toBe(2);
    expect(await readdir(dir)).toEqual(["settings.json"]);
    expect(await loadSettings(file)).toHaveProperty("local");
  });
});
