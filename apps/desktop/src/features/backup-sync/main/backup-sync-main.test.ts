import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../../../test/fake-git-host.mjs";
import git from "isomorphic-git";
import { TempDirs, makeHistoryRoot, writeFile, bareHead, commitFromOtherDevice } from "../../../sync/sync-fixtures.test-helper";
import { createHistorySnapshot, gitFs } from "../../../repository-local-history";
import { ensureBackupGitignore } from "../../../sync/sync-data-boundary";
import { IsomorphicGitTransport } from "../../../sync/git-transport";
import { loopbackTestEndpoints } from "../../../sync/hosting-endpoints";
import { allSyncMessageStrings } from "../../../sync/sync-messages";
import { readMain } from "../../../sync/sync-repository";
import type { EncryptionBackend } from "../../../sync/credential-store";
import {
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_DISCONNECT_CHANNEL,
  BACKUP_RESTORE_CHANNEL,
  BACKUP_RESTORE_LIST_CHANNEL,
  BACKUP_SIGN_IN_BEGIN_CHANNEL,
  BACKUP_SIGN_IN_WAIT_CHANNEL,
  BACKUP_STATUS_CHANNEL,
  BACKUP_SYNC_NOW_CHANNEL,
  isBackupCreateRequest,
  isBackupNoteSavedRequest,
  isBackupProjectRequest,
  isBackupSyncNowRequest,
  type BackupActionResult,
  type BackupSignInBeginResult,
  type BackupSignInWaitResult,
  type BackupStatusView
} from "../shared/ipc-contract";
import { FAILURE_MESSAGES, registerBackupSyncMain, selectEndpoints } from "./backup-sync-main";

const temp = new TempDirs();
let host: FakeGitHost;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-host-") });
});

afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});

const backend: EncryptionBackend = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(Buffer.from(text, "utf8").map((b) => b ^ 0x21)),
  decryptString: (data) => Buffer.from(data.map((b) => b ^ 0x21)).toString("utf8")
};

function fakeIpc() {
  const handlers = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
  return {
    handlers,
    handle(channel: string, listener: (event: { sender: object }, ...args: unknown[]) => unknown) {
      if (handlers.has(channel)) throw new Error(`duplicate ${channel}`);
      handlers.set(channel, listener);
    },
    removeHandler(channel: string) { handlers.delete(channel); },
    invoke<T>(sender: object, channel: string, ...args: unknown[]): Promise<T> {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`missing ${channel}`);
      return Promise.resolve(handler({ sender }, ...args)) as Promise<T>;
    }
  };
}

