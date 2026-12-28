/**
 * Credential storage for backup / Sync (#65 S3: SYNC-14, SYNC-15, SEC-01, F12, F21).
 *
 * - Main process only. Nothing here is exposed to the renderer, sidecars or Mods.
 * - The token is stored only encrypted with the OS key (Electron `safeStorage`).
 *   When encryption is unavailable, saving is refused; there is no plaintext
 *   fallback.
 * - A credential file that cannot be decrypted or parsed is reported as
 *   `unreadable` (shown as "再接続が必要"); it never throws to the caller.
 * - Tests inject `MemoryCredentialStore`; the safeStorage implementation takes
 *   its encryption backend as an argument and never imports Electron itself.
 */

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";

import { SyncFailure } from "./sync-redaction.js";

export const CREDENTIAL_FILE_NAME = "sync-credentials.bin";
const CREDENTIAL_VERSION = 1;

export interface SyncCredential {
  readonly token: string;
  /** Numeric account id of the hosting service, as a decimal string. */
  readonly accountId: string;
  /** Display name of the account (shown on the setup screen only). */
  readonly login: string;
  readonly scope: string;
  readonly createdAt: string;
}

export type CredentialLoad =
  | { readonly status: "none" }
  | { readonly status: "ok"; readonly credential: SyncCredential }
  | { readonly status: "unreadable" };

export interface CredentialStore {
  /** False when the OS cannot encrypt; setup must not start. */
  isAvailable(): boolean;
  load(): Promise<CredentialLoad>;
  /** Throws SyncFailure("encryption-unavailable") instead of writing plaintext. */
  save(credential: SyncCredential): Promise<void>;
  /** Removes the stored credential (disconnect, or after an unreadable file). */
  clear(): Promise<void>;
}

/** The subset of Electron's `safeStorage` this module needs. */
export interface EncryptionBackend {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const TOKEN_SHAPE = /^[A-Za-z0-9_.-]{8,512}$/;
const ACCOUNT_ID_SHAPE = /^[0-9]{1,20}$/;

export function validateCredential(value: unknown): SyncCredential | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (keys !== "accountId,createdAt,login,scope,token") return null;
  const { token, accountId, login, scope, createdAt } = record;
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  if (typeof accountId !== "string" || !ACCOUNT_ID_SHAPE.test(accountId)) return null;
  if (typeof login !== "string" || login.length === 0 || login.length > 100) return null;
  if (typeof scope !== "string" || scope.length > 200) return null;
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) return null;
  return Object.freeze({ token, accountId, login, scope, createdAt });
}

export class MemoryCredentialStore implements CredentialStore {
  private credential: SyncCredential | null = null;
  private corrupt = false;

  constructor(private readonly available = true) {}

  isAvailable(): boolean {
    return this.available;
  }

  async load(): Promise<CredentialLoad> {
    if (this.corrupt) return { status: "unreadable" };
    if (!this.credential) return { status: "none" };
    return { status: "ok", credential: this.credential };
  }

  async save(credential: SyncCredential): Promise<void> {
    if (!this.available) throw new SyncFailure("encryption-unavailable");
    const valid = validateCredential({ ...credential });
    if (!valid) throw new SyncFailure("invalid-response");
    this.credential = valid;
    this.corrupt = false;
  }

  async clear(): Promise<void> {
    this.credential = null;
    this.corrupt = false;
  }

  /** Test hook: simulate a credential file the OS key can no longer decrypt (F21). */
  simulateUnreadable(): void {
    this.corrupt = true;
  }
}

/**
 * Stores one encrypted credential at `<directory>/sync-credentials.bin`.
 * `directory` is Electron `userData` in production and a temp dir in tests.
 */
export class SafeStorageCredentialStore implements CredentialStore {
  private readonly filePath: string;

  constructor(directory: string, private readonly backend: EncryptionBackend) {
    this.filePath = join(directory, CREDENTIAL_FILE_NAME);
  }

  isAvailable(): boolean {
    try {
      return this.backend.isEncryptionAvailable() === true;
    } catch {
      return false;
    }
  }

  async load(): Promise<CredentialLoad> {
    let encrypted: Buffer;
    try {
      encrypted = await fs.readFile(this.filePath);
    } catch (error) {
      if (isMissing(error)) return { status: "none" };
      return { status: "unreadable" };
    }
    if (!this.isAvailable()) return { status: "unreadable" };
    try {
      const parsed: unknown = JSON.parse(this.backend.decryptString(encrypted));
      if (typeof parsed !== "object" || parsed === null) return { status: "unreadable" };
      const { version, ...rest } = parsed as Record<string, unknown>;
      if (version !== CREDENTIAL_VERSION) return { status: "unreadable" };
      const credential = validateCredential(rest);
      return credential ? { status: "ok", credential } : { status: "unreadable" };
    } catch {
      return { status: "unreadable" };
    }
  }

  async save(credential: SyncCredential): Promise<void> {
    if (!this.isAvailable()) throw new SyncFailure("encryption-unavailable");
    const valid = validateCredential({ ...credential });
    if (!valid) throw new SyncFailure("invalid-response");
    let encrypted: Buffer;
    try {
      encrypted = this.backend.encryptString(JSON.stringify({ version: CREDENTIAL_VERSION, ...valid }));
    } catch {
      throw new SyncFailure("encryption-unavailable");
    }
    if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) {
      throw new SyncFailure("encryption-unavailable");
    }
    await fs.mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, encrypted, { mode: 0o600, flag: "wx" });
      await fs.rename(temporary, this.filePath);
    } catch {
      await fs.unlink(temporary).catch(() => undefined);
      throw new SyncFailure("unknown");
    }
  }

  async clear(): Promise<void> {
    try {
      await fs.unlink(this.filePath);
    } catch (error) {
      if (!isMissing(error)) throw new SyncFailure("unknown");
    }
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}
