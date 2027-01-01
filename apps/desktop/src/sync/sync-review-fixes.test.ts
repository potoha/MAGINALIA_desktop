/** Regression tests for the 2026-12-26 review findings (prompt items 1-8). */
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import { MarkdownFileService } from "../markdown-file-service.js";
import { MAIN_REF, createHistorySnapshot, gitFs, inspectRepository, listLocalHistory } from "../repository-local-history.js";
import { applyReceive, beginReceive, recoverPendingReceive, writeDurableFile } from "../repository-receive.js";
import { containsSecretMarker } from "../secret-patterns.js";
import { MemoryCredentialStore } from "./credential-store.js";
import type { FetchLike } from "./device-flow.js";
import { IsomorphicGitTransport } from "./git-transport.js";
import { loopbackTestEndpoints } from "./hosting-endpoints.js";
import { GitHubHostingProvider } from "./hosting-provider.js";
import { scanOutgoing } from "./sync-data-boundary.js";
import { runSync, type SyncDeps, type SyncTrigger } from "./sync-orchestrator.js";
import { SyncFailure, createSyncLogger } from "./sync-redaction.js";
import { SyncRemoteRegistry } from "./sync-remotes.js";
import { fastForwardMain, readMain } from "./sync-repository.js";
import { setupBackupDestination } from "./sync-setup.js";
import { TempDirs, bareHead, commitFromOtherDevice, gitCli, makeHistoryRoot, writeFile } from "./sync-fixtures.test-helper.js";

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

describe("1: a destination left half-made is finished on retry (SYNC-05)", () => {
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

  it("does not take up one with content only on a non-main branch", async () => {
    const { deps, root, name } = await halfMade();
    execFileSync("git", ["-C", root, "push", "-q", host.controls.repoPath(host.login, name), "main:refs/heads/master"]);
    expect((await setupBackupDestination(root, deps)).kind).toBe("existing-repository");
  });

  it("does not take up a public one", async () => {
    const { deps, root, name } = await halfMade();
    host.controls.setPrivate(host.login, name, false);
    expect((await setupBackupDestination(root, deps)).kind).toBe("existing-repository");
  });

  it("recovers from an empty .git left by an interrupted init", async () => {
    const deps = await makeDeps();
    const root = await makeHistoryRoot(temp, "project", "途中init", uniqueId(), { withoutHistory: true });
    await git.init({ fs: gitFs(), dir: root, defaultBranch: "main" });
    const outcome = await setupBackupDestination(root, deps);
    expect(outcome).toMatchObject({ kind: "created", sync: { state: { state: "SYNCED" } } });
  });
});

