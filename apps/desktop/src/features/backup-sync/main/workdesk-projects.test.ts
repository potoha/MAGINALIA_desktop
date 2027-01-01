import { existsSync, promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../../../test/fake-git-host.mjs";
import { createIdentity, templateFiles } from "@maginalia/repository-core";

import { gitFs, initializeExistingRepository, readIdentity } from "../../../repository-local-history";
import { beginReceive, recoverPendingReceive } from "../../../repository-receive";
import { IsomorphicGitTransport } from "../../../sync/git-transport";
import { loopbackTestEndpoints } from "../../../sync/hosting-endpoints";
import { TempDirs, bareHead, makeHistoryRoot, writeFile } from "../../../sync/sync-fixtures.test-helper";
import { readMain } from "../../../sync/sync-repository";
import { FileWorkdeskPathStore, WorkdeskService } from "../../../workdesk-service";
import {
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_FOLDER_OPENED_CHANNEL,
  BACKUP_RESTORE_CHANNEL,
  BACKUP_RESTORE_LIST_CHANNEL,
  BACKUP_SET_INCLUDE_PROJECTS_CHANNEL,
  BACKUP_SIGN_IN_BEGIN_CHANNEL,
  BACKUP_SIGN_IN_WAIT_CHANNEL,
  BACKUP_STATUS_CHANNEL,
  BACKUP_SYNC_NOW_CHANNEL,
  type BackupActionResult,
  type BackupRestoreListResult,
  type BackupStatusView
} from "../shared/ipc-contract";
import { registerBackupSyncMain } from "./backup-sync-main";

const temp = new TempDirs();
let host: FakeGitHost;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-host-") });
});
afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});

/** One PC: its own settings, Workdesk service and signed-in backup. Project "thesis" is 卒論, "home" the Workdesk's own screen, any other id 演習. */
async function makePc(folder: () => string) {
  const handlers = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
  const sender = {};
  const userData = await temp.make("maginalia-userdata-");
  const service = new WorkdeskService(new FileWorkdeskPathStore(join(userData, "workdesk.json")));
  const received: Array<string | undefined> = [];
  const registration = registerBackupSyncMain({
    ipcMain: { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: (channel) => { handlers.delete(channel); } },
    getUserDataPath: () => userData,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(Buffer.from(text, "utf8").map((b) => b ^ 0x21)),
      decryptString: (data) => Buffer.from(data.map((b) => b ^ 0x21)).toString("utf8")
    },
    openExternal: async () => undefined,
    chooseEmptyFolder: async () => folder(),
    resolveProjectRoot: async (_owner, id) => ({ kind: "resolved", canonicalRoot: id === "home" ? folder() : join(folder(), "projects", id === "thesis" ? "卒論" : "演習") }),
    resolveFolderRoot: async (_owner, target) => (target === "workdesk" ? folder() : null),
    workdeskZones: async (root, policy) => {
      const identity = await readIdentity(root);
      return policy === null
        ? { excludedDirectories: await service.historyExcludedChildDirectories(root, identity) }
        : service.historyChildZones(root, identity, policy);
    },
    recordIndependentProjects: (root, ids) => service.recordIndependentProjects(root, ids),
    documents: { changedOnDisk: async (_owner, root) => { received.push(root); return []; }, peek: async () => null, accept: async () => false },
    isTrustedSender: () => true,
    isPackaged: false,
    env: { MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
    log: () => undefined
  });
  const invoke = <T>(channel: string, value?: unknown) => Promise.resolve(handlers.get(channel)!({ sender }, value)) as Promise<T>;
  await invoke(BACKUP_SIGN_IN_BEGIN_CHANNEL);
  host.controls.device("approved");
  await invoke(BACKUP_SIGN_IN_WAIT_CHANNEL);
  return {
    service, registration, received, invoke,
    sync: (projectId: string | null = null) => invoke<BackupActionResult>(BACKUP_SYNC_NOW_CHANNEL, projectId ? { projectId, unsaved: false } : { projectId, target: "workdesk", unsaved: false }),
    status: (projectId: string | null = null) => invoke<BackupStatusView>(BACKUP_STATUS_CHANNEL, projectId ? { projectId } : { projectId, target: "workdesk" }),
    include: (include: boolean) => invoke<BackupActionResult>(BACKUP_SET_INCLUDE_PROJECTS_CHANNEL, { include })
  };
}