describe("backup IPC end to end against the local test host", () => {
  it("sign-in, create destination, sync now, disconnect, restore list — with enums and fixed strings only (SYNC-12, SYNC-15, SYNC-17, SYNC-33)", async () => {
    const ipc = fakeIpc();
    const trusted = {};
    const untrusted = {};
    const userData = await temp.make("maginalia-userdata-");
    const root = await makeHistoryRoot(temp, "project", "IPC テスト", "abcdef10-2222-4333-8444-555555555555");
    const opened: string[] = [];
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async (url) => { opened.push(url); },
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async (_owner, projectId) => (projectId === "p1" ? { kind: "resolved", canonicalRoot: root } : { kind: "error" }),
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });

    // Untrusted senders get nothing.
    const refused = await ipc.invoke<BackupStatusView>(untrusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" });
    expect(refused.available).toBe(false);

    let status = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" });
    expect(status).toMatchObject({ available: true, connected: false, hasFolder: true, state: "NOT_CONFIGURED" });

    const begun = await ipc.invoke<BackupSignInBeginResult>(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    expect(begun.kind).toBe("started");
    expect(opened).toEqual([`${host.url}/login/device`]);
    host.controls.device("approved");
    const waited = await ipc.invoke<BackupSignInWaitResult>(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);
    expect(waited).toEqual({ kind: "connected", accountLogin: host.login, accountChanged: false });

    const created = await ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "p1", send: "manual" });
    expect(created.kind).toBe("done");
    expect(created.status?.state).toBe("SYNCED");

    await writeFile(root, "notes/追記.md", "追記\n");
    const recorded = await readMain(root);
    expect(await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" })).toMatchObject({ unsent: true });
    expect(await readMain(root)).toBe(recorded);
    const synced = await ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: "p1", unsaved: false });
    expect(synced.kind).toBe("done");
    expect(synced.message).toBe("この端末の変更を送りました。");
    const repo = "maginalia-project-abcdef10";
    expect(bareHead(host.controls.repoPath(host.login, repo))).toBe(await readMain(root));

    // Nothing the renderer receives contains the token, URL, repo name or the folder path.
    const everything = JSON.stringify([status, begun, waited, created, synced]);
    expect(everything).not.toContain("127.0.0.1");
    expect(everything).not.toContain(repo);
    expect(everything).not.toContain(root);
    expect(everything).not.toMatch(/gho_/);
    const stored = readFileSync(join(userData, "sync-credentials.bin"));
    expect(stored.toString("utf8")).not.toContain("gho_");

    const listed = await ipc.invoke<{ kind: string; candidates?: Array<{ label: string }> }>(trusted, BACKUP_RESTORE_LIST_CHANNEL);
    expect(listed.kind).toBe("listed");
    expect(listed.candidates?.map((c) => c.label)).toContain("プロジェクト（abcdef10）");

    const disconnected = await ipc.invoke<BackupActionResult>(trusted, BACKUP_DISCONNECT_CHANNEL);
    expect(disconnected.kind).toBe("done");
    expect(existsSync(join(userData, "sync-credentials.bin"))).toBe(false);
    status = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" });
    expect(status).toMatchObject({ connected: false, state: "RECONNECT" });
    const after = JSON.stringify([listed, disconnected]);
    expect(after).not.toContain("127.0.0.1");
    expect(after).not.toContain(repo);
    expect(after).not.toContain(root);
    expect(after).not.toMatch(/gho_/);
    // The remote repository is untouched by disconnecting (SYNC-17).
    expect(host.controls.repoRecord(host.login, repo)).not.toBeNull();

    registration.dispose();
    expect(ipc.handlers.size).toBe(0);
  });

  it("the Workdesk and the Shelf are backed up through the same channels, resolved in the main process", async () => {
    const ipc = fakeIpc();
    const trusted = {};
    const userData = await temp.make("maginalia-userdata-");
    const workdesk = await makeHistoryRoot(temp, "workbench", "Workdesk", "abcdef20-2222-4333-8444-555555555555", { withoutHistory: true });
    const shelf = await makeHistoryRoot(temp, "shelf", "書架", "abcdef30-2222-4333-8444-555555555555", { withoutHistory: true });
    await writeFile(workdesk, "projects/子/manuscript.md", "# 子\n");
    await writeFile(shelf, "books/b1.json", "{\"type\":\"book\",\"version\":\"0.1\",\"id\":\"isbn:1\"}\n");
    await writeFile(shelf, "covers/b1.jpg", Buffer.from([0xff, 0xd8, 0xff]));
    const reloaded: string[] = [];
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async () => ({ kind: "error" }),
      resolveFolderRoot: async (_owner, target) => (target === "workdesk" ? workdesk : shelf),
      afterFastForward: async (_owner, target) => { reloaded.push(target); },
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });
    await ipc.invoke(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    host.controls.device("approved");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);

    for (const target of ["workdesk", "shelf"] as const) {
      const status = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: null, target });
      expect(status).toMatchObject({ connected: true, hasFolder: true, state: "NOT_CONFIGURED" });
      const created = await ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target, send: "manual" });
      expect(created.kind).toBe("done");
      expect(created.status?.state).toBe("SYNCED");
      expect(JSON.stringify(created)).not.toContain(target === "workdesk" ? workdesk : shelf);
    }
    const workdeskFiles = await git.listFiles({ fs: gitFs(), gitdir: host.controls.repoPath(host.login, "maginalia-workdesk-abcdef20"), ref: "main" });
    expect(workdeskFiles.some((f) => f.startsWith("projects/"))).toBe(false);
    const shelfFiles = await git.listFiles({ fs: gitFs(), gitdir: host.controls.repoPath(host.login, "maginalia-shelf-abcdef30"), ref: "main" });
    expect(shelfFiles).toContain("books/b1.json");
    expect(shelfFiles).not.toContain("covers/b1.jpg");

    // Another device moves the Shelf forward; an explicit sync reads it and asks the Shelf service to reload.
    await commitFromOtherDevice(temp, host.gitUrl(host.login, "maginalia-shelf-abcdef30"), host.controls.issueToken(), "books/b2.json", "{\"type\":\"book\",\"version\":\"0.1\",\"id\":\"isbn:2\"}\n");
    const synced = await ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: null, unsaved: false, target: "shelf" });
    expect(synced.status?.state).toBe("SYNCED");
    expect(readFileSync(join(shelf, "books", "b2.json"), "utf8")).toContain("isbn:2");
    expect(reloaded).toContain("shelf");

    registration.dispose();
  });

  it("reloads documents and Shelf after completing an interrupted receive", async () => {
    const ipc = fakeIpc();
    const trusted = {};
    const userData = await temp.make("maginalia-userdata-");
    const shelf = await makeHistoryRoot(temp, "shelf", "書架復旧", "abcdef40-2222-4333-8444-555555555555");
    const reloaded: string[] = [];
    const checkedRoots: Array<string | undefined> = [];
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async () => ({ kind: "error" }),
      resolveFolderRoot: async (_owner, target) => (target === "shelf" ? shelf : null),
      afterFastForward: async (_owner, target) => { reloaded.push(target); },
      documents: {
        changedOnDisk: async (_owner, underRoot) => { checkedRoots.push(underRoot); return []; },
        peek: async () => null,
        accept: async () => false
      },
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });
    await ipc.invoke(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    host.controls.device("approved");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);
    await ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "shelf", send: "manual" });

    const { beginReceive } = await import("../../../repository-receive");
    const from = await readMain(shelf);
    const to = await commitFromOtherDevice(temp, host.gitUrl(host.login, "maginalia-shelf-abcdef40"), host.controls.issueToken(), "books/b3.json", "{\"type\":\"book\",\"version\":\"0.1\",\"id\":\"isbn:3\"}\n");
    await new IsomorphicGitTransport(loopbackTestEndpoints(host.url, host.clientId)).fetchMain(shelf, {
      url: host.gitUrl(host.login, "maginalia-shelf-abcdef40"),
      token: host.controls.issueToken()
    });
    await beginReceive(shelf, from, to);

    const synced = await ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: null, unsaved: false, target: "shelf" });
    expect(synced.status?.state).toBe("SYNCED");
    expect(readFileSync(join(shelf, "books", "b3.json"), "utf8")).toContain("isbn:3");
    expect(checkedRoots).toContain(shelf);
    expect(reloaded).toContain("shelf");
    registration.dispose();
  });

  it("the loopback test host is never used by a packaged build (SYNC-10, SEC-14)", () => {
    const env = { MAGINALIA_TEST_SYNC_HOST: "http://127.0.0.1:1234", MAGINALIA_TEST_SYNC_CLIENT_ID: "x" };
    expect(selectEndpoints(true, env).kind).toBe("github");
    expect(selectEndpoints(false, env).kind).toBe("loopback-test");
    expect(selectEndpoints(false, {}).kind).toBe("github");
  });

  it("explains why backup setup stopped safely and lists offending paths when History already holds .maginalia/knowledge/ (SYNC-30, SYNC-31)", async () => {
    const ipc = fakeIpc();
    const trusted = {};
    const userData = await temp.make("maginalia-userdata-");
    const root = await makeHistoryRoot(temp, "project", "既追跡資料UI", "abcdef50-2222-4333-8444-555555555555");
    await writeFile(root, ".gitignore", "assets/\n.maginalia-local/\n");
    await writeFile(root, ".maginalia/knowledge/doc-1/document.json", JSON.stringify({ segments: [{ text: "読み取り本文" }] }));
    await createHistorySnapshot(root);
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async (_owner, projectId) => (projectId === "p-knowledge" ? { kind: "resolved", canonicalRoot: root } : { kind: "error" }),
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });
    await ipc.invoke(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    host.controls.device("approved");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);
    const blocked = await ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "p-knowledge", send: "manual" });
    expect(blocked.kind).toBe("error");
    expect(blocked.message).toContain("取り込んだ資料");
    expect(blocked.message).toContain("履歴を書き換えずに");
    expect(blocked.status?.findings).toContain(".maginalia/knowledge/doc-1/document.json");
    registration.dispose();
  });
});

