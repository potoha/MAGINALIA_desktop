import { promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import { MAIN_REF, createHistorySnapshot, gitFs } from "../repository-local-history.js";
import { MemoryCredentialStore } from "./credential-store.js";
import type { FetchLike } from "./device-flow.js";
import { IsomorphicGitTransport, type GitTransport } from "./git-transport.js";
import { loopbackTestEndpoints } from "./hosting-endpoints.js";
import { GitHubHostingProvider } from "./hosting-provider.js";
import { backupRepositoryName, ensureBackupGitignore, isExcludedPath, reviewCauseFor, scanOutgoing } from "./sync-data-boundary.js";
import { runSync, runSyncWithBudget, type SyncDeps } from "./sync-orchestrator.js";
import { SyncFailure, createSyncLogger } from "./sync-redaction.js";
import { SyncRemoteRegistry } from "./sync-remotes.js";
import { readMain } from "./sync-repository.js";
import { setupBackupDestination } from "./sync-setup.js";
import { FIXTURE_IDS, TempDirs, bareHead, commitFromOtherDevice, gitCli, makeHistoryRoot, writeFile } from "./sync-fixtures.test-helper.js";

const temp = new TempDirs();
let host: FakeGitHost;
const logs: string[] = [];
let idCounter = 0;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-host-") });
});

afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});

beforeEach(() => {
  host.controls.gitFault(null);
  host.controls.apiFault(null);
});

