/**
 * Stores the Notion integration secret encrypted with the OS (Electron safeStorage: DPAPI on Windows, Keychain
 * on macOS, libsecret on Linux) in userData/notion-secret.bin. Fail-closed: when the OS cannot encrypt (or Linux
 * would fall back to plain text) nothing is stored. The secret never leaves main.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  getSelectedStorageBackend?(): string;
}

export const NOTION_SECRET_FILE = "notion-secret.bin";

export class NotionTokenStore {
  private readonly file: string;

  public constructor(private readonly userData: string, private readonly safeStorage: SafeStorageLike) {
    this.file = path.join(userData, NOTION_SECRET_FILE);
  }

  public secureStorageAvailable(): boolean {
    try {
      if (!this.safeStorage.isEncryptionAvailable()) return false;
      // On Linux without a keyring Electron silently uses a hard-coded key; treat that as unavailable.
      return this.safeStorage.getSelectedStorageBackend?.() !== "basic_text";
    } catch {
      return false;
    }
  }

  public async has(): Promise<boolean> {
    return (await this.read()) !== null;
  }

  public async read(): Promise<string | null> {
    if (!this.secureStorageAvailable()) return null;
    let encrypted: Buffer;
    try { encrypted = await readFile(this.file); } catch { return null; }
    try {
      const token = this.safeStorage.decryptString(encrypted);
      return token === "" ? null : token;
    } catch {
      return null;
    }
  }

  /** Returns false (and stores nothing) when the OS cannot encrypt. */
  public async save(token: string): Promise<boolean> {
    if (!this.secureStorageAvailable()) return false;
    const encrypted = this.safeStorage.encryptString(token);
    await mkdir(this.userData, { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.file);
    return true;
  }

  public async clear(): Promise<void> {
    await rm(this.file, { force: true });
  }
}

/** Shape check only: Notion internal secrets start with `ntn_` (new) or `secret_` (old). */
export function looksLikeNotionSecret(value: string): boolean {
  return /^(ntn_|secret_)[A-Za-z0-9]{20,200}$/u.test(value);
}