// Regression tests for .specify/bugs/sync-30-*.
describe("files that stop a send, through setup and Sync now (SYNC-30)", () => {
  const trusted = {};
  const registrations: Array<ReturnType<typeof registerBackupSyncMain>> = [];
  afterAll(() => { for (const registration of registrations) registration.dispose(); });

  /** A signed-in app whose open Project is `root`. */
  async function app(root: string, logged: string[] = []) {
    const ipc = fakeIpc();
    const userData = await temp.make("maginalia-userdata-");
    registrations.push(registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: root }),
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: (line) => { logged.push(line); }
    }));
    host.controls.device("pending");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    host.controls.device("approved");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);
    return {
      create: () => ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "p1", send: "manual" }),
      syncNow: () => ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: "p1", unsaved: false }),
      status: () => ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" })
    };
  }

  const shown = (result: BackupActionResult) => ({
    kind: result.kind, message: result.message, state: result.status?.state, findings: result.status?.findings
  });

  // Not a real credential: only the shape the secret rules look for.
  const FAKE_SECRET = "ghp_1234567890abcdefghij1234567890\n";

  it("Sync now names the file that holds a secret", async () => {
    const root = await makeHistoryRoot(temp, "project", "秘密の同期", "abcdef70-2222-4333-8444-555555555555");
    const t = await app(root);
    expect((await t.create()).status?.state).toBe("SYNCED");
    const sent = await readMain(root);
    await writeFile(root, "notes/メモ.md", FAKE_SECRET);
    const synced = await t.syncNow();
    expect(bareHead(host.controls.repoPath(host.login, "maginalia-project-abcdef70"))).toBe(sent);
    expect(shown(synced)).toMatchObject({ state: "NEEDS_REVIEW", findings: ["notes/メモ.md"] });
  }, 60_000);

  it("creating a destination names the file that holds a secret", async () => {
    const root = await makeHistoryRoot(temp, "project", "秘密の作成", "abcdef80-2222-4333-8444-555555555555", { withoutHistory: true });
    await writeFile(root, "notes/メモ.md", FAKE_SECRET);
    const created = await (await app(root)).create();
    expect(host.controls.repoRecord(host.login, "maginalia-project-abcdef80")).toBeNull();
    expect(shown(created)).toMatchObject({ kind: "error", findings: ["notes/メモ.md"] });
  }, 60_000);

  it("Sync now names a secret that another Git tool committed", async () => {
    const root = await makeHistoryRoot(temp, "project", "外のコミット", "abcdefe0-2222-4333-8444-555555555555");
    const t = await app(root);
    expect((await t.create()).status?.state).toBe("SYNCED");
    const sent = await readMain(root);
    await writeFile(root, "notes/メモ.md", FAKE_SECRET);
    await git.add({ fs: gitFs(), dir: root, filepath: "notes/メモ.md" });
    await git.commit({ fs: gitFs(), dir: root, message: "external", author: { name: "u", email: "u@e.invalid" } });
    const synced = await t.syncNow();
    expect(bareHead(host.controls.repoPath(host.login, "maginalia-project-abcdefe0"))).toBe(sent);
    expect(shown(synced)).toMatchObject({ state: "NEEDS_REVIEW", findings: ["notes/メモ.md"] });
  }, 60_000);

  it("the named path never reaches the log", async () => {
    const root = await makeHistoryRoot(temp, "project", "ログ", "abcdefc0-2222-4333-8444-555555555555");
    const logged: string[] = [];
    const consoleSpies = (["log", "info", "warn", "error", "debug"] as const)
      .map((method) => vi.spyOn(console, method).mockImplementation((...args) => { logged.push(inspect(args)); }));
    try {
      const t = await app(root, logged);
      await t.create();
      await writeFile(root, "notes/メモ.md", FAKE_SECRET);
      expect((await t.syncNow()).status?.findings).toEqual(["notes/メモ.md"]);
      expect(logged.join("\n")).toContain("checkpoint.blocked");
      expect(logged.join("\n")).not.toContain("メモ");
    } finally {
      for (const spy of consoleSpies) spy.mockRestore();
    }
  }, 60_000);

  it("creates nothing when History exists and .gitignore needs no new line", async () => {
    const root = await makeHistoryRoot(temp, "project", "追記なし", "abcdefd0-2222-4333-8444-555555555555");
    await ensureBackupGitignore(root, "project");
    await createHistorySnapshot(root);
    await writeFile(root, "資料/論文.pdf", Buffer.alloc(16 * 1024 * 1024 + 1, "a "));
    const t = await app(root);
    const created = await t.create();
    expect(host.controls.repoRecord(host.login, "maginalia-project-abcdefd0")).toBeNull();
    expect(shown(created)).toMatchObject({ kind: "error", state: "NOT_CONFIGURED", findings: ["資料/論文.pdf"] });
    expect(created.message).toContain("assets");
  }, 60_000);

  it("a file over the History limit of 16 MiB is sent, or is named as the cause", async () => {
    const root = await makeHistoryRoot(temp, "project", "16MiB", "abcdef90-2222-4333-8444-555555555555");
    const t = await app(root);
    expect((await t.create()).status?.state).toBe("SYNCED");
    await writeFile(root, "資料/論文.pdf", Buffer.alloc(16 * 1024 * 1024 + 1, "a "));
    const synced = shown(await t.syncNow());
    expect(synced.state === "SYNCED" || synced.findings?.includes("資料/論文.pdf"), JSON.stringify(synced)).toBe(true);
  }, 60_000);

  it("a file that stops the checkpoint is still counted as unsent", async () => {
    const root = await makeHistoryRoot(temp, "project", "未送信", "abcdefb0-2222-4333-8444-555555555555");
    const t = await app(root);
    expect((await t.create()).status?.state).toBe("SYNCED");
    await writeFile(root, "資料/論文.pdf", Buffer.alloc(16 * 1024 * 1024 + 1, "a "));
    await t.syncNow();
    // With `unsent: false` the footer reads "HH:MM 同期しました".
    const status = await t.status();
    expect(status.state === "SYNCED" || status.unsent, JSON.stringify({ state: status.state, unsent: status.unsent })).toBe(true);
  }, 60_000);

  it("a file over 100 MiB is NEEDS_REVIEW and is named", async () => {
    const root = await makeHistoryRoot(temp, "project", "100MiB", "abcdefa0-2222-4333-8444-555555555555");
    const t = await app(root);
    expect((await t.create()).status?.state).toBe("SYNCED");
    await writeFile(root, "資料/録音.wav", Buffer.alloc(100 * 1024 * 1024 + 1, "a "));
    expect(shown(await t.syncNow())).toMatchObject({ state: "NEEDS_REVIEW", findings: ["資料/録音.wav"] });
  }, 120_000);
});

