import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load(owner: string) {
  vi.stubEnv("TELEGRAM_OWNER_ID", owner);
  vi.resetModules();
  return (await import("./config.ts")).config;
}

describe("TELEGRAM_OWNER_ID", () => {
  it("is a number when set, undefined when empty", async () => {
    expect((await load("123")).ownerId).toBe(123);
    expect((await load("")).ownerId).toBeUndefined();
  });

  it.each(["abc", "-5", "0", "1.5", "12x"])(
    "%s fails the config load, naming the variable",
    async (value) => {
      await expect(load(value)).rejects.toThrow("TELEGRAM_OWNER_ID");
    },
  );
});
