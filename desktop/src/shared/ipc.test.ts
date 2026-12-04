import { describe, expect, it } from "vitest";
import { toAppSchema, tokenSchema } from "./ipc";

describe("tokenSchema", () => {
  it("accepts a BotFather token", () => {
    expect(
      tokenSchema.safeParse("123456:ABCdef_ghi-JKLmnopQRSTuvwxyz0123456789")
        .success,
    ).toBe(true);
  });

  it.each([
    "",
    "abc",
    "123456:short",
    "x:ABCdef_ghi-JKLmnopQRSTuvwxyz0123456789",
  ])("rejects %j", (bad) =>
    expect(tokenSchema.safeParse(bad).success).toBe(false),
  );
});

describe("toAppSchema", () => {
  it("knows the pairing message", () => {
    expect(
      toAppSchema.safeParse({ type: "pairing", code: "abc" }).success,
    ).toBe(true);
    expect(toAppSchema.safeParse({ type: "pairing" }).success).toBe(false);
  });

  it("knows the paired message", () => {
    expect(toAppSchema.safeParse({ type: "paired" }).success).toBe(true);
  });
});
