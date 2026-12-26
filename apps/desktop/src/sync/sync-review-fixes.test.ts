/** Regression tests for the 2026-12-26 review findings (prompt items 1-8). */
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import { MarkdownFileService } from "../markdown-file-service.js";
import { MAIN_REF, createHistorySnapshot, gitFs } from "../repository-local-history.js";
import { beginReceive } from "../repository-receive.js";
import { MemoryCredentialStore } from "./credential-store.js";
import type { FetchLike } from "./device-flow.js";
import { IsomorphicGitTransport } from "./git-transport.js";
import { loopbackTestEndpoints } from "./hosting-endpoints.js";
import { GitHubHostingProvider } from "./hosting-provider.js";
import { runSync, type SyncDeps, type SyncTrigger } from "./sync-orchestrator.js";
import { createSyncLogger } from "./sync-redaction.js";
import { SyncRemoteRegistry } from "./sync-remotes.js";
import { readMain } from "./sync-repository.js";
import { setupBackupDestination } from "./sync-setup.js";
import { TempDirs, bareHead, commitFromOtherDevice, makeHistoryRoot, writeFile } from "./sync-fixtures.test-helper.js";

const temp = new TempDirs();
let host: FakeGitHost;
let counter = 0;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-fix-host-") });
});
afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});
beforeEach(() => {
  host.controls.gitFault(null);
  host.controls.apiFault(null);
});

const uniqueId = () => `${(0xf1000000 + (counter += 1)).toString(16)}-2222-4222-8222-222222222222`;

async function makeDeps(): Promise<SyncDeps & { credentials: MemoryCredentialStore }> {
  const endpoints = loopbackTestEndpoints(host.url, host.clientId);
  const credentials = new MemoryCredentialStore();
  await credentials.save({ token: host.controls.issueToken(), accountId: String(host.userId), login: host.login, scope: "repo", createdAt: new Date().toISOString() });
  return {
    registry: new SyncRemoteRegistry(await temp.make("maginalia-fix-userdata-")),
    credentials,
    hosting: new GitHubHostingProvider(endpoints, fetch as unknown as FetchLike),
    transport: new IsomorphicGitTransport(endpoints),
    endpoints,
    logger: createSyncLogger(() => undefined),
  };
}

async function configured(kind: "project" | "shelf" = "project", send: "manual" | "every-10" | "on-close" = "every-10") {
  const deps = await makeDeps();
  const id = uniqueId();
  const root = await makeHistoryRoot(temp, kind, "修正", id);
  const outcome = await setupBackupDestination(root, deps, send);
  if (outcome.kind !== "created") throw new Error(`setup failed: ${JSON.stringify(outcome)}`);
  const loaded = await deps.credentials.load();
  if (loaded.status !== "ok") throw new Error("no token");
  return { deps, root, id, token: loaded.credential.token, bare: host.controls.repoPath(outcome.owner, outcome.repo), url: host.gitUrl(outcome.owner, outcome.repo), owner: outcome.owner, repo: outcome.repo };
}

const read = (root: string, path: string) => fs.readFile(join(root, ...path.split("/")), "utf8");

describe("1: a destination left half-made is finished on retry", () => {
  async function halfMade() {
    const deps = await makeDeps();
    const id = uniqueId();
    const root = await makeHistoryRoot(temp, "project", "途切れ", id);
    const offline: SyncDeps["hosting"] = Object.create(deps.hosting);
    let created = false;
    offline.createPrivateRepository = async (...args) => {
      const repository = await deps.hosting.createPrivateRepository(...args);
      created = true;
      return repository;
    };
    offline.getRepository = async (...args) => {
      if (created) throw new TypeError("fetch failed");
      return deps.hosting.getRepository(...args);
    };
    expect((await setupBackupDestination(root, { ...deps, hosting: offline })).kind).toBe("failed");
    return { deps, root, name: `maginalia-project-${id.slice(0, 8)}` };
  }

  it("takes up its own empty private repository", async () => {
    const { deps, root } = await halfMade();
    const before = host.controls.requests().filter((r) => r.method === "POST" && r.path === "/user/repos").length;
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome).toMatchObject({ kind: "created", sync: { state: { state: "SYNCED" } } });
    expect(host.controls.requests().filter((r) => r.method === "POST" && r.path === "/user/repos")).toHaveLength(before);
  });

  it("does not take up one with content", async () => {
    const { deps, root, name } = await halfMade();
    execFileSync("git", ["-C", root, "push", "-q", host.controls.repoPath(host.login, name), "main"]);
    expect((await setupBackupDestination(root, deps)).kind).toBe("existing-repository");
  });

  it("does not take up a public one", async () => {
    const { deps, root, name } = await halfMade();
    host.controls.setPrivate(host.login, name, false);
    expect((await setupBackupDestination(root, deps)).kind).toBe("existing-repository");
  });
});