describe("request validation (SYNC-15)", () => {
  it("accepts only the contract's fields", () => {
    expect(isBackupProjectRequest({ projectId: "p1" })).toBe(true);
    expect(isBackupProjectRequest({ projectId: null })).toBe(true);
    expect(isBackupProjectRequest({ projectId: "p1", path: "/x" })).toBe(false);
    expect(isBackupProjectRequest({ projectId: "../x" })).toBe(false);
    expect(isBackupProjectRequest({ projectId: null, target: "shelf" })).toBe(true);
    expect(isBackupProjectRequest({ projectId: null, target: "workdesk" })).toBe(true);
    expect(isBackupProjectRequest({ projectId: null, target: "/etc" })).toBe(false);
    expect(isBackupSyncNowRequest({ projectId: null, unsaved: false, target: "shelf" })).toBe(true);
    expect(isBackupSyncNowRequest({ projectId: "p1", unsaved: false })).toBe(true);
    expect(isBackupSyncNowRequest({ projectId: "p1" })).toBe(false);
    expect(isBackupCreateRequest({ projectId: null, send: "manual", target: "workdesk", includeProjects: true })).toBe(true);
    expect(isBackupCreateRequest({ projectId: "p1", send: "manual", includeProjects: true })).toBe(false);
    expect(isBackupCreateRequest({ projectId: null, send: "manual", target: "workdesk", includeProjects: 1 })).toBe(false);
    expect(isBackupNoteSavedRequest({ projectId: "p1", chars: 10, fileAddedOrRemoved: false })).toBe(true);
    expect(isBackupNoteSavedRequest({ projectId: "p1", chars: -1, fileAddedOrRemoved: false })).toBe(false);
  });
});

