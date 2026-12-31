import { promises as fs, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import {
  MAIN_REF,
  SYNC_TRACKING_REF,
  createHistorySnapshot,
  gitFs,
  inspectRepository,
  listLocalHistory,
  withLocalHistoryOperation,
} from "../repository-local-history.js";
import { loopbackTestEndpoints } from "./hosting-endpoints.js";
import { IsomorphicGitTransport, PUSH_REFSPEC, classifyTransportError, type RemoteTarget } from "./git-transport.js";
import { computeRelation, fastForwardMain, readMain } from "./sync-repository.js";
import { TempDirs, bareHead, commitFromOtherDevice, makeHistoryRoot, writeFile } from "./sync-fixtures.test-helper.js";

const temp = new TempDirs();
let host: FakeGitHost;
let token: string;
let transport: IsomorphicGitTransport;
let repoCounter = 0;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-host-") });
  token = host.controls.issueToken();
  transport = new IsomorphicGitTransport(loopbackTestEndpoints(host.url, host.clientId));
});

afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});

beforeEach(() => {
  host.controls.gitFault(null);
});

afterEach(() => {
  host.controls.gitFault(null);
});

function newRemote(): { target: RemoteTarget; bare: string } {
  repoCounter += 1;
  const repo = `maginalia-project-t${repoCounter}`;
  host.controls.createRepo(host.login, repo);
  return { target: { url: host.gitUrl(host.login, repo), token }, bare: host.controls.repoPath(host.login, repo) };
}

async function checkpoint(root: string, relative: string, contents: string): Promise<string> {
  await writeFile(root, relative, contents);
  const snapshot = await createHistorySnapshot(root);
  return snapshot.head;
}

describe("fake remote feasibility (B4)", () => {
  it("serves smart HTTP for isomorphic-git through git http-backend", async () => {
    const { target } = newRemote();
    expect(await transport.remoteMain(target)).toBeNull();
  });
});

