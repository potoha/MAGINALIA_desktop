import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  CREDENTIAL_FILE_NAME,
  MemoryCredentialStore,
  SafeStorageCredentialStore,
  type EncryptionBackend,
  type SyncCredential,
} from "./credential-store.js";
import { SyncFailure, createSyncLogger, redactSecrets, toSyncFailure } from "./sync-redaction.js";

const TOKEN = "gho_16C7e42F292c6912E7710c838347Ae178B4a";
const credential: SyncCredential = {
  token: TOKEN,
  accountId: "424242",
  login: "maginalia-test",
  scope: "repo",
  createdAt: "2026-12-07T00:00:00.000Z",
};

/** Reversible fake OS encryption: XOR with a key; "rotating" the key simulates F21. */
function fakeBackend(available = true): EncryptionBackend & { key: number } {
  const backend = {
    key: 0x5a,
    isEncryptionAvailable: () => available,
    encryptString(text: string) {
      return Buffer.from(Buffer.from(text, "utf8").map((byte) => byte ^ backend.key));
    },
    decryptString(data: Buffer) {
      const text = Buffer.from(data.map((byte) => byte ^ backend.key)).toString("utf8");
      if (!text.startsWith("{")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
      return text;
    },
  };
  return backend;
}

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "maginalia-cred-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("SafeStorageCredentialStore (SYNC-14)", () => {
  it("round-trips a credential and never writes the token in plaintext", async () => {
    const dir = tempDir();
    const store = new SafeStorageCredentialStore(dir, fakeBackend());
    await store.save(credential);
    const bytes = readFileSync(join(dir, CREDENTIAL_FILE_NAME));
    expect(bytes.includes(Buffer.from(TOKEN))).toBe(false);
    expect(bytes.includes(Buffer.from("maginalia-test"))).toBe(false);
    expect(await store.load()).toEqual({ status: "ok", credential });
    expect(readdirSync(dir)).toEqual([CREDENTIAL_FILE_NAME]);
  });

  it("refuses to save when OS encryption is unavailable (F12) and writes nothing", async () => {
    const dir = tempDir();
    const store = new SafeStorageCredentialStore(dir, fakeBackend(false));
    expect(store.isAvailable()).toBe(false);
    await expect(store.save(credential)).rejects.toMatchObject({ code: "encryption-unavailable" });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses to save when the backend returns no ciphertext", async () => {
    const dir = tempDir();
    const backend = fakeBackend();
    backend.encryptString = () => Buffer.alloc(0);
    const store = new SafeStorageCredentialStore(dir, backend);
    await expect(store.save(credential)).rejects.toMatchObject({ code: "encryption-unavailable" });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("reports an undecryptable file as unreadable instead of throwing (F21)", async () => {
    const dir = tempDir();
    const backend = fakeBackend();
    const store = new SafeStorageCredentialStore(dir, backend);
    await store.save(credential);
    backend.key = 0x33; // OS key changed (user switch, profile migration)
    expect(await store.load()).toEqual({ status: "unreadable" });
  });

  it("reports garbage, wrong versions and extra fields as unreadable", async () => {
    const dir = tempDir();
    const backend = fakeBackend();
    const store = new SafeStorageCredentialStore(dir, backend);
    writeFileSync(join(dir, CREDENTIAL_FILE_NAME), Buffer.from([1, 2, 3]));
    expect(await store.load()).toEqual({ status: "unreadable" });
    writeFileSync(join(dir, CREDENTIAL_FILE_NAME), backend.encryptString(JSON.stringify({ version: 2, ...credential })));
    expect(await store.load()).toEqual({ status: "unreadable" });
    writeFileSync(join(dir, CREDENTIAL_FILE_NAME), backend.encryptString(JSON.stringify({ version: 1, ...credential, url: "x" })));
    expect(await store.load()).toEqual({ status: "unreadable" });
  });

  it("reports none when nothing is stored, and clear removes the file", async () => {
    const dir = tempDir();
    const store = new SafeStorageCredentialStore(dir, fakeBackend());
    expect(await store.load()).toEqual({ status: "none" });
    await store.save(credential);
    await store.clear();
    expect(await store.load()).toEqual({ status: "none" });
    await store.clear();
  });

  it("rejects malformed credentials before encrypting", async () => {
    const store = new SafeStorageCredentialStore(tempDir(), fakeBackend());
    await expect(store.save({ ...credential, token: "short" })).rejects.toBeInstanceOf(SyncFailure);
    await expect(store.save({ ...credential, accountId: "abc" })).rejects.toBeInstanceOf(SyncFailure);
  });
});

describe("MemoryCredentialStore", () => {
  it("behaves like the real store, including F12 and F21", async () => {
    const store = new MemoryCredentialStore();
    expect(await store.load()).toEqual({ status: "none" });
    await store.save(credential);
    expect(await store.load()).toEqual({ status: "ok", credential });
    store.simulateUnreadable();
    expect(await store.load()).toEqual({ status: "unreadable" });
    await store.clear();
    expect(await store.load()).toEqual({ status: "none" });
    await expect(new MemoryCredentialStore(false).save(credential)).rejects.toMatchObject({ code: "encryption-unavailable" });
  });
});

describe("redaction (SEC-04, SEC-05)", () => {
  const samples = [
    `fatal: Authentication failed for 'https://x-access-token:${TOKEN}@github.com/someone/maginalia-shelf-1234abcd.git/'`,
    `Authorization: token ${TOKEN}`,
    `authorization: Bearer ${TOKEN}`,
    `HttpError: HTTP Error: 401 Unauthorized ${TOKEN}`,
    `ghp_abcdefghijklmnopqrstuvwxyz0123456789 github_pat_11ABCDEFG0123456789_abcdefghijklmnop`,
    "failed at C:\\Users\\研究者\\Documents\\卒論\\project.magi",
    "failed at /home/someone/研究/卒論/manuscript.md",
    "\\\\server\\share\\shelf\\books",
  ];

  it("removes tokens, headers, URLs and absolute paths", () => {
    for (const sample of samples) {
      const out = redactSecrets(sample);
      expect(out).not.toContain(TOKEN);
      expect(out).not.toMatch(/gh[pousr]_[A-Za-z0-9]{8,}/);
      expect(out).not.toContain("github_pat_");
      expect(out).not.toContain("github.com");
      expect(out).not.toContain("研究者");
      expect(out).not.toContain("卒論");
      expect(out).not.toContain("share");
    }
  });

  it("removes caller-supplied literal secrets such as repo names", () => {
    expect(redactSecrets("pushing maginalia-project-1a2b3c4d now", ["maginalia-project-1a2b3c4d"])).toBe("pushing [redacted] now");
  });

  it("the logger keeps only event, code, numeric fields and a redacted note", () => {
    const lines: string[] = [];
    const logger = createSyncLogger((line) => lines.push(line), () => ["opaque-secret-value"]);
    logger.log({ event: "push.failed", code: "rejected", fields: { status: 403, retried: true }, note: `token ${TOKEN} opaque-secret-value` });
    logger.log({ event: "Bad Event With Spaces" });
    expect(lines[0]).toBe("[sync] push.failed code=rejected status=403 retried=true token [redacted] [redacted]");
    expect(lines[1]).toBe("[sync] invalid-event");
  });

  it("a throwing sink never breaks the caller", () => {
    const logger = createSyncLogger(() => {
      throw new Error("disk full");
    });
    expect(() => logger.log({ event: "x" })).not.toThrow();
  });

  it("toSyncFailure keeps only the code, never the original message", () => {
    const failure = toSyncFailure(new Error(`https://x:${TOKEN}@github.com/a/b.git`), "offline");
    expect(failure.code).toBe("offline");
    expect(failure.message).toBe("offline");
    expect(String(failure)).not.toContain(TOKEN);
    expect(JSON.stringify(failure)).not.toContain(TOKEN);
  });
});
