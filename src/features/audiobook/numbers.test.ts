import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LimitError } from "../../lib/claude/claude.ts";
import type { Chapter } from "../../lib/book/tracks.ts";
import { StoppedError } from "../../lib/jobs/stop.ts";
import {
  acceptSpelled,
  needsSpelling,
  PREP_VERSION,
  spellNumbers,
} from "./numbers.ts";

const chapter = (text: string, name = "001 A"): Chapter => ({
  index: 1,
  name,
  title: name,
  text,
});

describe("needsSpelling", () => {
  it("is true for a digit or a sign, false for plain words", () => {
    expect(needsSpelling("з 5 людей")).toBe(true);
    expect(needsSpelling("50%")).toBe(true);
    expect(needsSpelling("№ї")).toBe(true);
    expect(needsSpelling("§")).toBe(true);
    expect(needsSpelling("просто слова")).toBe(false);
  });
});

describe("acceptSpelled", () => {
  const original = "Один рядок з 5 людей.\nДругий рядок.";
  it("accepts a full reply without digits and with the same lines", () => {
    expect(
      acceptSpelled(original, "Один рядок з п'яти людей.\nДругий рядок."),
    ).toBe(true);
  });
  it("rejects a reply that keeps a sign", () => {
    expect(acceptSpelled("п'ять відсотків", "п'ять % відсотків")).toBe(false);
  });
  it("rejects a digit, another line count or cut-short text", () => {
    expect(
      acceptSpelled(original, "Один рядок з 5 людей.\nДругий рядок."),
    ).toBe(false);
    expect(
      acceptSpelled(original, "Один рядок з п'яти людей. Другий рядок."),
    ).toBe(false);
    expect(acceptSpelled(original, "Один\nрядок")).toBe(false);
  });
});

describe("spellNumbers", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "numbers-"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("makes no call for a chapter without numbers", async () => {
    const run = vi.fn();
    const out = await spellNumbers([chapter("слова")], dir, run);
    expect(run).not.toHaveBeenCalled();
    expect(out[0]?.text).toBe("слова");
  });

  it("returns the accepted reply as the chapter text", async () => {
    const run = vi.fn().mockResolvedValue("з п'яти людей");
    const out = await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(out[0]?.text).toBe("з п'яти людей");
    expect(run.mock.calls[0]?.[3]).toEqual({ effort: "medium" });
  });

  it.each([
    ["a digit left", "з 5 людей"],
    ["another line count", "з п'яти\nлюдей"],
    ["much shorter text", "з п'яти"],
  ])("keeps the original and warns on %s", async (_, reply) => {
    const run = vi.fn().mockResolvedValue(reply);
    const out = await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(out[0]?.text).toBe("з 5 людей");
    expect(console.warn).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(dir, ".numbers"))).toBe(false);
  });

  it("keeps the original and warns when run throws an Error", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    const out = await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(out[0]?.text).toBe("з 5 людей");
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("rethrows a LimitError", async () => {
    const run = vi.fn().mockRejectedValue(new LimitError(new Date()));
    await expect(
      spellNumbers([chapter("з 5 людей")], dir, run),
    ).rejects.toBeInstanceOf(LimitError);
  });

  it("reads the cache the second time and ignores a broken cache file", async () => {
    const run = vi.fn().mockResolvedValue("з п'яти людей");
    await spellNumbers([chapter("з 5 людей")], dir, run);
    const out = await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(run).toHaveBeenCalledOnce();
    expect(out[0]?.text).toBe("з п'яти людей");
    fs.writeFileSync(path.join(dir, ".numbers", "001 A.json"), "{broken");
    await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("sends only the lines with numbers and splices the reply back", async () => {
    const run = vi.fn().mockResolvedValue("п'ять\nшість");
    const out = await spellNumbers(
      [chapter("Початок.\nз 5\nсередина\nще 6\n")],
      dir,
      run,
    );
    expect(run.mock.calls[0]?.[1]).toBe("з 5\nще 6");
    expect(out[0]?.text).toBe("Початок.\nп'ять\nсередина\nшість\n");
  });

  it("rethrows a StoppedError", async () => {
    const run = vi.fn().mockRejectedValue(new StoppedError());
    await expect(
      spellNumbers([chapter("з 5 людей")], dir, run),
    ).rejects.toBeInstanceOf(StoppedError);
  });

  it("ignores a cache file whose hash does not match", async () => {
    fs.mkdirSync(path.join(dir, ".numbers"));
    fs.writeFileSync(
      path.join(dir, ".numbers", "001 A.json"),
      JSON.stringify({ hash: "other", text: "чуже" }),
    );
    const run = vi.fn().mockResolvedValue("з п'яти людей");
    const out = await spellNumbers([chapter("з 5 людей")], dir, run);
    expect(run).toHaveBeenCalledOnce();
    expect(out[0]?.text).toBe("з п'яти людей");
  });

  describe("an already prepared chapter", () => {
    const record = (version: number) => {
      fs.writeFileSync(path.join(dir, "001 A.txt"), "готово");
      fs.writeFileSync(
        path.join(dir, "unsure.json"),
        JSON.stringify({ "001 A.txt": { version } }),
      );
    };
    it("is skipped without a call when its record has the current version", async () => {
      record(PREP_VERSION);
      const run = vi.fn();
      await spellNumbers([chapter("з 5 людей")], dir, run);
      expect(run).not.toHaveBeenCalled();
    });
    it.each([
      ["an older version", () => record(PREP_VERSION - 1)],
      ["no record", () => fs.writeFileSync(path.join(dir, "001 A.txt"), "x")],
      [
        "bad JSON",
        () => {
          fs.writeFileSync(path.join(dir, "001 A.txt"), "x");
          fs.writeFileSync(path.join(dir, "unsure.json"), "{bad");
        },
      ],
    ])("is not skipped with %s", async (_, setup) => {
      setup();
      const run = vi.fn().mockResolvedValue("з п'яти людей");
      await spellNumbers([chapter("з 5 людей")], dir, run);
      expect(run).toHaveBeenCalledOnce();
    });
  });
});

describe("PREP_VERSION", () => {
  it("equals the one in prepare.py", () => {
    const py = fs.readFileSync(
      path.join(
        import.meta.dirname,
        "../../dzhura_helper_bot/audiobook/uk/prepare.py",
      ),
      "utf8",
    );
    expect(Number(/^PREP_VERSION = (\d+)/m.exec(py)?.[1])).toBe(PREP_VERSION);
  });
});
