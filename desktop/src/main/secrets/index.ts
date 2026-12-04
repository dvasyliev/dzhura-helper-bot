import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** The part of Electron's `safeStorage` the app uses: only the async API (the sync one is gone in Electron 46). */
export type SafeStorage = Pick<
  Electron.SafeStorage,
  "isAsyncEncryptionAvailable" | "encryptStringAsync" | "decryptStringAsync"
>;

export type Secrets = {
  /** The stored token; undefined when there is none, encryption is unavailable or the file cannot be decrypted. */
  get(): Promise<string | undefined>;
  /** Encrypts and stores the token; throws when encryption is unavailable (nothing is ever stored in plaintext). */
  set(token: string): Promise<void>;
  clear(): Promise<void>;
};

/** The token in `file`, encrypted by the OS keychain through `safe`: the file holds the encrypted bytes only. */
export function createSecrets(file: string, safe: SafeStorage): Secrets {
  async function write(token: string): Promise<void> {
    const bytes = await safe.encryptStringAsync(token);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { mode: 0o600 });
  }

  return {
    async get() {
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          console.warn("secrets: reading the token file failed");
        return undefined;
      }
      try {
        if (!(await safe.isAsyncEncryptionAvailable())) return undefined;
        const { result, shouldReEncrypt } =
          await safe.decryptStringAsync(bytes);
        if (shouldReEncrypt) {
          await write(result).catch(() =>
            console.warn("secrets: re-saving the token failed"),
          );
        }
        return result;
      } catch {
        // Never log the error: it could carry the text. The app asks for the token again.
        console.warn("secrets: the stored token could not be decrypted");
        return undefined;
      }
    },
    async set(token) {
      if (!(await safe.isAsyncEncryptionAvailable()))
        throw new Error("Encryption is not available: the token was not saved");
      await write(token);
    },
    async clear() {
      await rm(file, { force: true });
    },
  };
}
