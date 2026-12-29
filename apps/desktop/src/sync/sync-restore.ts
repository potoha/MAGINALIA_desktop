/**
 * Restore from a backup (#65 S10: SYNC-08, SYNC-09, F19).
 *
 * 1. `listRestoreCandidates` lists the signed-in account's MAGINALIA backups.
 * 2. `restoreBackup` clones one into an empty folder, strips every trace of
 *    the remote from `.git/config`, validates the `.magi` marker and the
 *    local History, then registers the folder machine-locally.
 * A restored Shelf without its originals is a normal state ("原本を紐づけ直す"),
 * not an error.
 */

import { promises as nodeFs } from "node:fs";
import { join } from "node:path";

import { git } from "../lazy-modules.js";

import { MAIN_REF, SYNC_TRACKING_REF, inspectRepository, readIdentity } from "../repository-local-history.js";
import type { CredentialStore } from "./credential-store.js";
import type { GitTransport } from "./git-transport.js";
import type { HostingEndpoints } from "./hosting-endpoints.js";
import type { HostingProvider, HostingRepository } from "./hosting-provider.js";
import { toFolderKind } from "./sync-orchestrator.js";
import { SyncFailure, toSyncFailure, type SyncFailureCode } from "./sync-redaction.js";
import type { SyncRemoteRegistry } from "./sync-remotes.js";
import { holdsProjects } from "./sync-repository.js";

const fs = { promises: nodeFs };
const BACKUP_NAME = /^maginalia-(project|workdesk|shelf)-[0-9a-f]{8}(?:-[0-9]{1,2})?$/;

export interface RestoreDeps {
  readonly registry: SyncRemoteRegistry;
  readonly credentials: CredentialStore;
  readonly hosting: HostingProvider;
  readonly transport: GitTransport;
  readonly endpoints: HostingEndpoints;
  readonly now?: () => Date;
}

export async function listRestoreCandidates(deps: RestoreDeps): Promise<readonly HostingRepository[]> {
  const loaded = await deps.credentials.load();
  if (loaded.status !== "ok") throw new SyncFailure("auth-required");
  const repos = await deps.hosting.listRepositories(loaded.credential.token);
  return repos.filter((repo) => repo.isPrivate && BACKUP_NAME.test(repo.repo) && repo.ownerId === loaded.credential.accountId);
}

export type RestoreOutcome =
  | {
      readonly kind: "restored";
      readonly folderKind: "project" | "workdesk" | "shelf";
      readonly title: string;
      /** Shelf only: originals are not part of a backup and need re-linking (SYNC-09). */
      readonly originals: "present" | "relink" | "not-applicable";
    }
  | { readonly kind: "target-not-empty" }
  | { readonly kind: "invalid-backup" }
  | { readonly kind: "already-registered" }
  | { readonly kind: "failed"; readonly code: SyncFailureCode };

async function isEmptyDirectory(dir: string): Promise<boolean> {
  try {
    const stat = await nodeFs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    return (await nodeFs.readdir(dir)).length === 0;
  } catch {
    return false;
  }
}

/** Remove the remote and branch tracking sections isomorphic-git's clone writes. */
async function stripRemoteConfiguration(dir: string): Promise<void> {
  const configPath = join(dir, ".git", "config");
  const original = await nodeFs.readFile(configPath, "utf8");
  const kept: string[] = [];
  let dropping = false;
  for (const line of original.split(/\r?\n/)) {
    const section = /^\s*\[([^\]\s"]+)/.exec(line);
    if (section) dropping = /^(?:remote|branch)$/i.test(section[1]);
    if (!dropping) kept.push(line);
  }
  await nodeFs.writeFile(configPath, kept.join("\n"), "utf8");
  // Keep only refs/heads/main and the Sync tracking ref, as local History requires.
  for (const ref of await git().listRefs({ fs, dir, filepath: "refs" })) {
    const full = ref.startsWith("refs/") ? ref : `refs/${ref}`;
    if (full !== MAIN_REF && full !== SYNC_TRACKING_REF) await git().deleteRef({ fs, dir, ref: full });
  }
  const config = await nodeFs.readFile(join(dir, ".git", "config"), "utf8");
  if (/\burl\s*=|\[remote\b|\[branch\b/i.test(config)) throw new SyncFailure("local-history");
}

export async function restoreBackup(
  emptyDir: string,
  owner: string,
  repo: string,
  deps: RestoreDeps,
): Promise<RestoreOutcome> {
  try {
    if (!BACKUP_NAME.test(repo)) return { kind: "invalid-backup" };
    if (!(await isEmptyDirectory(emptyDir))) return { kind: "target-not-empty" };
    const loaded = await deps.credentials.load();
    if (loaded.status !== "ok") return { kind: "failed", code: "auth-required" };
    const repository = await deps.hosting.getRepository(loaded.credential.token, owner, repo);
    if (!repository) return { kind: "failed", code: "not-found" };
    if (!repository.isPrivate) return { kind: "failed", code: "repository-not-private" };
    if (repository.ownerId !== loaded.credential.accountId) return { kind: "failed", code: "not-found" };

    const target = { url: deps.endpoints.gitUrl(owner, repo), token: loaded.credential.token };
    await deps.transport.cloneMain(emptyDir, target);
    await stripRemoteConfiguration(emptyDir);

    let identity;
    try {
      identity = await readIdentity(emptyDir);
      await inspectRepository(emptyDir);
    } catch {
      // The clone stays where it is for the person to inspect; nothing is deleted.
      return { kind: "invalid-backup" };
    }
    const folderKind = toFolderKind(identity.kind);
    if (!repo.startsWith(`maginalia-${folderKind}-`)) return { kind: "invalid-backup" };

    const head = await git().resolveRef({ fs, dir: emptyDir, ref: MAIN_REF });
    const registered = await deps.registry.register({
      folderId: identity.id.toLowerCase(),
      kind: folderKind,
      host: deps.endpoints.kind === "github" ? "github.com" : "127.0.0.1",
      owner,
      repo,
      accountId: loaded.credential.accountId,
      lastSyncedCommit: head,
      lastSyncAt: (deps.now ?? (() => new Date()))().toISOString(),
      ...(folderKind === "workdesk" && await holdsProjects(emptyDir, head) ? { includeProjects: true } : {}),
    }, emptyDir);
    if (registered.kind === "needs-review") return { kind: "already-registered" };
    if (registered.kind !== "done") return { kind: "failed", code: "unknown" };

    let originals: "present" | "relink" | "not-applicable" = "not-applicable";
    if (identity.kind === "shelf") {
      const sources = await nodeFs.readdir(join(emptyDir, "sources")).catch(() => [] as string[]);
      originals = sources.length > 0 ? "present" : "relink";
    }
    return { kind: "restored", folderKind, title: identity.title, originals };
  } catch (error) {
    return { kind: "failed", code: toSyncFailure(error).code };
  }
}
