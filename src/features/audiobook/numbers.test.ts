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
  it("checks each line against the one at its place", () => {
    const two = "Це довгий рядок, у якому є 5 слів і ще трохи.\nКоротко 7.";
    // the whole reply is long enough, but one line is cut short
    expect(
      acceptSpelled(two, "Це довгий\nКоротко сім і ще багато зайвих слів тут."),
    ).toBe(false);
    // two lines swapped
    expect(
      acceptSpelled(
        two,
        "Коротко сім.\nЦе довгий рядок, у якому є п'ять слів і ще трохи.",
      ),
    ).toBe(false);
    expect(
      acceptSpelled(
        two,
        "Це довгий рядок, у якому є п'ять слів і ще трохи.\nКоротко сім.",
      ),
    ).toBe(true);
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
    expect(run.mock.calls[0]?.[3]).toEqual({
      effort: "medium",
      timeoutMs: 5 * 60_000,
    });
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

  it("after a LimitError keeps the text of this and the later chapters, asks no more and warns once", async () => {
    const run = vi.fn().mockRejectedValue(new LimitError(new Date()));
    const list = ["001 A", "002 B", "003 C", "004 D", "005 E"].map((n) =>
      chapter("з 5 людей", n),
    );
    const out = await spellNumbers(list, dir, run);
    expectGaveUp(out, list, run);
  });

  it("asks no more chapters after a LimitError in a sequence", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce("з п'яти людей")
      .mockRejectedValue(new LimitError(new Date()));
    const list = Array.from({ length: 6 }, (_, i) =>
      chapter(`з ${i + 5} людей`, `00${i} X`),
    );
    const out = await spellNumbers(list, dir, run);
    expect(out[0]?.text).toBe("з п'яти людей");
    expect(out.slice(1).map((c) => c.text)).toEqual(
      list.slice(1).map((c) => c.text),
    );
    expect(run.mock.calls.length).toBeLessThan(6);
  });

  it("stops asking for the rest of the run when claude is not installed", async () => {
    const missing = Object.assign(new Error("spawn claude ENOENT"), {
      code: "ENOENT",
    });
    const run = vi.fn().mockRejectedValue(missing);
    const list = Array.from({ length: 8 }, (_, i) =>
      chapter("з 5 людей", `00${i} X`),
    );
    const out = await spellNumbers(list, dir, run);
    expectGaveUp(out, list, run);
  });

  const expectGaveUp = (
    out: { text: string }[],
    list: { text: string }[],
    run: { mock: { calls: unknown[] } },
  ) => {
    expect(out.map((c) => c.text)).toEqual(list.map((c) => c.text));
    expect(run.mock.calls.length).toBeLessThanOrEqual(3);
    expect(console.warn).toHaveBeenCalledOnce();
  };

  const WORDS = [
    "один",
    "два",
    "три",
    "чотири",
    "п'ять",
    "шість",
    "сім",
    "вісім",
  ];

  it("asks three chapters at a time and returns them in the book's order", async () => {
    let active = 0;
    let peak = 0;
    const run = vi.fn(async (_p: string, input: string) => {
      active++;
      peak = Math.max(peak, active);
      // the first chapters answer last
      const n = Number(/\d+/.exec(input)![0]);
      await new Promise((r) => setTimeout(r, (10 - n) * 3));
      active--;
      return `${WORDS[n - 1]!} осіб у кімнаті`;
    });
    const list = Array.from({ length: 8 }, (_, i) =>
      chapter(`${i + 1} осіб у кімнаті`, `00${i} X`),
    );
    const out = await spellNumbers(list, dir, run as never);
    expect(peak).toBe(3);
    expect(out.map((c) => c.text)).toEqual(
      WORDS.map((w) => `${w} осіб у кімнаті`),
    );
  });

  it("falls back to the rules for a chapter whose reply times out", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("claude did not answer in 300 s"))
      .mockResolvedValueOnce("з п'яти людей");
    const out = await spellNumbers(
      [chapter("з 5 людей", "001 A"), chapter("з 5 людей", "002 B")],
      dir,
      run,
    );
    expect(out.map((c) => c.text)).toEqual(["з 5 людей", "з п'яти людей"]);
    expect(console.warn).toHaveBeenCalledOnce();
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
