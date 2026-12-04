import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSecrets, type SafeStorage } from "./index";

const TOKEN = "123456:ABCdef_ghi-JKLmnopQRSTuvwxyz0123456789";

/** A reversible fake: "encrypted" is the text reversed, so it is never the plaintext. */
function fakeSafe(over: Partial<SafeStorage> = {}): SafeStorage {
  return {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (s: string) =>
      Buffer.from([...s].reverse().join("")),
    ),
    decryptStringAsync: vi.fn(async (b: Buffer) => ({
      result: [...b.toString()].reverse().join(""),
      shouldReEncrypt: false,
    })),
    ...over,
  };
}

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "secrets-"));
  file = join(dir, "token.bin");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("createSecrets", () => {
  it("returns the token it stored, and the file is not the plaintext", async () => {
    const secrets = createSecrets(file, fakeSafe());
    await secrets.set(TOKEN);
    expect(await secrets.get()).toBe(TOKEN);
    expect((await readFile(file)).toString()).not.toContain(TOKEN);
  });

  it("has nothing when the file is missing", async () => {
    expect(await createSecrets(file, fakeSafe()).get()).toBeUndefined();
  });

  it("without encryption, get is undefined and set rejects", async () => {
    const safe = fakeSafe({ isAsyncEncryptionAvailable: async () => false });
    await writeFile(file, "x");
    const secrets = createSecrets(file, safe);
    expect(await secrets.get()).toBeUndefined();
    await expect(secrets.set(TOKEN)).rejects.toThrow(/not available/);
    expect(await readFile(file, "utf8")).toBe("x");
  });

  it("when decrypting fails, get is undefined", async () => {
    await writeFile(file, "x");
    const safe = fakeSafe({
      decryptStringAsync: vi.fn(async () => {
        throw new Error("bad key");
      }),
    });
    expect(await createSecrets(file, safe).get()).toBeUndefined();
  });

  it("rewrites the file when the key asks for a re-encrypt", async () => {
    await writeFile(file, "old");
    const safe = fakeSafe({
      decryptStringAsync: vi.fn(async () => ({
        result: TOKEN,
        shouldReEncrypt: true,
      })),
    });
    expect(await createSecrets(file, safe).get()).toBe(TOKEN);
    expect(safe.encryptStringAsync).toHaveBeenCalledWith(TOKEN);
    expect(await readFile(file, "utf8")).not.toBe("old");
  });

  it("clear removes the file, also when there is none", async () => {
    const secrets = createSecrets(file, fakeSafe());
    await secrets.set(TOKEN);
    await secrets.clear();
    expect(await secrets.get()).toBeUndefined();
    await secrets.clear();
  });
});