describe("sign-in that does not finish (SYNC-12)", () => {
  it("says in fixed words that the code expired or was refused", async () => {
    const ipc = fakeIpc();
    const trusted = {};
    const userData = await temp.make("maginalia-userdata-");
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async () => ({ kind: "error" }),
      isTrustedSender: () => true,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });
    for (const [mode, code] of [["expired", "device-flow-expired"], ["denied", "device-flow-denied"]] as const) {
      host.controls.device("pending");
      expect((await ipc.invoke<BackupSignInBeginResult>(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL)).kind).toBe("started");
      host.controls.device(mode);
      expect(await ipc.invoke<BackupSignInWaitResult>(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL)).toEqual({ kind: "error", message: FAILURE_MESSAGES[code] });
    }
    expect(FAILURE_MESSAGES["device-flow-expired"]).toContain("やり直してください");
    registration.dispose();
  }, 30_000);
});

describe("a restored Shelf without originals (SYNC-09)", () => {
  it("is reported as done, asking to link the originals again", async () => {
    const shelf = await makeHistoryRoot(temp, "shelf", "書架の復元", "abcdef60-2222-4333-8444-555555555555");
    const target = await temp.make("maginalia-restore-");
    const owner = {};
    /** One PC: its own settings, signed in to the same account. */
    const pc = async () => {
      const ipc = fakeIpc();
      const userData = await temp.make("maginalia-userdata-");
      const registration = registerBackupSyncMain({
        ipcMain: ipc,
        getUserDataPath: () => userData,
        safeStorage: backend,
        openExternal: async () => undefined,
        chooseEmptyFolder: async () => target,
        resolveProjectRoot: async () => ({ kind: "error" }),
        resolveFolderRoot: async (_owner, folder) => (folder === "shelf" ? shelf : null),
        isTrustedSender: () => true,
        isPackaged: false,
        env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
        log: () => undefined
      });
      host.controls.device("pending");
      await ipc.invoke(owner, BACKUP_SIGN_IN_BEGIN_CHANNEL);
      host.controls.device("approved");
      await ipc.invoke(owner, BACKUP_SIGN_IN_WAIT_CHANNEL);
      return { ipc, registration };
    };
    const first = await pc();
    await first.ipc.invoke(owner, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "shelf", send: "manual" });
    const second = await pc();
    const listed = await second.ipc.invoke<{ candidates: Array<{ index: number; label: string }> }>(owner, BACKUP_RESTORE_LIST_CHANNEL);
    const index = listed.candidates.find((candidate) => candidate.label === "書架（abcdef60）")!.index;
    const restored = await second.ipc.invoke<BackupActionResult>(owner, BACKUP_RESTORE_CHANNEL, { index });
    expect(restored.kind).toBe("done");
    expect(restored.message).toContain("原本を紐づけ直してください");
    first.registration.dispose();
    second.registration.dispose();
  }, 30_000);
});

describe("wording (SYNC-11, S9 acceptance)", () => {
  const forbidden = /github|git\b|commit|push|pull|branch|token|リポジトリ|コミット|プッシュ|ブランチ|トークン/i;
  // Codes a normal (non-setup) Sync run can surface through the status detail.
  const normalCodes = ["offline", "auth-required", "not-found", "rejected", "rate-limited", "server-error", "too-large", "lock-held", "credentials-unreadable", "invalid-response", "local-history", "aborted", "unknown"] as const;

  it("normal-UI strings contain no developer or hosting-service words", () => {
    for (const text of allSyncMessageStrings()) expect(text).not.toMatch(forbidden);
    for (const code of normalCodes) expect(FAILURE_MESSAGES[code]).not.toMatch(forbidden);
  });

  it("the renderer's status and command titles avoid those words outside setup", () => {
    const source = readFileSync(join(__dirname, "..", "renderer", "register.ts"), "utf8");
    const titles = [...source.matchAll(/title: "([^"]+)"/g)].map((match) => match[1]);
    for (const title of titles) expect(title).not.toMatch(forbidden);
  });
});