describe("GitTransport against the fake remote", () => {
  it("initial push, then equal / ahead / behind / diverged relations", async () => {
    const root = await makeHistoryRoot(temp);
    const { target, bare } = newRemote();
    const local = await readMain(root);

    // Empty remote.
    expect((await transport.fetchMain(root, target)).remoteHead).toBeNull();
    expect(await computeRelation(root, local, null)).toBe("remote-empty");

    // Initial push.
    await transport.pushMain(root, target);
    expect(bareHead(bare)).toBe(local);
    const fetched = await transport.fetchMain(root, target);
    expect(await computeRelation(root, local, fetched.remoteHead)).toBe("equal");

    // Ahead.
    const ahead = await checkpoint(root, "notes/メモ.md", "一\n");
    expect(await computeRelation(root, ahead, (await transport.fetchMain(root, target)).remoteHead)).toBe("ahead");
    await transport.pushMain(root, target);
    expect(bareHead(bare)).toBe(ahead);

    // Behind.
    const remote = await commitFromOtherDevice(temp, target.url, token, "notes/別端末.md", "別\n");
    const behind = await transport.fetchMain(root, target);
    expect(behind.remoteHead).toBe(remote);
    expect(await computeRelation(root, ahead, remote)).toBe("behind");

    // Diverged: a local checkpoint on top of the old main.
    const local2 = await checkpoint(root, "notes/こちら.md", "here\n");
    expect(await computeRelation(root, local2, remote)).toBe("diverged");
  });

  it("rejects a non-fast-forward push and leaves both sides unchanged (F6)", async () => {
    const root = await makeHistoryRoot(temp);
    const { target, bare } = newRemote();
    await transport.pushMain(root, target);
    const remote = await commitFromOtherDevice(temp, target.url, token, "a.md", "remote\n");
    const local = await checkpoint(root, "b.md", "local\n");
    await expect(transport.pushMain(root, target)).rejects.toMatchObject({ code: "rejected" });
    expect(bareHead(bare)).toBe(remote);
    expect(await readMain(root)).toBe(local);
  });

  it("has no force path: the push refspec is fixed and the contract takes no force option (SYNC-07)", () => {
    expect(PUSH_REFSPEC).toBe("refs/heads/main:refs/heads/main");
    expect(PUSH_REFSPEC.startsWith("+")).toBe(false);
    expect(transport.pushMain.length).toBe(3); // (rootReal, target, signal)
    const source = readFileSync(join(__dirname, "git-transport.ts"), "utf8");
    expect(source).toMatch(/force: false/);
    expect(source).not.toMatch(/force: true/);
  });

  it("fetches and pushes main only, even when the remote has another branch (SYNC-07)", async () => {
    const root = await makeHistoryRoot(temp);
    const { target, bare } = newRemote();
    await transport.pushMain(root, target);
    await git.writeRef({ fs: gitFs(), gitdir: bare, ref: "refs/heads/other", value: await readMain(root) });
    await transport.fetchMain(root, target);
    await checkpoint(root, "n.md", "n\n");
    await transport.pushMain(root, target);
    expect((await git.listRefs({ fs: gitFs(), dir: root, filepath: "refs" })).sort()).toEqual(["heads/main", "remotes/origin/main"]);
    expect((await git.listRefs({ fs: gitFs(), gitdir: bare, filepath: "refs" })).sort()).toEqual(["heads/main", "heads/other"]);
  });

  it("never writes the remote URL or credentials to .git/config (SYNC-03, SEC-03)", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    const before = await fs.readFile(join(root, ".git", "config"));
    await transport.pushMain(root, target);
    await commitFromOtherDevice(temp, target.url, token, "x.md", "x\n");
    await transport.fetchMain(root, target);
    const after = await fs.readFile(join(root, ".git", "config"));
    expect(after.equals(before)).toBe(true);
    expect(after.toString("utf8")).not.toContain("127.0.0.1");
    expect(after.toString("utf8")).not.toContain(token);
  });

  it("maps offline, 401, 503 and missing remotes to fixed codes without text", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    for (const [fault, code] of [["offline", "offline"], ["401", "auth-required"], ["503", "server-error"]] as const) {
      host.controls.gitFault(fault);
      const error = await transport.fetchMain(root, target).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code });
      expect(String((error as Error).message)).toBe(code);
    }
    host.controls.gitFault(null);
    await expect(transport.fetchMain(root, { ...target, token: "gho_wrongwrongwrong" })).rejects.toMatchObject({ code: "auth-required" });
    await expect(transport.fetchMain(root, { url: host.gitUrl(host.login, "does-not-exist"), token })).rejects.toMatchObject({ code: "not-found" });
  });

  it("refuses URLs outside the allowed host before sending anything (SEC-14)", async () => {
    const root = await makeHistoryRoot(temp);
    host.controls.clearRequests();
    await expect(transport.fetchMain(root, { url: "https://evil.example/a/b.git", token })).rejects.toMatchObject({ code: "invalid-response" });
    await expect(transport.pushMain(root, { url: "https://evil.example/a/b.git", token })).rejects.toMatchObject({ code: "invalid-response" });
  });

  it("cancels with an AbortSignal", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    const controller = new AbortController();
    controller.abort();
    await expect(transport.pushMain(root, target, controller.signal)).rejects.toMatchObject({ code: "aborted" });
  });

  it("handles Japanese names, NFD names and deep paths (F10)", async () => {
    const root = await makeHistoryRoot(temp, "project", "日本語の研究");
    const { target } = newRemote();
    // Close to History's 240-byte path limit (Windows long-path class of names).
    const deep = Array.from({ length: 8 }, (_, i) => `長いフォルダ名${i}`).join("/");
    expect(Buffer.byteLength(`${deep}/本文.md`)).toBeGreaterThan(180);
    await checkpoint(root, `${deep}/本文.md`, "本文\n");
    await checkpoint(root, "notes/が".normalize("NFD") + ".md", "濁点\n");
    await transport.pushMain(root, target);
    const clone = await temp.make("maginalia-clone-");
    const head = await transport.cloneMain(clone, target);
    expect(head).toBe(await readMain(root));
    const files = await git.listFiles({ fs: gitFs(), dir: clone, ref: MAIN_REF });
    expect(files.some((file) => file.endsWith("本文.md"))).toBe(true);
  });

  it("classifyTransportError never keeps message text", () => {
    const failure = classifyTransportError(Object.assign(new Error("https://x:gho_secret@h/a.git"), { code: "HttpError", data: { statusCode: 401 } }));
    expect(failure.code).toBe("auth-required");
    expect(failure.message).toBe("auth-required");
  });
});

describe("nothing to install or set up (SYNC-18)", () => {
  it("the backup code starts no other program: Git is bundled as a library", () => {
    const folders = [__dirname, join(__dirname, "..", "features", "backup-sync")];
    const sources = folders.flatMap((folder) => (readdirSync(folder, { recursive: true }) as string[])
      .filter((name) => name.endsWith(".ts") && !/\.test(-helper)?\.ts$/u.test(name))
      .map((name) => join(folder, name)));
    expect(sources.length).toBeGreaterThan(20);
    for (const file of sources) expect(readFileSync(file, "utf8"), file).not.toMatch(/child_process|utilityProcess/u);
  });
});