async function addChild(service: WorkdeskService, workdesk: string, folder: string, id: string, withoutHistory = false): Promise<void> {
  const made = await makeHistoryRoot(temp, "project", folder, id, { withoutHistory });
  const desk = await service.open(workdesk);
  for (const [name, text] of Object.entries(templateFiles(createIdentity("project", folder, id), { parentWorkdeskId: desk.identity.id }))) {
    await writeFile(made, name, text);
  }
  await fs.cp(made, join(workdesk, "projects", folder), { recursive: true });
  const child = await service.validateDirectChildProject(desk, join(workdesk, "projects", folder));
  await service.registerPortableProject(desk, child.projectIdentity);
  await service.registerProjectPath(desk, child);
}

describe("one Workdesk backup that holds its child Projects (SYNC-34)", () => {
  it("sends them together, restores them, and drops one that becomes independent without losing a file", async () => {
    const deskA = await makeHistoryRoot(temp, "workbench", "Workdesk", "bbcdef60-2222-4333-8444-555555555555", { withoutHistory: true });
    const deskB = await temp.make("maginalia-pc-b-");
    const a = await makePc(() => deskA);
    await addChild(a.service, deskA, "卒論", "bbcdef61-2222-4333-8444-555555555555");
    await addChild(a.service, deskA, "演習", "bbcdef62-2222-4333-8444-555555555555", true);
    await writeFile(deskA, "projects/卒論/notes/構想.md", "構想\n");
    await writeFile(deskA, "projects/卒論/assets/図.png", "png");
    await writeFile(deskA, "projects/演習/notes/消す.md", "あとで消す\n");
    await writeFile(deskA, "projects/私物/日記.txt", "Project ではない\n");
    await writeFile(deskA, "projects/卒論/.maginalia/knowledge/doc-1/original.pdf", "%PDF-1.4\n");
    await writeFile(deskA, "projects/卒論/.env", "TOKEN=ghp_1234567890abcdefghij1234567890\n");
    const bare = host.controls.repoPath(host.login, "maginalia-workdesk-bbcdef60");
    const sent = () => git.listFiles({ fs: gitFs(), gitdir: bare, ref: "main" });
    const at = (desk: string, path: string) => fs.readFile(join(desk, ...path.split("/")), "utf8");

    // One destination for everything; nothing outside a listed Project, no nested .git, no excluded material.
    const created = await a.invoke<BackupActionResult>(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "workdesk", send: "manual", includeProjects: true });
    expect(created).toMatchObject({ kind: "done", status: { state: "SYNCED", unsent: false, projects: { include: true, included: 2, independent: 0, outside: 0 } } });
    const first = await sent();
    expect(first).toEqual(expect.arrayContaining(["projects/卒論/manuscript.md", "projects/卒論/notes/構想.md", "projects/演習/notes/消す.md"]));
    expect(first.filter((path) => /\.git\/|assets\/|私物|\.maginalia\/knowledge\/|\.env$/u.test(path))).toEqual([]);
    expect(host.controls.repoRecord(host.login, "maginalia-project-bbcdef61")).toBeNull();

    // Seen from the Project, its backup is the Workdesk's; syncing there sends the Workdesk.
    await writeFile(deskA, "projects/卒論/manuscript.md", "# 卒論\n\n第一稿\n");
    expect(await a.status("thesis")).toMatchObject({ heldByWorkdesk: true, unsent: true });
    expect((await a.sync("thesis")).status).toMatchObject({ heldByWorkdesk: true, state: "SYNCED", unsent: false });

    // A second PC gets the Projects with the Workdesk, and can open them.
    const b = await makePc(() => deskB);
    const listed = await b.invoke<BackupRestoreListResult>(BACKUP_RESTORE_LIST_CHANNEL);
    const index = listed.kind === "listed" ? listed.candidates.find((c) => c.label === "Workdesk（bbcdef60）")!.index : -1;
    expect((await b.invoke<BackupActionResult>(BACKUP_RESTORE_CHANNEL, { index })).kind).toBe("done");
    expect(await at(deskB, "projects/卒論/manuscript.md")).toContain("第一稿");
    expect((await b.service.listRegisteredProjects(await b.service.open(deskB))).map((p) => p.available)).toEqual([true, true]);
    expect(await b.status()).toMatchObject({ projects: { include: true, included: 2 } });

    // Work on B (the Project gets local versions of its own there) comes back to A.
    await initializeExistingRepository(join(deskB, "projects", "卒論"));
    await writeFile(deskB, "projects/卒論/manuscript.md", "# 卒論\n\n第二稿\n");
    await fs.unlink(join(deskB, "projects", "演習", "notes", "消す.md"));
    expect((await b.sync()).kind).toBe("done");
    expect((await a.sync()).kind).toBe("done");
    expect(await at(deskA, "projects/卒論/manuscript.md")).toContain("第二稿");
    expect(existsSync(join(deskA, "projects", "演習", "notes", "消す.md"))).toBe(false);
    expect(a.received).toContain(deskA);

    // Its own destination: the Workdesk lets go of it by itself at the next sync.
    const past = bareHead(bare)!;
    const own = await a.invoke<BackupActionResult>(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "thesis", send: "manual" });
    expect(own.message).toContain("次に Workdesk を同期したときに外れます");
    expect(bareHead(host.controls.repoPath(host.login, "maginalia-project-bbcdef61"))).toBe(await readMain(join(deskA, "projects", "卒論")));
    expect(await a.status("thesis")).toMatchObject({ heldByWorkdesk: false, state: "SYNCED" });
    expect(await a.status()).toMatchObject({ unsent: true, projects: { included: 1, independent: 1 } });
    expect((await a.sync()).kind).toBe("done");
    expect((await sent()).filter((path) => path.startsWith("projects/")).every((path) => path.startsWith("projects/演習/"))).toBe(true);
    // Only the Project's UUID tells other PCs, and the earlier versions are left as they were.
    const note = await git.readBlob({ fs: gitFs(), gitdir: bare, oid: bareHead(bare)!, filepath: ".maginalia/workdesk-independent-projects.json" });
    expect(JSON.parse(Buffer.from(note.blob).toString("utf8"))).toEqual({ schemaVersion: 1, projects: ["bbcdef61-2222-4333-8444-555555555555"] });
    expect(await git.isDescendent({ fs: gitFs(), gitdir: bare, oid: bareHead(bare)!, ancestor: past, depth: -1 })).toBe(true);
    expect(await at(deskA, "projects/卒論/manuscript.md")).toContain("第二稿");

    // On B its files stay, and B does not put it back.
    expect((await b.sync()).kind).toBe("done");
    expect(await at(deskB, "projects/卒論/manuscript.md")).toContain("第二稿");
    await writeFile(deskB, "projects/卒論/manuscript.md", "# 卒論\n\nB の続き\n");
    expect(await b.status()).toMatchObject({ unsent: false, projects: { included: 1, independent: 1 } });
    expect(await b.status("thesis")).toMatchObject({ heldByWorkdesk: false, state: "NOT_CONFIGURED" });
    await writeFile(deskB, "memo.md", "メモ\n");
    expect((await b.sync()).kind).toBe("done");
    expect((await sent()).some((path) => path.startsWith("projects/卒論/"))).toBe(false);
    expect((await a.sync()).kind).toBe("done");

    // Turning the choice off removes them from the destination only.
    expect((await a.include(false)).kind).toBe("done");
    expect((await sent()).some((path) => path.startsWith("projects/"))).toBe(true);
    expect((await a.sync()).kind).toBe("done");
    expect((await sent()).some((path) => path.startsWith("projects/"))).toBe(false);
    expect(existsSync(join(deskA, "projects", "演習", "manuscript.md"))).toBe(true);

    // The same on B, even when receiving it was interrupted.
    const from = await readMain(deskB);
    const to = bareHead(bare)!;
    await new IsomorphicGitTransport(loopbackTestEndpoints(host.url, host.clientId)).fetchMain(deskB, { url: host.gitUrl(host.login, "maginalia-workdesk-bbcdef60"), token: host.controls.issueToken() });
    await beginReceive(deskB, from, to, { keepDepartedProjects: true });
    expect((await recoverPendingReceive(deskB)).blocked).toEqual([]);
    expect(existsSync(join(deskB, "projects", "演習", "manuscript.md"))).toBe(true);
    expect((await b.sync()).kind).toBe("done");
    expect(await at(deskB, "projects/卒論/manuscript.md")).toContain("B の続き");
    expect(await sent()).not.toContain("projects/演習/manuscript.md");
    a.registration.dispose();
    b.registration.dispose();
  }, 60_000);

  it("sends when another Project opens and at quit, even with the setting left at manual", async () => {
    const desk = await makeHistoryRoot(temp, "workbench", "Workdesk", "dbcdef60-2222-4333-8444-555555555555", { withoutHistory: true });
    const pc = await makePc(() => desk);
    await addChild(pc.service, desk, "卒論", "dbcdef61-2222-4333-8444-555555555555");
    await addChild(pc.service, desk, "演習", "dbcdef62-2222-4333-8444-555555555555");
    await pc.invoke(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "workdesk", send: "manual" });
    const bare = host.controls.repoPath(host.login, "maginalia-workdesk-dbcdef60");
    const idle = async () => { while (pc.registration.scheduler.isRunning(desk)) await new Promise((resolve) => setTimeout(resolve, 20)); };
    const open = async (projectId: string) => { await pc.invoke(BACKUP_FOLDER_OPENED_CHANNEL, { projectId }); await idle(); };
    const isSent = async () => bareHead(bare) === await readMain(desk) && !(await pc.status()).unsent;

    // Choice off: a switch sends nothing in manual mode, as before.
    const before = bareHead(bare);
    await writeFile(desk, "memo.md", "メモ\n");
    await open("seminar");
    expect(bareHead(bare)).toBe(before);

    await pc.include(true);
    await writeFile(desk, "projects/卒論/manuscript.md", "# 卒論\n\n切り替えの前\n");
    const beforeHome = bareHead(bare);
    await open("home");
    expect(bareHead(bare)).toBe(beforeHome);
    expect(await pc.status("home")).toMatchObject({ heldByWorkdesk: false, unsent: true, projects: { include: true } });
    await open("seminar");
    expect(await isSent()).toBe(true);
    const sent = bareHead(bare);
    await open("thesis");
    expect(bareHead(bare)).toBe(sent);

    // Offline: kept here, sent at the next switch.
    await writeFile(desk, "projects/卒論/manuscript.md", "# 卒論\n\n圏外\n");
    host.controls.apiFault("offline");
    host.controls.gitFault("offline");
    await open("seminar");
    host.controls.apiFault(null);
    host.controls.gitFault(null);
    expect(bareHead(bare)).toBe(sent);
    await open("thesis");
    expect(await isSent()).toBe(true);

    await writeFile(desk, "projects/卒論/manuscript.md", "# 卒論\n\n終了の前\n");
    await pc.registration.shutdown();
    expect(bareHead(bare)).not.toBe(sent);
    expect(await isSent()).toBe(true);
    pc.registration.dispose();
  }, 60_000);

  it("keeps a Project in the Workdesk until its own first backup has arrived", async () => {
    const desk = await makeHistoryRoot(temp, "workbench", "Workdesk", "cbcdef60-2222-4333-8444-555555555555", { withoutHistory: true });
    const pc = await makePc(() => desk);
    await addChild(pc.service, desk, "卒論", "cbcdef61-2222-4333-8444-555555555555");
    await pc.invoke(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: null, target: "workdesk", send: "manual", includeProjects: true });
    host.controls.gitFault("offline");
    await pc.invoke(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "thesis", send: "manual" });
    host.controls.gitFault(null);
    expect(await pc.status()).toMatchObject({ projects: { included: 1, independent: 0 } });
    // A Project without local versions of its own gets them when it becomes independent.
    await addChild(pc.service, desk, "演習", "cbcdef62-2222-4333-8444-555555555555", true);
    expect((await pc.sync()).kind).toBe("done");
    expect((await pc.invoke<BackupActionResult>(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId: "seminar", send: "manual" })).message).toContain("外れます");
    // Its title follows the manuscript's heading; changing that must not stop the Workdesk.
    await writeFile(desk, "projects/演習/manuscript.md", "# 別の題\n");
    expect((await pc.sync()).kind).toBe("done");
    expect(await pc.status()).toMatchObject({ unsent: false, projects: { included: 1, independent: 1 } });
    pc.registration.dispose();
  });
});