describe("2: an interrupted receive finishes by itself", () => {
  async function behind() {
    const all = await configured();
    const from = await readMain(all.root);
    const to = await commitFromOtherDevice(temp, all.url, all.token, "notes/別端末.md", "別\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    return { ...all, from, to };
  }

  it.each(["journal only", "main moved", "file written"])("stopped after: %s", async (point) => {
    const { deps, root, from, to } = await behind();
    await beginReceive(root, from, to);
    if (point !== "journal only") await git.writeRef({ fs: gitFs(), dir: root, ref: MAIN_REF, value: to, force: true });
    if (point === "file written") await writeFile(root, "notes/別端末.md", "別\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect(await readMain(root)).toBe(to);
    expect(await read(root, "notes/別端末.md")).toBe("別\n");
    await expect(fs.lstat(join(root, ".git", "maginalia-receive.json"))).rejects.toThrow();
    expect((await createHistorySnapshot(root)).created).toBe(false);
  });

  it("keeps a file the person changed meanwhile, names it, and recovers once it is moved away", async () => {
    const { deps, root, from, to } = await behind();
    await beginReceive(root, from, to);
    await writeFile(root, "notes/別端末.md", "自分で書いた\n");
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "interrupted-receive" });
    expect(run.findings.map((finding) => finding.path)).toEqual(["notes/別端末.md"]);
    expect(await read(root, "notes/別端末.md")).toBe("自分で書いた\n");
    await fs.rename(join(root, "notes", "別端末.md"), join(root, "notes", "退避.md"));
    await runSync(root, deps, { trigger: "explicit" });
    expect(await read(root, "notes/別端末.md")).toBe("別\n");
    expect(await read(root, "notes/退避.md")).toBe("自分で書いた\n");
  });
});

describe("4: locks left by a dead process", () => {
  it("are reclaimed; another tool's lock is left alone", async () => {
    const { deps, root } = await configured();
    const dead = Number(execFileSync(process.execPath, ["-e", "console.log(process.pid)"]).toString());
    const lock = join(root, ".git", "maginalia-operation.lock");
    await fs.writeFile(lock, `${JSON.stringify({ token: "t", pid: dead, startedAt: new Date().toISOString(), operation: "sync" })}\n`);
    await writeFile(root, "n.md", "n\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
    await fs.writeFile(join(root, ".git", "index.lock"), "");
    await writeFile(root, "m.md", "m\n");
    await expect(createHistorySnapshot(root)).rejects.toBeTruthy();
    expect(await read(root, ".git/index.lock")).toBe("");
  });
});

describe("6: large or secret-looking files that are never recorded", () => {
  it("do not stop setup", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "shelf", "書架", uniqueId());
    await writeFile(root, "sources/big.pdf", Buffer.alloc(17 * 1024 * 1024, 1));
    const shelf = await setupBackupDestination(root, deps);
    expect(shelf).toMatchObject({ kind: "created" });

    const project = await makeHistoryRoot(temp, "project", "図版", uniqueId());
    await writeFile(project, "assets/big.png", Buffer.alloc(17 * 1024 * 1024, 1));
    await writeFile(project, "assets/auth-diagram.txt", "図\n");
    expect(await setupBackupDestination(project, deps)).toMatchObject({ kind: "created" });
  });
});