describe("History stays valid alongside the Sync tracking ref (S7)", () => {
  it("snapshots, listing and inspection still work after a fetch created the tracking ref", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    await transport.pushMain(root, target);
    await transport.fetchMain(root, target);
    const refs = await git.listRefs({ fs: gitFs(), dir: root, filepath: "refs" });
    expect(refs.sort()).toEqual(["heads/main", "remotes/origin/main"]);
    await checkpoint(root, "after-fetch.md", "ok\n");
    await expect(inspectRepository(root)).resolves.toBeTruthy();
    const listing = await listLocalHistory(root);
    expect(listing.entries.length).toBe(2);
  });

  it("other refs are still rejected (SYNC-20; autosave is allowed separately, #64)", async () => {
    const root = await makeHistoryRoot(temp);
    await git.writeRef({ fs: gitFs(), dir: root, ref: "refs/heads/feature", value: await readMain(root) });
    await expect(createHistorySnapshot(root)).rejects.toMatchObject({ code: "unsupported-state" });
  });

  it("fast-forward updates main, the working tree and the index, and History keeps working", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    await transport.pushMain(root, target);
    const local = await readMain(root);
    const remote = await commitFromOtherDevice(temp, target.url, token, "notes/届いた.md", "届いた\n");
    await transport.fetchMain(root, target);
    const moved = await withLocalHistoryOperation(root, "sync", (rootReal) => fastForwardMain(rootReal, local, remote));
    expect(moved).toBe(true);
    expect(await readMain(root)).toBe(remote);
    expect(await fs.readFile(join(root, "notes", "届いた.md"), "utf8")).toBe("届いた\n");
    // The index matches main: a snapshot with no change creates nothing.
    const snapshot = await createHistorySnapshot(root);
    expect(snapshot.created).toBe(false);
    expect(snapshot.head).toBe(remote);
  });

  it("fast-forward refuses while a tracked file has uncheckpointed edits, changing nothing", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    await checkpoint(root, "draft.md", "v1\n");
    await transport.pushMain(root, target);
    const local = await readMain(root);
    const remote = await commitFromOtherDevice(temp, target.url, token, "other.md", "o\n");
    await transport.fetchMain(root, target);
    await writeFile(root, "draft.md", "v2 unsaved\n");
    const moved = await withLocalHistoryOperation(root, "sync", (rootReal) => fastForwardMain(rootReal, local, remote));
    expect(moved).toBe(false);
    expect(await readMain(root)).toBe(local);
    expect(await fs.readFile(join(root, "draft.md"), "utf8")).toBe("v2 unsaved\n");
    await expect(fs.access(join(root, "other.md"))).rejects.toBeTruthy();
  });

  it("fast-forward refuses when an untracked local file would be overwritten", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    await transport.pushMain(root, target);
    const local = await readMain(root);
    const remote = await commitFromOtherDevice(temp, target.url, token, "same.md", "remote\n");
    await transport.fetchMain(root, target);
    await writeFile(root, "same.md", "mine\n");
    const moved = await withLocalHistoryOperation(root, "sync", (rootReal) => fastForwardMain(rootReal, local, remote));
    expect(moved).toBe(false);
    expect(await fs.readFile(join(root, "same.md"), "utf8")).toBe("mine\n");
  });

  it("fast-forward never moves to a commit that is not a descendant", async () => {
    const root = await makeHistoryRoot(temp);
    const { target } = newRemote();
    await transport.pushMain(root, target);
    const remote = await commitFromOtherDevice(temp, target.url, token, "r.md", "r\n");
    await transport.fetchMain(root, target);
    const local = await checkpoint(root, "l.md", "l\n");
    await expect(withLocalHistoryOperation(root, "sync", (rootReal) => fastForwardMain(rootReal, local, remote))).rejects.toMatchObject({ code: "local-history" });
    expect(await readMain(root)).toBe(local);
  });

  it("the Sync operation and a checkpoint never run at the same time (F8, SYNC-23)", async () => {
    const root = await makeHistoryRoot(temp);
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const running = new Promise<void>((resolve) => { started = resolve; });
    const sync = withLocalHistoryOperation(root, "sync", async () => {
      order.push("sync-start");
      started();
      await fs.access(join(root, ".git", "maginalia-operation.lock"));
      await gate;
      order.push("sync-end");
    });
    // Taking the lock can take more than a few milliseconds on a busy machine.
    await running;
    await writeFile(root, "queued.md", "q\n");
    const snapshot = createHistorySnapshot(root).then(() => order.push("snapshot"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual(["sync-start"]);
    release();
    await Promise.all([sync, snapshot]);
    expect(order).toEqual(["sync-start", "sync-end", "snapshot"]);
  });

  it("a lock held by another process makes the Sync operation fail with lock-held", async () => {
    const root = await makeHistoryRoot(temp);
    await fs.writeFile(join(root, ".git", "maginalia-operation.lock"), "{}\n");
    await expect(withLocalHistoryOperation(root, "sync", async () => "ran")).rejects.toMatchObject({ code: "unsupported-state" });
    await fs.unlink(join(root, ".git", "maginalia-operation.lock"));
    await expect(withLocalHistoryOperation(root, "sync", async () => "ran")).resolves.toBe("ran");
  });

  it("errors thrown inside the Sync operation pass through unchanged", async () => {
    const root = await makeHistoryRoot(temp);
    const own = new Error("mine");
    await expect(withLocalHistoryOperation(root, "sync", async () => { throw own; })).rejects.toBe(own);
  });

  it("the tracking ref is never pushed: the remote only ever receives refs/heads/main (SYNC-07, SYNC-20)", async () => {
    const root = await makeHistoryRoot(temp);
    const { target, bare } = newRemote();
    await transport.pushMain(root, target);
    await transport.fetchMain(root, target);
    await checkpoint(root, "n.md", "n\n");
    await transport.pushMain(root, target);
    const refs = await git.listRefs({ fs: gitFs(), gitdir: bare, filepath: "refs" });
    expect(refs).toEqual(["heads/main"]);
    expect(SYNC_TRACKING_REF).toBe("refs/remotes/origin/main");
  });
});