describe("2: an interrupted receive finishes by itself (SYNC-28)", () => {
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
    expect(run.recoveredReceive).toBe(true);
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

  it("writes nothing when one file is neither version, and a History operation finishes it afterwards", async () => {
    const all = await behind();
    const to = await commitFromOtherDevice(temp, all.url, all.token, "notes/二つ目.md", "二\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    await beginReceive(all.root, all.from, to);
    await writeFile(all.root, "notes/別端末.md", "自分で書いた\n");
    await expect(createHistorySnapshot(all.root)).rejects.toMatchObject({ code: "receive-blocked" });
    expect(await readMain(all.root)).toBe(all.from);
    await expect(fs.lstat(join(all.root, "notes", "二つ目.md"))).rejects.toThrow();

    await fs.rm(join(all.root, "notes", "別端末.md"));
    await createHistorySnapshot(all.root);
    expect(await readMain(all.root)).toBe(to);
    expect(await read(all.root, "notes/二つ目.md")).toBe("二\n");
  });

  it("clears the journal without touching post-receive edits, reverts, or deletes when main and index already match to", async () => {
    const all = await configured("project", "manual");
    const original = await read(all.root, "manuscript.md");
    const from = await readMain(all.root);
    const to = await commitFromOtherDevice(temp, all.url, all.token, "manuscript.md", "受け取った本文\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });

    await beginReceive(all.root, from, to);
    expect(await applyReceive(all.root, from, to)).toEqual([]);

    // Post-receive edit is not flagged as interrupted-receive.
    await writeFile(all.root, "manuscript.md", "受け取り後の編集\n");
    const edited = await runSync(all.root, all.deps, { trigger: "explicit" });
    expect(edited.state.reviewCause).toBeNull();
    expect(await read(all.root, "manuscript.md")).toBe("受け取り後の編集\n");

    // Post-receive revert to `from` is not silently overwritten back to `to`.
    const to2 = await commitFromOtherDevice(temp, all.url, all.token, "manuscript.md", "さらに新しい本文\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    await beginReceive(all.root, await readMain(all.root), to2);
    expect(await applyReceive(all.root, await readMain(all.root), to2)).toEqual([]);
    await writeFile(all.root, "manuscript.md", original);
    await createHistorySnapshot(all.root);
    expect(await read(all.root, "manuscript.md")).toBe(original);

    // Post-receive delete is not silently recreated.
    const to3 = await commitFromOtherDevice(temp, all.url, all.token, "manuscript.md", "三つ目の本文\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    await beginReceive(all.root, await readMain(all.root), to3);
    expect(await applyReceive(all.root, await readMain(all.root), to3)).toEqual([]);
    await fs.unlink(join(all.root, "manuscript.md"));
    await createHistorySnapshot(all.root);
    await expect(fs.lstat(join(all.root, "manuscript.md"))).rejects.toThrow();
  });

  it("handles clean dir-to-file replacement and blocks untracked children or parent file collisions", async () => {
    const all = await configured("project", "manual");
    await writeFile(all.root, "notes/a.md", "a\n");
    await createHistorySnapshot(all.root);
    await runSync(all.root, all.deps, { trigger: "explicit" });
    const from = await readMain(all.root);
    const other = await temp.make("maginalia-dirfile-");
    const header = `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${all.token}`).toString("base64")}`;
    await gitCli(["-c", header, "clone", "-q", all.url, other]);
    await fs.rm(join(other, "notes"), { recursive: true, force: true });
    await writeFile(other, "notes", "now a file\n");
    await gitCli(["add", "-A"], other);
    await gitCli(["-c", "user.name=o", "-c", "user.email=o@example.invalid", "commit", "-q", "-m", "dir-to-file"], other);
    await gitCli(["-c", header, "push", "-q", "origin", "main"], other);
    const to = await gitCli(["rev-parse", "HEAD"], other);
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });

    // Untracked file inside directory blocks recovery without deleting tracked notes/a.md.
    await beginReceive(all.root, from, to);
    await writeFile(all.root, "notes/untracked.md", "keep\n");
    const blocked = await recoverPendingReceive(all.root);
    expect(blocked.blocked).toEqual(["notes/untracked.md"]);
    expect(await read(all.root, "notes/a.md")).toBe("a\n");

    // Once the untracked file is moved away, clean fastForwardMain replaces dir with file.
    await fs.rm(join(all.root, "notes/untracked.md"));
    await fs.rm(join(all.root, ".git", "maginalia-receive.json"));
    expect(await fastForwardMain(all.root, from, to)).toBe(true);
    expect(await read(all.root, "notes")).toBe("now a file\n");

    // Untracked regular file at parent path blocks instead of throwing EEXIST.
    const from2 = await readMain(all.root);
    const to2 = await commitFromOtherDevice(temp, all.url, all.token, "sub/new.md", "hi\n");
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    await beginReceive(all.root, from2, to2);
    await writeFile(all.root, "sub", "my file\n");
    const parentBlocked = await recoverPendingReceive(all.root);
    expect(parentBlocked.blocked).toEqual(["sub"]);
    expect(await read(all.root, "sub")).toBe("my file\n");
  });

  it("allows case-only rename with content edit when old and new paths reference the same file", async () => {
    const all = await configured("project", "manual");
    await writeFile(all.root, "Chapter1.md", "old body\n");
    await createHistorySnapshot(all.root);
    await runSync(all.root, all.deps, { trigger: "explicit" });
    const from = await readMain(all.root);
    const other = await temp.make("maginalia-case-");
    const header = `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${all.token}`).toString("base64")}`;
    await gitCli(["-c", header, "clone", "-q", all.url, other]);
    await gitCli(["mv", "Chapter1.md", "chapter1.tmp"], other);
    await gitCli(["mv", "chapter1.tmp", "chapter1.md"], other);
    await writeFile(other, "chapter1.md", "edited body\n");
    await gitCli(["add", "-A"], other);
    await gitCli(["-c", "user.name=o", "-c", "user.email=o@example.invalid", "commit", "-q", "-m", "case-rename"], other);
    await gitCli(["-c", header, "push", "-q", "origin", "main"], other);
    const to = await gitCli(["rev-parse", "HEAD"], other);
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });

    // Simulate case-insensitive filesystem alias via hardlink (same dev/ino).
    if (!(await fs.lstat(join(all.root, "chapter1.md")).then(() => true, () => false))) {
      await fs.link(join(all.root, "Chapter1.md"), join(all.root, "chapter1.md"));
    }
    expect(await applyReceive(all.root, from, to)).toEqual([]);
    expect(await read(all.root, "chapter1.md")).toBe("edited body\n");
  });

  it("recovers project.magi after the user moves the conflicting marker aside", async () => {
    const all = await configured("project", "manual");
    const magiOrig = await read(all.root, "project.magi");
    const from = await readMain(all.root);
    const to = await commitFromOtherDevice(temp, all.url, all.token, "project.magi", `${magiOrig}\n`);
    await all.deps.transport.fetchMain(all.root, { url: all.url, token: all.token });
    await beginReceive(all.root, from, to);
    await writeFile(all.root, "project.magi", `${magiOrig}\n# local\n`);

    const blocked = await runSync(all.root, all.deps, { trigger: "explicit" });
    expect(blocked.state).toEqual({ state: "NEEDS_REVIEW", reviewCause: "interrupted-receive" });
    expect(blocked.findings.map((finding) => finding.path)).toEqual(["project.magi"]);

    await fs.rename(join(all.root, "project.magi"), join(all.root, "project.magi.bak"));
    const recovered = await runSync(all.root, all.deps, { trigger: "explicit" });
    expect(recovered.state.state).toBe("SYNCED");
    expect(recovered.recoveredReceive).toBe(true);
    expect(await read(all.root, "project.magi")).toBe(`${magiOrig}\n`);
  });
});