function uniqueId(): string {
  idCounter += 1;
  return `${idCounter.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;
}

async function makeDeps(overrides: Partial<SyncDeps> = {}): Promise<SyncDeps & { credentials: MemoryCredentialStore }> {
  const endpoints = loopbackTestEndpoints(host.url, host.clientId);
  const credentials = new MemoryCredentialStore();
  await credentials.save({
    token: host.controls.issueToken(),
    accountId: String(host.userId),
    login: host.login,
    scope: "repo",
    createdAt: new Date().toISOString(),
  });
  return {
    registry: new SyncRemoteRegistry(await temp.make("maginalia-userdata-")),
    credentials,
    hosting: new GitHubHostingProvider(endpoints, fetch as unknown as FetchLike),
    transport: new IsomorphicGitTransport(endpoints),
    endpoints,
    logger: createSyncLogger((line) => logs.push(line)),
    ...overrides,
  } as SyncDeps & { credentials: MemoryCredentialStore };
}

async function tokenOf(deps: { credentials: MemoryCredentialStore }): Promise<string> {
  const loaded = await deps.credentials.load();
  if (loaded.status !== "ok") throw new Error("no token");
  return loaded.credential.token;
}

/** A configured folder: set up and initially pushed. */
async function configured(kind: "project" | "shelf" | "workbench" = "project") {
  const deps = await makeDeps();
  const root = await makeHistoryRoot(temp, kind, "研究ノート", uniqueId());
  const outcome = await setupBackupDestination(root, deps, "every-10");
  if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
  return { deps, root, owner: outcome.owner, repo: outcome.repo, outcome, url: host.gitUrl(outcome.owner, outcome.repo), bare: host.controls.repoPath(outcome.owner, outcome.repo) };
}

describe("setup creates a private destination and sends the first backup (S5)", () => {
  it("creates maginalia-<kind>-<uuid8>, private, and pushes History (SYNC-04, SYNC-05, SYNC-06)", async () => {
    const { root, repo, outcome, bare, owner } = await configured();
    expect(repo).toMatch(/^maginalia-project-[0-9a-f]{8}$/);
    expect(host.controls.repoRecord(owner, repo)?.private).toBe(true);
    expect(host.controls.repoRecord(owner, repo)?.description).toBe("MAGINALIA backup");
    if (outcome.kind !== "created") throw new Error("x");
    expect(outcome.sync.state.state).toBe("SYNCED");
    expect(outcome.sync.action).toBe("initial-push");
    expect(outcome.deleteBranchOnMerge).toBe(true);
    expect(bareHead(bare)).toBe(await readMain(root));
    const ignore = await fs.readFile(join(root, ".gitignore"), "utf8");
    expect(ignore).toContain("assets/");
  });

  it("a folder without History yet (tutorial project) starts History and is backed up", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "はじめてのプロジェクト", uniqueId(), { withoutHistory: true });
    await expect(fs.lstat(join(root, ".git"))).rejects.toThrow();
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    expect(outcome.sync.state.state).toBe("SYNCED");
    const head = await readMain(root);
    expect(bareHead(host.controls.repoPath(outcome.owner, outcome.repo))).toBe(head);
    const files = await git.listFiles({ fs: gitFs(), dir: root, ref: head });
    expect(files).toContain(".gitignore");
    expect(files).toContain("project.magi");
    await expect(fs.lstat(join(root, "MAGINALIA-INCOMPLETE.txt"))).rejects.toThrow();
  });

  it("a folder left with the incomplete marker is not adopted", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "途中", uniqueId(), { withoutHistory: true });
    await fs.writeFile(join(root, "MAGINALIA-INCOMPLETE.txt"), "x\n", "utf8");
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome.kind).toBe("failed");
    await expect(fs.lstat(join(root, ".git"))).rejects.toThrow();
    expect(host.controls.requests().some((r) => r.method === "POST" && r.path === "/user/repos")).toBe(false);
  });

  it("files excluded from backup never enter the new History (SYNC-29)", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "図版あり", uniqueId(), { withoutHistory: true });
    await writeFile(root, "assets/scan.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    const files = await git.listFiles({ fs: gitFs(), dir: root, ref: await readMain(root) });
    expect(files.some((f) => f.startsWith("assets/"))).toBe(false);
  });

  it("excludes .maginalia/knowledge/ (originals and document.json) from new Project History", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "資料あり", uniqueId(), { withoutHistory: true });
    await writeFile(root, ".maginalia/knowledge/doc-1/original.pdf", Buffer.from("%PDF-1.4\n% dummy\n"));
    await writeFile(root, ".maginalia/knowledge/doc-1/document.json", JSON.stringify({ title: "取り込んだ論文", segments: [{ text: "本文全体" }] }));
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    const gitignore = await fs.readFile(join(root, ".gitignore"), "utf8");
    expect(gitignore).toContain(".maginalia/knowledge/");
    const files = await git.listFiles({ fs: gitFs(), dir: root, ref: await readMain(root) });
    expect(files.some((f) => f.startsWith(".maginalia/knowledge/"))).toBe(false);
    expect(isExcludedPath("project", ".maginalia/knowledge/doc-1/document.json")).toBe(true);
    expect(isExcludedPath("project", ".maginalia/knowledge/doc-1/original.pdf")).toBe(true);
  });

  it("blocks backup setup without rewriting History when .maginalia/knowledge/ is already tracked", async () => {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "既追跡資料", id);
    await fs.writeFile(join(root, ".gitignore"), "assets/\n.maginalia-local/\n", "utf8");
    await writeFile(root, ".maginalia/knowledge/doc-1/original.pdf", Buffer.from("%PDF-1.4\n% dummy\n"));
    await writeFile(root, ".maginalia/knowledge/doc-1/document.json", JSON.stringify({ title: "既追跡", segments: [{ text: "本文" }] }));
    await createHistorySnapshot(root);
    const headBefore = await readMain(root);
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome.kind).toBe("history-blocked");
    if (outcome.kind === "history-blocked") {
      expect(outcome.findings.map((f) => f.path)).toContain(".maginalia/knowledge/doc-1/document.json");
      expect(outcome.findings.map((f) => f.path)).toContain(".maginalia/knowledge/doc-1/original.pdf");
    }
    expect(host.controls.repoRecord(host.login, backupRepositoryName("project", id))).toBeNull();
    // Adding .gitignore in setup creates at most a forward snapshot, never rewrites earlier History.
    const log = await git.log({ fs: gitFs(), dir: root, ref: await readMain(root) });
    expect(log.some((entry) => entry.oid === headBefore)).toBe(true);
  });

  it("repo names carry no private words (SYNC-05)", () => {
    expect(backupRepositoryName("shelf", FIXTURE_IDS.shelf)).toBe("maginalia-shelf-7c9e6679");
    expect(backupRepositoryName("workbench", FIXTURE_IDS.workbench)).toBe("maginalia-workdesk-6ba7b810");
    expect(backupRepositoryName("project", FIXTURE_IDS.project, 2)).toBe("maginalia-project-550e8400-2");
  });

  it("offers an existing same-name repository (empty, another description) for re-linking instead of creating (SYNC-05)", async () => {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "x", id);
    host.controls.createRepo(host.login, backupRepositoryName("project", id));
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome).toMatchObject({ kind: "existing-repository", repo: backupRepositoryName("project", id) });
  });

  /** Deps whose hosting API goes through `alter`, which may rewrite a request's answer. */
  async function withApi(alter: (url: string, init: Parameters<FetchLike>[1], answer: () => ReturnType<FetchLike>) => ReturnType<FetchLike>) {
    const endpoints = loopbackTestEndpoints(host.url, host.clientId);
    const real = fetch as unknown as FetchLike;
    return makeDeps({ hosting: new GitHubHostingProvider(endpoints, (url, init) => alter(url, init, () => real(url, init))) });
  }

  it("asks for a private repository, and sends nothing when the answer says it is not (SYNC-04)", async () => {
    const asked: unknown[] = [];
    const deps = await withApi(async (url, init, answer) => {
      const response = await answer();
      if (init?.method !== "POST" || !url.endsWith("/user/repos")) return response;
      asked.push(JSON.parse(init.body ?? "{}").private);
      const body = JSON.stringify({ ...JSON.parse(await response.text()), private: false });
      return { status: response.status, headers: response.headers, text: async () => body };
    });
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "公開の応答", id);
    expect(await setupBackupDestination(root, deps)).toEqual({ kind: "failed", code: "repository-not-private" });
    expect(asked).toEqual([true]);
    expect(bareHead(host.controls.repoPath(host.login, backupRepositoryName("project", id)))).toBeNull();
    expect(await deps.registry.resolveFolder(id, root)).toEqual({ kind: "unregistered" });
  });

  it("adds -2 to -5 while the name is refused (422), then gives up (SYNC-05)", async () => {
    const names: string[] = [];
    let refusals = 2;
    const deps = await withApi(async (url, init, answer) => {
      if (init?.method !== "POST" || !url.endsWith("/user/repos")) return answer();
      names.push(JSON.parse(init.body ?? "{}").name);
      if (refusals <= 0) return answer();
      refusals -= 1;
      return { status: 422, headers: { get: () => null }, text: async () => "{}" };
    });
    const id = uniqueId();
    const base = backupRepositoryName("project", id);
    const outcome = await setupBackupDestination(await makeHistoryRoot(temp, "project", "衝突", id), deps);
    expect(outcome).toMatchObject({ kind: "created", repo: `${base}-3` });
    expect(names).toEqual([base, `${base}-2`, `${base}-3`]);

    names.length = 0;
    refusals = 99;
    const other = uniqueId();
    const otherBase = backupRepositoryName("project", other);
    expect(await setupBackupDestination(await makeHistoryRoot(temp, "project", "満杯", other), deps)).toEqual({ kind: "failed", code: "name-conflict" });
    expect(names).toEqual([otherBase, ...[2, 3, 4, 5].map((n) => `${otherBase}-${n}`)]);
  });

  it("still sets up when delete_branch_on_merge cannot be turned on (SYNC-06)", async () => {
    let patched = 0;
    const deps = await withApi(async (_url, init, answer) => {
      if (init?.method !== "PATCH") return answer();
      patched += 1;
      return { status: 500, headers: { get: () => null }, text: async () => "{}" };
    });
    const outcome = await setupBackupDestination(await makeHistoryRoot(temp, "project", "PATCH失敗", uniqueId()), deps);
    expect(outcome).toMatchObject({ kind: "created", deleteBranchOnMerge: false, sync: { state: { state: "SYNCED" } } });
    expect(patched).toBe(1);
  });

  it("stops before creating anything when History already holds originals (SYNC-31, F20)", async () => {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "shelf", "書架", id);
    await writeFile(root, "sources/scan-001.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    await createHistorySnapshot(root);
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome.kind).toBe("history-blocked");
    if (outcome.kind === "history-blocked") expect(outcome.findings.map((f) => f.path)).toContain("sources/scan-001.jpg");
    expect(host.controls.repoRecord(host.login, backupRepositoryName("shelf", id))).toBeNull();
  });

  it("a Shelf sends its database only: records yes; images, PDFs and other originals no (PO 2026-12-07)", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "shelf", "書架", uniqueId(), { withoutHistory: true });
    await writeFile(root, "books/isbn-1.json", JSON.stringify({ type: "book", version: "0.1", id: "isbn:1", title: "銀河鉄道の夜", cover: { sourceUrl: "https://example.com/c.jpg" } }));
    await writeFile(root, "annotations/ann-1.json", JSON.stringify({ type: "annotation", version: "0.1", id: "ann:1", source: "isbn:1", quote: "引用" }));
    await writeFile(root, "covers/isbn-1.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    await writeFile(root, "books/scan.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(root, "sources/book.pdf", "%PDF-1.4");
    await writeFile(root, "audio/talk.mp3", Buffer.from([0x49, 0x44, 0x33]));
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    const files = await git.listFiles({ fs: gitFs(), gitdir: host.controls.repoPath(outcome.owner, outcome.repo), ref: "main" });
    expect(files).toEqual(expect.arrayContaining(["books/isbn-1.json", "annotations/ann-1.json", "library.json", "shelf.magi", ".gitignore", "covers/README.md"]));
    expect(files.filter((f) => /\.(jpg|png|pdf|mp3)$/.test(f))).toEqual([]);
    expect(isExcludedPath("shelf", "notes/unknown.xyz")).toBe(true);
    expect(isExcludedPath("shelf", "books/b.yaml")).toBe(false);
  });

  it("a Shelf with an unknown non-data file stops for review instead of sending it", async () => {
    const { deps, root, bare } = await configured("shelf");
    const before = bareHead(bare);
    await writeFile(root, "books/raw.xyz", "binary-ish");
    const result = await runSync(root, deps, { trigger: "explicit" });
    expect(result.state.state).toBe("NEEDS_REVIEW");
    expect(result.findings?.map((f) => f.path)).toContain("books/raw.xyz");
    expect(bareHead(bare)).toBe(before);
  });

  it("a Workdesk never sends its child Projects (projects/ is ignored)", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "workbench", "Workdesk", uniqueId(), { withoutHistory: true });
    await writeFile(root, "notes/plan.md", "# 計画\n");
    await writeFile(root, "projects/卒論/manuscript.md", "# 卒論\n");
    await writeFile(root, "projects/卒論/project.magi", "version = 1\n");
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    expect(outcome.repo).toMatch(/^maginalia-workdesk-/);
    const files = await git.listFiles({ fs: gitFs(), gitdir: host.controls.repoPath(outcome.owner, outcome.repo), ref: "main" });
    expect(files).toContain("notes/plan.md");
    expect(files.some((f) => f.startsWith("projects/"))).toBe(false);
    expect(await fs.readFile(join(root, ".gitignore"), "utf8")).toContain("projects/");
  });

  it("a Workdesk whose child Project has its own History: the validated child is skipped via historyOptions", async () => {
    const root = await makeHistoryRoot(temp, "workbench", "Workdesk", uniqueId(), { withoutHistory: true });
    const child = await makeHistoryRoot(temp, "project", "卒論", uniqueId());
    await fs.cp(child, join(root, "projects", "卒論"), { recursive: true });
    const without = await setupBackupDestination(root, await makeDeps());
    expect(without.kind).toBe("failed");
    const deps = await makeDeps({ historyOptions: async () => ({ excludedDirectories: new Set(["projects/卒論"]) }) });
    const outcome = await setupBackupDestination(root, deps);
    if (outcome.kind !== "created") throw new Error(`setup failed: ${outcome.kind}`);
    const files = await git.listFiles({ fs: gitFs(), gitdir: host.controls.repoPath(outcome.owner, outcome.repo), ref: "main" });
    expect(files.some((f) => f.startsWith("projects/"))).toBe(false);
    await writeFile(root, "notes/追記.md", "追記\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
  });

  it("a ref left by an earlier build neither blocks a snapshot nor is sent (SYNC-20)", async () => {
    const { deps, root, bare } = await configured();
    const left = await git.resolveRef({ fs: gitFs(), dir: root, ref: "main" });
    await git.writeRef({ fs: gitFs(), dir: root, ref: "refs/maginalia/autosave", value: left });
    await writeFile(root, "manuscript.md", "# 下書き\n\n途中の文。\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
    expect(await git.listRefs({ fs: gitFs(), gitdir: bare, filepath: "refs" })).toEqual(["heads/main"]);
  });

  it("a fresh Shelf can be backed up: covers/README.md is allowed, images are not", async () => {
    const { root, bare } = await configured("shelf");
    expect(bareHead(bare)).toBe(await readMain(root));
    expect(isExcludedPath("shelf", "covers/README.md")).toBe(false);
    expect(isExcludedPath("shelf", "covers/a.png")).toBe(true);
    expect(isExcludedPath("shelf", "books/b1.json")).toBe(false);
    expect(isExcludedPath("workbench", "projects/p/manuscript.md")).toBe(true);
    expect(isExcludedPath("project", "assets/fig.webp")).toBe(true);
  });

  it(".gitignore defaults are appended once and existing lines are kept (SYNC-29)", async () => {
    const root = await temp.make("maginalia-ignore-");
    await fs.writeFile(join(root, ".gitignore"), "my-own-rule\n");
    expect(await ensureBackupGitignore(root, "shelf")).toBe(true);
    expect(await ensureBackupGitignore(root, "shelf")).toBe(false);
    const text = await fs.readFile(join(root, ".gitignore"), "utf8");
    expect(text.startsWith("my-own-rule\n")).toBe(true);
    expect(text.match(/^sources\/$/gm)?.length).toBe(1);
  });
});

describe("runSync follows the decision table (S8)", () => {
  it("equal: nothing to do, SYNCED", async () => {
    const { deps, root } = await configured();
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect(run.action).toBe("none");
  });

  it("saved but uncheckpointed changes are checkpointed and pushed (SYNC-21, SYNC-22)", async () => {
    const { deps, root, bare } = await configured();
    await writeFile(root, "notes/今日.md", "書いた\n");
    const run = await runSync(root, deps, { trigger: "periodic" });
    expect(run.action).toBe("push");
    expect(run.state.state).toBe("SYNCED");
    expect(bareHead(bare)).toBe(await readMain(root));
    const files = await git.listFiles({ fs: gitFs(), gitdir: bare, ref: MAIN_REF });
    expect(files).toContain("notes/今日.md");
  });

  it("behind: fast-forwards when the tree is clean (SYNC-28)", async () => {
    const { deps, root, url } = await configured();
    const remote = await commitFromOtherDevice(temp, url, await tokenOf(deps), "notes/別端末.md", "別\n");
    const run = await runSync(root, deps, { trigger: "project-open" });
    expect(run.action).toBe("fast-forward");
    expect(await readMain(root)).toBe(remote);
    expect(await fs.readFile(join(root, "notes", "別端末.md"), "utf8")).toBe("別\n");
  });

  it("behind on a background trigger (periodic/shutdown): never moves files under the editor", async () => {
    const { deps, root, url } = await configured();
    const before = await readMain(root);
    await commitFromOtherDevice(temp, url, await tokenOf(deps), "bg.md", "bg\n");
    for (const trigger of ["periodic", "shutdown"] as const) {
      const run = await runSync(root, deps, { trigger });
      expect(run.action).toBe("wait-for-save");
      expect(run.state.state).toBe("PENDING");
    }
    expect(await readMain(root)).toBe(before);
  });

  it("behind with unsaved edits in the editor: waits, changes nothing (SYNC-28)", async () => {
    const { deps, root, url } = await configured();
    const before = await readMain(root);
    await commitFromOtherDevice(temp, url, await tokenOf(deps), "x.md", "x\n");
    const run = await runSync(root, { ...deps, hasUnsavedEdits: () => true }, { trigger: "explicit" });
    expect(run.action).toBe("wait-for-save");
    expect(run.state.state).toBe("PENDING");
    expect(await readMain(root)).toBe(before);
  });

  it("diverged: keeps both histories, changes nothing, NEEDS_REVIEW (SYNC-26, SYNC-27, F4)", async () => {
    const { deps, root, url, bare } = await configured();
    const remote = await commitFromOtherDevice(temp, url, await tokenOf(deps), "remote.md", "r\n");
    await writeFile(root, "local.md", "l\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "diverged" });
    expect(bareHead(bare)).toBe(remote);
    expect(await fs.readFile(join(root, "local.md"), "utf8")).toBe("l\n");
    await expect(fs.access(join(root, "remote.md"))).rejects.toBeTruthy();
  });

  it("the remote moving between fetch and push is caught before pushing, and nothing is forced (EXT-02)", async () => {
    const { deps, root, url, bare } = await configured();
    const token = await tokenOf(deps);
    let moved: string | null = null;
    const racing: GitTransport = {
      ...deps.transport,
      fetchMain: async (r, t, s) => {
        const fetched = await deps.transport.fetchMain(r, t, s);
        if (!moved) moved = await commitFromOtherDevice(temp, url, token, "race.md", "race\n");
        return fetched;
      },
      remoteMain: (t, s) => deps.transport.remoteMain(t, s),
      pushMain: (r, t, s) => deps.transport.pushMain(r, t, s),
      cloneMain: (d, t, s) => deps.transport.cloneMain(d, t, s),
    };
    await writeFile(root, "mine.md", "m\n");
    const run = await runSync(root, { ...deps, transport: racing }, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "diverged" });
    expect(bareHead(bare)).toBe(moved);
  });

  it("offline, 503 and rate limit are PENDING; saving still works (SYNC-24, F1, F3, F17)", async () => {
    const { deps, root } = await configured();
    for (const fault of ["offline", "503"] as const) {
      host.controls.gitFault(fault);
      await writeFile(root, `notes/${fault}.md`, "x\n");
      const run = await runSync(root, deps, { trigger: "periodic" });
      expect(run.state.state).toBe("PENDING");
      // Local History still advanced (the checkpoint happened before the network).
      expect((await createHistorySnapshot(root)).created).toBe(false);
    }
    host.controls.gitFault(null);
    host.controls.apiFault("rate-limit");
    await writeFile(root, "notes/rl.md", "x\n");
    expect((await runSync(root, deps, { trigger: "periodic" })).state.state).toBe("PENDING");
    host.controls.apiFault(null);
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
  });

  it("401 is RECONNECT (SYNC-16, F2); unreadable credentials are RECONNECT (F21)", async () => {
    const { deps, root } = await configured();
    host.controls.gitFault("401");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("RECONNECT");
    host.controls.gitFault(null);
    deps.credentials.simulateUnreadable();
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("RECONNECT");
  });

  it("another account is NEEDS_REVIEW and nothing is sent (SYNC-16, F15)", async () => {
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    const loaded = await deps.credentials.load();
    if (loaded.status === "ok") await deps.credentials.save({ ...loaded.credential, accountId: "999" });
    await writeFile(root, "n.md", "n\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "account-mismatch" });
    expect(bareHead(bare)).toBe(before);
  });

  it("a repository made public is not pushed to (SYNC-04, F18, SEC-07)", async () => {
    const { deps, root, owner, repo, bare } = await configured();
    const before = bareHead(bare);
    host.controls.setPrivate(owner, repo, false);
    await writeFile(root, "n.md", "n\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "remote-public" });
    expect(bareHead(bare)).toBe(before);
    host.controls.setPrivate(owner, repo, true);
  });

  it("a deleted destination is NEEDS_REVIEW and is never re-created (SYNC-25, F5)", async () => {
    const { deps, root, owner, repo } = await configured();
    host.controls.forgetRepo(owner, repo);
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "remote-missing" });
    expect(host.controls.repoRecord(owner, repo)).toBeNull();
  });

  it("excluded content committed later blocks the push even without .gitignore (SYNC-30)", async () => {
    logs.length = 0;
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    await fs.writeFile(join(root, ".gitignore"), "", "utf8");
    await writeFile(root, "assets/figure.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "excluded-content" });
    expect(run.findings.map((finding) => finding.path)).toContain("assets/figure.png");
    expect(bareHead(bare)).toBe(before);
    expect(logs.join("\n")).not.toContain("figure");
  });

  it(".maginalia/knowledge/ committed later blocks the push even without .gitignore", async () => {
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    await fs.writeFile(join(root, ".gitignore"), "", "utf8");
    await writeFile(root, ".maginalia/knowledge/doc-1/document.json", JSON.stringify({ segments: [{ text: "読み取り本文" }] }));
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "excluded-content" });
    expect(run.findings.map((finding) => finding.path)).toContain(".maginalia/knowledge/doc-1/document.json");
    expect(bareHead(bare)).toBe(before);
  });

  it("a persistent push rejection never turns into a force push (SYNC-26, F6)", async () => {
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    host.controls.gitFault("reject-push");
    await writeFile(root, "n.md", "n\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("PENDING");
    expect(bareHead(bare)).toBe(before);
  });

  it("a push rejected once is fetched and decided again, then sent without force (SYNC-26)", async () => {
    const { deps, root, bare } = await configured();
    let fetches = 0;
    let pushes = 0;
    const once: GitTransport = {
      fetchMain: (r, t, s) => { fetches += 1; return deps.transport.fetchMain(r, t, s); },
      remoteMain: (t, s) => deps.transport.remoteMain(t, s),
      pushMain: (r, t, s) => {
        pushes += 1;
        return pushes === 1 ? Promise.reject(new SyncFailure("rejected")) : deps.transport.pushMain(r, t, s);
      },
      cloneMain: (d, t, s) => deps.transport.cloneMain(d, t, s),
    };
    await writeFile(root, "n.md", "n\n");
    const run = await runSync(root, { ...deps, transport: once }, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect([fetches, pushes]).toEqual([2, 2]);
    expect(bareHead(bare)).toBe(await readMain(root));
  });

  it("a secret in a file .gitignore leaves untracked is not read (SYNC-30)", async () => {
    const { deps, root } = await configured();
    await fs.appendFile(join(root, ".gitignore"), "private.txt\n");
    await writeFile(root, "private.txt", "ghp_1234567890abcdefghij1234567890\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
  });

  it.each([
    ["total size", { maxTotalBytes: 1024 }],
    ["file count", { maxFiles: 2 }],
  ])("the %s limit is NEEDS_REVIEW, not a retry, and blames no single file (SYNC-30)", async (_name, limits) => {
    const { deps, root } = await configured();
    for (const name of ["a.md", "b.md", "c.md"]) await writeFile(root, `notes/${name}`, "x".repeat(1024));
    const run = await runSync(root, { ...deps, historyOptions: async () => ({ limits }) }, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "file-too-large" });
    expect(run.findings).toEqual([]);
  });

  it.each([
    ["total size", { maxTotalBytes: 1024 }],
    ["file count", { maxFiles: 2 }],
  ])("setup over the %s limit creates nothing and blames no single file (SYNC-30)", async (_name, limits) => {
    const deps = await makeDeps({ historyOptions: async () => ({ limits }) });
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "上限の作成", id);
    for (const name of ["a.md", "b.md", "c.md"]) await writeFile(root, `notes/${name}`, "x".repeat(1024));
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome).toEqual({ kind: "checkpoint-blocked", cause: "file-too-large", findings: [] });
    expect(host.controls.repoRecord(host.login, backupRepositoryName("project", id))).toBeNull();
  });

  it("warns above 50 MiB and blocks above 100 MiB in what would be sent (SYNC-30)", async () => {
    const root = await makeHistoryRoot(temp, "project", "大きいファイル", uniqueId());
    const commit = async (name: string, mebibytes: number) => {
      await writeFile(root, name, Buffer.alloc(mebibytes * 1024 * 1024 + 1, "a "));
      await gitCli(["add", "--", name], root);
      await gitCli(["-c", "user.name=u", "-c", "user.email=u@e.invalid", "commit", "-q", "-m", name], root);
      return scanOutgoing(root, "project", await readMain(root), null);
    };
    const warned = await commit("large.bin", 50);
    expect(warned.blocked).toBe(false);
    expect(warned.warnings.map((finding) => finding.path)).toEqual(["large.bin"]);
    const blocked = await commit("huge.bin", 100);
    expect(blocked.findings).toMatchObject([{ kind: "too-large", path: "huge.bin" }]);
    expect(reviewCauseFor(blocked)).toBe("file-too-large");
  }, 120_000);

  it("originals that were removed again still stop the setup (SYNC-31)", async () => {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "shelf", "書架", id);
    await writeFile(root, "sources/scan-001.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    await createHistorySnapshot(root);
    await fs.rm(join(root, "sources", "scan-001.jpg"));
    await createHistorySnapshot(root);
    expect((await setupBackupDestination(root, deps)).kind).toBe("history-blocked");
    expect(host.controls.repoRecord(host.login, backupRepositoryName("shelf", id))).toBeNull();
  });

  it("a secret in the contents of an ordinary file, removed again, still stops the setup (SYNC-30, SYNC-31)", async () => {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "消した秘密", id);
    const commit = async (message: string) => {
      await gitCli(["add", "--all"], root);
      await gitCli(["-c", "user.name=u", "-c", "user.email=u@e.invalid", "commit", "-q", "-m", message], root);
    };
    await writeFile(root, "memo.md", "ghp_1234567890abcdefghij1234567890\n");
    await commit("add memo");
    await fs.rm(join(root, "memo.md"));
    await commit("remove memo");

    const report = await scanOutgoing(root, "project", await readMain(root), null);
    expect(report.findings).toMatchObject([{ kind: "secret", path: "memo.md" }]);
    expect(reviewCauseFor(report)).toBe("secret-detected");
    expect((await setupBackupDestination(root, deps)).kind).toBe("history-blocked");
    expect(host.controls.repoRecord(host.login, backupRepositoryName("project", id))).toBeNull();
  });

  it("unregistered folders are NOT_CONFIGURED; a copied folder is NEEDS_REVIEW with no remote (SYNC-03)", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "x", uniqueId());
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("NOT_CONFIGURED");

    const { deps: configuredDeps, root: original } = await configured();
    const copy = await temp.make("maginalia-copy-");
    await fs.cp(original, copy, { recursive: true });
    const run = await runSync(copy, configuredDeps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "remote-missing" });
  });

  it("a shutdown budget stops waiting and reports PENDING (F16)", async () => {
    const { deps, root } = await configured();
    const slow: GitTransport = {
      fetchMain: (r, t, s) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(deps.transport.fetchMain(r, t, s)), 5_000);
        s?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      }),
      remoteMain: (t, s) => deps.transport.remoteMain(t, s),
      pushMain: (r, t, s) => deps.transport.pushMain(r, t, s),
      cloneMain: (d, t, s) => deps.transport.cloneMain(d, t, s),
    };
    const started = Date.now();
    const run = await runSyncWithBudget(root, { ...deps, transport: slow }, "shutdown", 300);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(run.state.state).toBe("PENDING");
    expect(run.code).toBe("aborted");
  });

  it("logs never contain the token, the repo name or folder paths (SEC-04)", async () => {
    logs.length = 0;
    const { deps, root, repo } = await configured();
    host.controls.gitFault("401");
    await runSync(root, deps, { trigger: "explicit" });
    host.controls.gitFault(null);
    const token = await tokenOf(deps);
    const text = logs.join("\n");
    expect(text).not.toContain(token);
    expect(text).not.toContain(repo);
    expect(text).not.toContain(root);
  });
});