describe("7: secrets in other encodings and formats are not sent", () => {
  const key = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n";
  it.each([
    ["utf16", "memo.md", Buffer.from(`﻿${key}`, "utf16le")],
    ["pgp", "memo.md", Buffer.from("-----BEGIN PGP PRIVATE KEY BLOCK-----\n")],
    ["ppk by name", "server.ppk", Buffer.from("x\n")],
    ["ppk by content", "memo.md", Buffer.from("PuTTY-User-Key-File-3: ssh-ed25519\n")],
    ["token past 2 MiB", "long.md", Buffer.from(`${"a ".repeat(1_100_000)}ghu_abcdefghij1234567890\n`)],
  ])("%s", async (_name, path, bytes) => {
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    await writeFile(root, path, bytes);
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("NEEDS_REVIEW");
    expect(bareHead(bare)).toBe(before);
  });
});

describe("8: removing the offending file clears the block", () => {
  it("sends the folder as it is now, without the removed file anywhere in it", async () => {
    const { deps, root, bare } = await configured("shelf");
    await writeFile(root, "README", "x\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.reviewCause).toBe("excluded-content");
    expect(await read(root, "README")).toBe("x\n");
    await fs.rm(join(root, "README"));
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect(execFileSync("git", ["-C", bare, "log", "--all", "--name-only", "--format="]).toString().split("\n")).not.toContain("README");
    expect((await createHistorySnapshot(root)).created).toBe(false);
  });
});

describe("3: nothing is sent unless the person chose it", () => {
  const automatic: SyncTrigger[] = ["periodic", "project-open", "startup", "shutdown"];

  it("manual makes no request on any automatic trigger", async () => {
    const { deps, root } = await configured("project", "manual");
    await writeFile(root, "n.md", "n\n");
    const before = host.controls.requests().length;
    for (const trigger of automatic) expect((await runSync(root, deps, { trigger })).action).toBe("skipped");
    expect(host.controls.requests()).toHaveLength(before);
    expect((await runSync(root, deps, { trigger: "explicit" })).action).toBe("push");
  });

  it("on-close sends only at quit; an entry written before the setting is manual", async () => {
    const { deps, root, id } = await configured("project", "on-close");
    await writeFile(root, "n.md", "n\n");
    for (const trigger of ["periodic", "project-open", "startup"] as const) expect((await runSync(root, deps, { trigger })).action).toBe("skipped");
    expect((await runSync(root, deps, { trigger: "shutdown" })).action).toBe("push");
    const file = deps.registry.configurationPath;
    const stored = JSON.parse(await fs.readFile(file, "utf8")) as { remotes: Array<Record<string, unknown>> };
    for (const record of stored.remotes) delete record.send;
    await fs.writeFile(file, JSON.stringify(stored));
    const resolved = await deps.registry.resolveFolder(id, root);
    expect(resolved).toMatchObject({ kind: "registered" });
    expect((await runSync(root, deps, { trigger: "shutdown" })).action).toBe("skipped");
  });
});

describe("5: an open document follows a receive without ever being overwritten unseen", () => {
  it("moves its save baseline only for the text the editor shows", async () => {
    const root = await temp.make("maginalia-doc-");
    const file = join(root, "a.md");
    await fs.writeFile(file, "old\n");
    const service = new MarkdownFileService();
    const owner = {};
    const opened = await service.openForOwner(owner, file);
    if (opened.kind !== "opened") throw new Error("open failed");
    await fs.writeFile(file, "received\n");
    expect(await service.changedOnDiskForOwner(owner)).toEqual([opened.sessionId]);
    expect(await service.peekForOwner({}, opened.sessionId)).toBeNull();
    expect(await service.acceptForOwner(owner, opened.sessionId, "something else")).toBe(false);
    expect((await service.saveForOwner(owner, { sessionId: opened.sessionId, text: "mine" })).kind).toBe("conflict");
    expect(await service.acceptForOwner(owner, opened.sessionId, "received\n")).toBe(true);
    expect((await service.saveForOwner(owner, { sessionId: opened.sessionId, text: "next" })).kind).toBe("saved");
  });
});
