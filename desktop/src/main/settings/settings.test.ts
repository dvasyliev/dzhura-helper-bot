import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSettings, saveSettings } from "./index";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dzhura-settings-"));
  file = join(dir, "settings.json");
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
});
