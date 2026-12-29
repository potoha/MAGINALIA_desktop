import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../../../test/fake-git-host.mjs";
import git from "isomorphic-git";
import { TempDirs, makeHistoryRoot, writeFile, bareHead, commitFromOtherDevice } from "../../../sync/sync-fixtures.test-helper";
import { createHistorySnapshot, gitFs } from "../../../repository-local-history";
import { IsomorphicGitTransport } from "../../../sync/git-transport";
import { loopbackTestEndpoints } from "../../../sync/hosting-endpoints";
import { allSyncMessageStrings } from "../../../sync/sync-messages";
import { readMain } from "../../../sync/sync-repository";
import type { EncryptionBackend } from "../../../sync/credential-store";
import {
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_DISCONNECT_CHANNEL,
  BACKUP_RESTORE_LIST_CHANNEL,
  BACKUP_SIGN_IN_BEGIN_CHANNEL,
  BACKUP_SIGN_IN_WAIT_CHANNEL,
  BACKUP_SET_INCLUDE_PROJECTS_CHANNEL,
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
  it("sign-in, create destination, sync now, disconnect, restore list — with enums and fixed strings only", async () => {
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
    const synced = await ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: "p1", unsaved: false });
    expect(synced.kind).toBe("done");
    expect(synced.message).toBe("この端末の変更を送りました。");
    const repo = "maginalia-project-abcdef10";
    expect(bareHead(host.controls.repoPath(host.login, repo))).toBe(await readMain(root));

    // Nothing the renderer receives contains the token, URL, repo name or the folder path.
    const everything = JSON.stringify([status, created, synced]);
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
    status = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "p1" });
    expect(status).toMatchObject({ connected: false, state: "RECONNECT" });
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

  it("backs up every child Project with the Workdesk when asked, each to its own destination", async () => {
    const ipc = fakeIpc();
    const sent: string[] = [];
    const trusted = { send: (channel: string) => { sent.push(channel); } };
    const userData = await temp.make("maginalia-userdata-");
    const workdesk = await makeHistoryRoot(temp, "workbench", "Workdesk", "abcdef60-2222-4333-8444-555555555555", { withoutHistory: true });
    const first = await makeHistoryRoot(temp, "project", "卒論", "abcdef61-2222-4333-8444-555555555555");
    const second = await makeHistoryRoot(temp, "project", "演習", "abcdef62-2222-4333-8444-555555555555", { withoutHistory: true });
    const later = await makeHistoryRoot(temp, "project", "あとから", "abcdef63-2222-4333-8444-555555555555");
    let projects: Array<{ title: string; root: string | null }> = [{ title: "卒論", root: first }, { title: "演習", root: second }];
    const registration = registerBackupSyncMain({
      ipcMain: ipc,
      getUserDataPath: () => userData,
      safeStorage: backend,
      openExternal: async () => undefined,
      chooseEmptyFolder: async () => null,
      resolveProjectRoot: async (_owner, id) => (id === "first" ? { kind: "resolved", canonicalRoot: first } : { kind: "error" }),
      resolveFolderRoot: async () => workdesk,
      listWorkdeskProjects: async () => projects,
      isTrustedSender: (sender) => sender === trusted,
      isPackaged: false,
      env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
      log: () => undefined
    });
    const record = (id: string) => host.controls.repoRecord(host.login, `maginalia-project-${id}`);
    const headOf = (id: string) => bareHead(host.controls.repoPath(host.login, `maginalia-project-${id}`));
    const syncNow = () => ipc.invoke<BackupActionResult>(trusted, BACKUP_SYNC_NOW_CHANNEL, { projectId: null, target: "workdesk", unsaved: false });
    const include = (value: boolean) => ipc.invoke<BackupActionResult>(trusted, BACKUP_SET_INCLUDE_PROJECTS_CHANNEL, { include: value });
    await ipc.invoke(trusted, BACKUP_SIGN_IN_BEGIN_CHANNEL);
    host.controls.device("approved");
    await ipc.invoke(trusted, BACKUP_SIGN_IN_WAIT_CHANNEL);
    expect((await include(true)).kind).toBe("error");

    // Without the choice, only the Workdesk is sent.
    const alone = await ipc.invoke<BackupActionResult>(trusted, BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "workdesk", send: "every-30" });
    expect(alone.status?.projects).toEqual({ include: false, total: 2, configured: 0, progress: null });
    await syncNow();
    expect(record("abcdef61")).toBeNull();

    // Choosing it sends nothing by itself; the next explicit sync does.
    expect((await include(true)).status?.projects?.include).toBe(true);
    expect(record("abcdef61")).toBeNull();
    const all = await syncNow();
    expect(all).toMatchObject({ kind: "done", message: "Workdesk と、中のプロジェクト 2 件をバックアップしました。" });
    expect(all.status?.projects).toEqual({ include: true, total: 2, configured: 2, progress: null });
    expect(record("abcdef61")?.private).toBe(true);
    expect(headOf("abcdef61")).toBe(await readMain(first));
    expect(headOf("abcdef62")).toBe(await readMain(second));
    const firstStatus = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: "first" });
    expect(firstStatus).toMatchObject({ state: "SYNCED", send: "every-30", projects: null });

    // Edits in one Project, one added later and one missing here: the rest still goes.
    await writeFile(first, "notes/追記.md", "追記\n");
    projects = [{ title: "行方不明", root: null }, ...projects, { title: "あとから", root: later }];
    const partial = await syncNow();
    expect(partial).toMatchObject({
      kind: "error",
      message: "中のプロジェクト 4 件のうち 1 件をバックアップできませんでした。",
      projectFailures: [{ title: "行方不明", message: "この端末でフォルダが見つかりません。" }]
    });
    expect(headOf("abcdef61")).toBe(await readMain(first));
    expect(headOf("abcdef63")).toBe(await readMain(later));
    expect(JSON.stringify(partial)).not.toContain(first);

    // The setting survives later syncs, and changing how it is sent.
    await ipc.invoke(trusted, "maginalia:backup:set-send", { projectId: null, target: "workdesk", send: "manual" });
    const kept = await ipc.invoke<BackupStatusView>(trusted, BACKUP_STATUS_CHANNEL, { projectId: null, target: "workdesk" });
    expect(kept).toMatchObject({ send: "manual", projects: { include: true } });

    // Offline: no Project is tried after the Workdesk failed.
    host.controls.apiFault("offline");
    host.controls.gitFault("offline");
    const offline = await syncNow();
    host.controls.apiFault(null);
    host.controls.gitFault(null);
    expect(offline.kind === "error" && offline.projectFailures?.length).toBe(4);

    // Turning it off keeps the Projects' own destinations.
    expect((await include(false)).status?.projects).toMatchObject({ include: false, configured: 3 });
    await writeFile(second, "notes/追記.md", "追記\n");
    const before = headOf("abcdef62");
    await syncNow();
    expect(headOf("abcdef62")).toBe(before);
    registration.dispose();
  });

  it("the loopback test host is never used by a packaged build (SEC-14)", () => {
    const env = { MAGINALIA_TEST_SYNC_HOST: "http://127.0.0.1:1234", MAGINALIA_TEST_SYNC_CLIENT_ID: "x" };
    expect(selectEndpoints(true, env).kind).toBe("github");
    expect(selectEndpoints(false, env).kind).toBe("loopback-test");
    expect(selectEndpoints(false, {}).kind).toBe("github");
  });

  it("explains why backup setup stopped safely and lists offending paths when History already holds .maginalia/knowledge/", async () => {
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

describe("request validation", () => {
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
