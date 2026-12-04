import { describe, expect, it } from "vitest";
import { createPairing } from "./pairing.ts";

describe("createPairing", () => {
  it("makes an 8-character code without 0, O, 1 and I", () => {
    for (let i = 0; i < 50; i++)
      expect(createPairing().code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it("accepts the right code once and never again", () => {
    const pairing = createPairing();
    const code = pairing.code;
    expect(pairing.attempt(code)).toBe(true);
    expect(pairing.attempt(code)).toBe(false);
  });

  it("counts wrong tries, also a guess of another length", () => {
    const pairing = createPairing();
    pairing.attempt("WRONG");
    pairing.attempt("WRONGWRONG");
    expect(pairing.wrong).toBe(2);
  });

  it("replaces the code after five wrong tries", () => {
    const pairing = createPairing();
    const old = pairing.code;
    for (let i = 0; i < 5; i++) expect(pairing.attempt("AAAAAAAA")).toBe(false);
    expect(pairing.wrong).toBe(0);
    expect(pairing.code).not.toBe(old);
    expect(pairing.attempt(old)).toBe(false);
    expect(pairing.attempt(pairing.code)).toBe(true);
  });
});