describe("4: locks left by a dead process", () => {
  it("are reclaimed; another tool's lock is left alone", async () => {
    const { deps, root } = await configured();
    const dead = Number(execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]).toString());
    const lock = join(root, ".git", "maginalia-operation.lock");
    await fs.writeFile(lock, `${JSON.stringify({ token: "t", pid: dead, startedAt: new Date().toISOString(), operation: "sync" })}\n`);
    await writeFile(root, "n.md", "n\n");
    expect((await runSync(root, deps, { trigger: "explicit" })).state.state).toBe("SYNCED");
    await fs.writeFile(join(root, ".git", "index.lock"), "");
    await writeFile(root, "m.md", "m\n");
    await expect(createHistorySnapshot(root)).rejects.toBeTruthy();
    expect(await read(root, ".git/index.lock")).toBe("");
  });

  it("never removes a live process lock even with an old startedAt, and inspectRepository never deletes locks", async () => {
    const { root } = await configured();
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"]);
    try {
      const lock = join(root, ".git", "maginalia-operation.lock");
      const oldStartedAt = new Date(Date.now() - uptime() * 1000 - 120_000).toISOString();
      const lockBody = `${JSON.stringify({ owner: "maginalia", token: "live", pid: child.pid, startedAt: oldStartedAt, operation: "sync" })}\n`;
      await fs.writeFile(lock, lockBody);
      await expect(inspectRepository(root)).rejects.toBeTruthy();
      expect(await fs.readFile(lock, "utf8")).toBe(lockBody);
      await expect(createHistorySnapshot(root)).rejects.toMatchObject({ code: "unsupported-state" });
      expect(await fs.readFile(lock, "utf8")).toBe(lockBody);
    } finally {
      child.kill();
    }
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

describe("7: secrets in other encodings and formats are not sent (SYNC-30)", () => {
  const key = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n";
  it.each([
    ["utf16", "memo.md", Buffer.from(`﻿${key}`, "utf16le")],
    ["utf16le japanese + ghp", "notes/memo-utf16.md", Buffer.from("﻿トークンはghp_1234567890abcdefghij1234567890\n", "utf16le")],
    ["utf16le fullwidth space + ghp", "notes/fw-utf16.md", Buffer.from("﻿　ghp_1234567890abcdefghij1234567890\n", "utf16le")],
    ["utf16le japanese + akia", "notes/aws-utf16.md", Buffer.from("﻿メモ：AKIAIOSFODNN7EXAMPLEです\n", "utf16le")],
    ["utf16be japanese + ghp", "notes/be-utf16.md", Buffer.from("﻿トークンはghp_1234567890abcdefghij1234567890\n", "utf16le").swap16()],
    ["pgp", "memo.md", Buffer.from("-----BEGIN PGP PRIVATE KEY BLOCK-----\n")],
    ["ppk by name", "server.ppk", Buffer.from("x\n")],
    ["ppk by content", "memo.md", Buffer.from("PuTTY-User-Key-File-3: ssh-ed25519\n")],
    ["token past 2 MiB", "long.md", Buffer.from(`${"a ".repeat(1_100_000)}ghu_abcdefghij1234567890\n`)],
  ])("%s", async (_name, path, bytes) => {
    expect(containsSecretMarker(bytes) || path.endsWith(".ppk")).toBe(true);
    const { deps, root, bare } = await configured();
    const before = bareHead(bare);
    await writeFile(root, path, bytes);
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("NEEDS_REVIEW");
    expect(bareHead(bare)).toBe(before);
  });

  it("blocks pre-committed credential filenames in scanOutgoing", async () => {
    const root = await makeHistoryRoot(temp, "project", "認証", uniqueId());
    await writeFile(root, "credentials.json", "{\"password\":\"super-secret\"}\n");
    execFileSync("git", ["-C", root, "add", "credentials.json"]);
    execFileSync("git", ["-C", root, "-c", "user.name=u", "-c", "user.email=u@e.invalid", "commit", "-q", "-m", "ext"]);
    const report = await scanOutgoing(root, "project", await readMain(root), null);
    expect(report.blocked).toBe(true);
    expect(report.findings.map((finding) => finding.path)).toContain("credentials.json");
  });
});

describe("8: removing the offending file clears the block (SYNC-30)", () => {
  it("preserves intermediate local History when offline and sends squashed commit only after pre-checks pass", async () => {
    const { deps, root, bare } = await configured("shelf");
    await writeFile(root, "README", "x\n");
    await writeFile(root, "note.md", "draft 1\n");
    await createHistorySnapshot(root);
    expect((await runSync(root, deps, { trigger: "explicit" })).state.reviewCause).toBe("excluded-content");
    expect(await read(root, "README")).toBe("x\n");
    await fs.rm(join(root, "README"));
    await writeFile(root, "note.md", "draft 2\n");
    await createHistorySnapshot(root);
    const beforeHistory = (await listLocalHistory(root)).entries.length;
    const sentBefore = bareHead(bare)!;
    // The destination keeps refusing the push: the unsent local History stays.
    const refusing: SyncDeps["transport"] = Object.create(deps.transport);
    refusing.pushMain = async () => { throw new SyncFailure("rejected"); };
    expect((await runSync(root, { ...deps, transport: refusing }, { trigger: "explicit" })).state.state).toBe("PENDING");
    expect((await listLocalHistory(root)).entries.length).toBe(beforeHistory);

    host.controls.apiFault("offline");
    const offline = await runSync(root, deps, { trigger: "explicit" });
    expect(offline.state.state).toBe("PENDING");
    expect((await listLocalHistory(root)).entries.length).toBe(beforeHistory);

    host.controls.apiFault(null);
    const run = await runSync(root, deps, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect(execFileSync("git", ["-C", bare, "log", "--all", "--name-only", "--format="]).toString().split("\n")).not.toContain("README");
    expect((await createHistorySnapshot(root)).created).toBe(false);
    // What had already been sent is still there, unchanged.
    expect(() => execFileSync("git", ["-C", bare, "merge-base", "--is-ancestor", sentBefore, "main"])).not.toThrow();
  });
});

describe("3: nothing is sent unless the person chose it (SYNC-21)", () => {
  const automatic: SyncTrigger[] = ["periodic", "project-open", "startup", "shutdown"];

  it("manual makes no request on any automatic trigger", async () => {
    const { deps, root } = await configured("project", "manual");
    await writeFile(root, "n.md", "n\n");
    const before = host.controls.requests().length;
    const head = await readMain(root);
    for (const trigger of automatic) expect((await runSync(root, deps, { trigger })).action).toBe("skipped");
    expect(host.controls.requests()).toHaveLength(before);
    expect(await readMain(root)).toBe(head);
    expect((await runSync(root, deps, { trigger: "explicit" })).action).toBe("push");
  });

  it("an automatic interval also checks on opening, at launch and at quit", async () => {
    const { deps, root } = await configured("project", "every-10");
    for (const trigger of automatic) {
      await writeFile(root, `${trigger}.md`, "n\n");
      expect((await runSync(root, deps, { trigger })).action, trigger).toBe("push");
    }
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

describe("5: an open document follows a receive without ever being overwritten unseen (SYNC-28)", () => {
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

describe("after 6b96744: nothing of the person's is deleted, and leftovers never stop History", () => {
  const git$ = (root: string, ...args: string[]) => execFileSync("git", ["-C", root, ...args]).toString().trim();
  const bare = async () => makeHistoryRoot(temp, "project", "手持ち", uniqueId(), { withoutHistory: true });

  it("leaves a person's own .git with no refs untouched", async () => {
    const deps = await makeDeps();
    const root = await bare();
    git$(root, "init", "-q", "-b", "work");
    git$(root, "remote", "add", "origin", "https://example.invalid/mine.git");
    git$(root, "add", "-A");
    git$(root, "-c", "user.name=a", "-c", "user.email=a@example.invalid", "commit", "-qm", "mine");
    const mine = git$(root, "rev-parse", "HEAD");
    git$(root, "checkout", "-q", "--detach");
    git$(root, "branch", "-qD", "work");
    expect((await setupBackupDestination(root, deps)).kind).toBe("failed");
    expect(() => git$(root, "cat-file", "-e", mine)).not.toThrow();
    expect(await read(root, ".git/config")).toContain("example.invalid/mine.git");

    const staged = await bare();
    git$(staged, "init", "-q", "-b", "main");
    expect((await setupBackupDestination(staged, deps)).kind).toBe("failed");
  });

  it("finishes a History that setup left without its first snapshot", async () => {
    const deps = await makeDeps();
    const root = await bare();
    await git.init({ fs: gitFs(), dir: root, defaultBranch: "main" });
    expect((await setupBackupDestination(root, deps)).kind).toBe("created");
  });

  it.each([
    ["an empty operation lock", "maginalia-operation.lock", ""],
    ["a lock made before a reboot by a reused PID", "maginalia-operation.lock", JSON.stringify({ owner: "maginalia", token: "t", pid: process.pid, uptime: 1e12, operation: "sync" })],
  ])("recovers from %s", async (_name, file, body) => {
    const { root } = await configured();
    const lock = join(root, ".git", file);
    await fs.writeFile(lock, body);
    await fs.utimes(lock, new Date(0), new Date(0));
    await writeFile(root, "n.md", "n\n");
    expect((await createHistorySnapshot(root)).created).toBe(true);
  });

  it("writes main through a temp file outside refs/", async () => {
    const { root } = await configured();
    await writeDurableFile(root, "refs/heads/main", `${await readMain(root)}\n`);
    await fs.writeFile(join(root, ".git", "maginalia-write-1-left.tmp"), "x");
    expect(await fs.readdir(join(root, ".git", "refs", "heads"))).toEqual(["main"]);
    expect((await createHistorySnapshot(root)).created).toBe(false);
  });
});
