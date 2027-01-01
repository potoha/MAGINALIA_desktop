import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import { createHistorySnapshot, gitFs } from "../repository-local-history.js";
import { MemoryCredentialStore } from "./credential-store.js";
import type { FetchLike } from "./device-flow.js";
import { IsomorphicGitTransport } from "./git-transport.js";
import { loopbackTestEndpoints } from "./hosting-endpoints.js";
import { GitHubHostingProvider } from "./hosting-provider.js";
import { runSync } from "./sync-orchestrator.js";
import { createSyncLogger } from "./sync-redaction.js";
import { SyncRemoteRegistry } from "./sync-remotes.js";
import { readMain } from "./sync-repository.js";
import { listRestoreCandidates, restoreBackup } from "./sync-restore.js";
import { setupBackupDestination } from "./sync-setup.js";
import { TempDirs, makeHistoryRoot, writeFile } from "./sync-fixtures.test-helper.js";

const temp = new TempDirs();
let host: FakeGitHost;

beforeAll(async () => {
  host = await startFakeGitHost({ root: await temp.make("maginalia-host-") });
});

afterAll(async () => {
  await host.stop();
  await temp.cleanup();
});

async function device(token: string) {
  const endpoints = loopbackTestEndpoints(host.url, host.clientId);
  const credentials = new MemoryCredentialStore();
  await credentials.save({ token, accountId: String(host.userId), login: host.login, scope: "repo", createdAt: new Date().toISOString() });
  return {
    registry: new SyncRemoteRegistry(await temp.make("maginalia-userdata-")),
    credentials,
    hosting: new GitHubHostingProvider(endpoints, fetch as unknown as FetchLike),
    transport: new IsomorphicGitTransport(endpoints),
    endpoints,
    logger: createSyncLogger(() => undefined),
  };
}

describe("restore into an empty folder (S10, SYNC-08)", () => {
  it("lists backups, clones, validates .magi, registers, and Sync continues from there", async () => {
    const token = host.controls.issueToken();
    const first = await device(token);
    const root = await makeHistoryRoot(temp, "project", "復元テスト", "abcdef01-2222-4333-8444-555555555555");
    await writeFile(root, "manuscript.md", "# 本文\n\n第一章\n");
    await createHistorySnapshot(root);
    const setup = await setupBackupDestination(root, first);
    if (setup.kind !== "created") throw new Error(setup.kind);

    // A second machine (new userData, same account).
    const second = await device(token);
    const candidates = await listRestoreCandidates(second);
    expect(candidates.map((c) => c.repo)).toContain(setup.repo);

    const target = await temp.make("maginalia-restore-");
    const outcome = await restoreBackup(target, setup.owner, setup.repo, second);
    expect(outcome).toEqual({ kind: "restored", folderKind: "project", title: "復元テスト", originals: "not-applicable" });
    expect(await fs.readFile(join(target, "manuscript.md"), "utf8")).toBe("# 本文\n\n第一章\n");
    const config = await fs.readFile(join(target, ".git", "config"), "utf8");
    expect(config).not.toContain("127.0.0.1");
    expect(config).not.toMatch(/\[remote|\[branch/);
    expect(await readMain(target)).toBe(await readMain(root));
    // A restored folder sends only when asked (SYNC-21).
    expect((await runSync(target, second, { trigger: "periodic" })).action).toBe("skipped");

    // History works and Sync on the restored machine sees "equal".
    await writeFile(target, "notes/続き.md", "続き\n");
    const run = await runSync(target, second, { trigger: "explicit" });
    expect(run.state.state).toBe("SYNCED");
    expect(run.action).toBe("push");
    const refs = await git.listRefs({ fs: gitFs(), dir: target, filepath: "refs" });
    expect(refs.sort()).toEqual(["heads/main", "remotes/origin/main"]);
  });

  it("a restored Shelf without originals asks for re-linking instead of failing (SYNC-09, F19)", async () => {
    const token = host.controls.issueToken();
    const first = await device(token);
    const root = await makeHistoryRoot(temp, "shelf", "書架", "abcdef02-2222-4333-8444-555555555555");
    const setup = await setupBackupDestination(root, first);
    if (setup.kind !== "created") throw new Error(setup.kind);
    const second = await device(token);
    const target = await temp.make("maginalia-restore-");
    const outcome = await restoreBackup(target, setup.owner, setup.repo, second);
    expect(outcome).toMatchObject({ kind: "restored", folderKind: "shelf", originals: "relink" });
  });

  it("refuses a non-empty target and never deletes anything there", async () => {
    const second = await device(host.controls.issueToken());
    const target = await temp.make("maginalia-restore-");
    await fs.writeFile(join(target, "keep.txt"), "keep");
    expect(await restoreBackup(target, host.login, "maginalia-project-abcdef01", second)).toEqual({ kind: "target-not-empty" });
    expect(await fs.readFile(join(target, "keep.txt"), "utf8")).toBe("keep");
  });

  it("does not register a backup whose .magi is missing or broken (SYNC-08)", async () => {
    const token = host.controls.issueToken();
    for (const [suffix, marker] of [["abcdef03", null], ["abcdef04", "version = ?"]] as const) {
      const second = await device(token);
      const source = await makeHistoryRoot(temp, "project", "壊れた控え", `${suffix}-2222-4333-8444-555555555555`);
      if (marker === null) await fs.rm(join(source, "project.magi"));
      else await writeFile(source, "project.magi", marker);
      const repo = `maginalia-project-${suffix}`;
      host.controls.createRepo(host.login, repo);
      execFileSync("git", ["-C", source, "add", "-A"]);
      execFileSync("git", ["-C", source, "-c", "user.name=u", "-c", "user.email=u@e.invalid", "commit", "-q", "-m", "broken"]);
      execFileSync("git", ["-C", source, "push", "-q", host.controls.repoPath(host.login, repo), "main"]);
      const target = await temp.make("maginalia-restore-");
      expect(await restoreBackup(target, host.login, repo, second)).toEqual({ kind: "invalid-backup" });
      expect(await second.registry.load()).toEqual({ kind: "loaded", records: [] });
    }
  });

  it("refuses repositories that are not MAGINALIA backups", async () => {
    const second = await device(host.controls.issueToken());
    host.controls.createRepo(host.login, "my-thesis");
    expect(await restoreBackup(await temp.make("maginalia-restore-"), host.login, "my-thesis", second)).toEqual({ kind: "invalid-backup" });
    expect((await listRestoreCandidates(second)).some((c) => c.repo === "my-thesis")).toBe(false);
  });
});
