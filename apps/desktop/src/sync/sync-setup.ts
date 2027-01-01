/**
 * Create a backup destination for one folder (#65 S5: SYNC-04..07, SYNC-29..31, F14, F20).
 *
 * Called only from the explicit setup command (SEC-10). Order matters:
 *   1. append `.gitignore` defaults and checkpoint them,
 *   2. scan the whole local History; stop before creating anything if it
 *      already contains content that must not leave the machine (F20),
 *   3. create a private repository with an ASCII name (suffix on 422), or
 *      offer an existing same-name repository for re-linking instead,
 *   4. verify it is private, enable delete-branch-on-merge (best effort),
 *   5. register it machine-locally, then run the first Sync (initial push).
 */

import { INCOMPLETE_MARKER, LocalRepositoryError, createHistorySnapshot, initializeExistingRepository, isUnfinishedHistory, readIdentity } from "../repository-local-history.js";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { CredentialStore } from "./credential-store.js";
import {
  BACKUP_REPOSITORY_DESCRIPTION,
  backupRepositoryName,
  ensureBackupGitignore,
  scanOutgoing,
  type BoundaryFinding,
} from "./sync-data-boundary.js";
import { checkpointBlock, failureFromHistory, runSync, toFolderKind, type SyncDeps, type SyncRunResult } from "./sync-orchestrator.js";
import type { NeedsReviewCause } from "./sync-state.js";
import type { SyncSendMode } from "./sync-remotes-schema.js";
import { SyncFailure, toSyncFailure, type SyncFailureCode } from "./sync-redaction.js";
import { readMain } from "./sync-repository.js";

export type SetupOutcome =
  | { readonly kind: "created"; readonly owner: string; readonly repo: string; readonly sync: SyncRunResult; readonly deleteBranchOnMerge: boolean }
  | { readonly kind: "history-blocked"; readonly findings: readonly BoundaryFinding[] }
  /** The first version cannot be recorded until a file is changed; nothing was created. */
  | { readonly kind: "checkpoint-blocked"; readonly cause: NeedsReviewCause; readonly findings: readonly BoundaryFinding[] }
  | { readonly kind: "existing-repository"; readonly owner: string; readonly repo: string }
  | { readonly kind: "already-registered" }
  | { readonly kind: "needs-review" }
  | { readonly kind: "failed"; readonly code: SyncFailureCode };

const MAX_NAME_ATTEMPTS = 5;

export async function setupBackupDestination(
  root: string,
  deps: SyncDeps & { readonly credentials: CredentialStore },
  send: SyncSendMode = "manual",
  includeProjects = false,
): Promise<SetupOutcome> {
  try {
    const identity = await readIdentity(root).catch(() => {
      throw new SyncFailure("local-history");
    });
    const existing = await deps.registry.resolveFolder(identity.id, root);
    if (existing.kind === "registered") return { kind: "already-registered" };
    if (existing.kind === "needs-review") return { kind: "needs-review" };
    if (existing.kind !== "unregistered") return { kind: "failed", code: "unknown" };

    const loaded = await deps.credentials.load();
    if (loaded.status !== "ok") return { kind: "failed", code: "auth-required" };
    const { token, accountId, login } = loaded.credential;

    // 0. A complete folder without History yet (e.g. the tutorial project)
    //    starts History here; setup is an explicit user action. The backup
    //    .gitignore is written first so excluded files never enter History.
    const hadHistory = await pathExists(join(root, ".git")) && !await isUnfinishedHistory(root);
    if (!hadHistory && await pathExists(join(root, INCOMPLETE_MARKER))) {
      throw new SyncFailure("local-history");
    }
    // 1. .gitignore defaults, captured in History so the remote gets them too.
    await ensureBackupGitignore(root, identity.kind);
    const historyOptions = await deps.historyOptions?.(root);
    // Always recorded, also when nothing needs a new .gitignore line: a folder
    // whose version cannot be made must not get a destination (SYNC-30).
    try {
      if (!hadHistory) await initializeExistingRepository(root, historyOptions);
      else await createHistorySnapshot(root, historyOptions);
    } catch (error) {
      const blocked = checkpointBlock(error);
      if (blocked) return { kind: "checkpoint-blocked", ...blocked };
      // A busy History is "try again", as in Sync now, not a broken one.
      throw error instanceof LocalRepositoryError ? failureFromHistory(error) : new SyncFailure("local-history");
    }

    // 2. F20: the whole History is checked before anything is created.
    const report = await scanOutgoing(root, identity.kind, await readMain(root), null, includeProjects);
    if (report.blocked) return { kind: "history-blocked", findings: report.findings };

    // 3. Create with suffixes on name conflicts (F14), never reuse silently.
    let created = null;
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS && !created; attempt += 1) {
      const name = backupRepositoryName(identity.kind, identity.id, attempt);
      const same = await deps.hosting.getRepository(token, login, name);
      if (same) {
        // An earlier attempt may have created it and then lost the connection:
        // our own private, completely empty backup (no branches or tags) is
        // taken up and finished. Anything with content or a different shape is
        // never reused.
        const remoteTarget = { url: deps.endpoints.gitUrl(same.owner, same.repo), token };
        const empty = deps.transport.isRemoteEmpty
          ? await deps.transport.isRemoteEmpty(remoteTarget)
          : await deps.transport.remoteMain(remoteTarget) === null;
        const unfinished = same.isPrivate
          && same.ownerId === accountId
          && same.description === BACKUP_REPOSITORY_DESCRIPTION
          && empty;
        if (unfinished) created = same;
        else if (attempt === 1) return { kind: "existing-repository", owner: same.owner, repo: same.repo };
        continue;
      }
      created = await deps.hosting.createPrivateRepository(token, name, BACKUP_REPOSITORY_DESCRIPTION);
    }
    if (!created) return { kind: "failed", code: "name-conflict" };
    // 4. SEC-07 was checked by createPrivateRepository; check again from a fresh read.
    const confirmed = await deps.hosting.getRepository(token, created.owner, created.repo);
    if (!confirmed) return { kind: "failed", code: "not-found" };
    if (!confirmed.isPrivate) return { kind: "failed", code: "repository-not-private" };
    if (confirmed.ownerId !== accountId) return { kind: "failed", code: "invalid-response" };
    const deleteBranchOnMerge = await deps.hosting.enableDeleteBranchOnMerge(token, created.owner, created.repo);

    // 5. Register and send the first backup.
    const registered = await deps.registry.register({
      folderId: identity.id.toLowerCase(),
      kind: toFolderKind(identity.kind),
      host: deps.endpoints.kind === "github" ? "github.com" : "127.0.0.1",
      owner: created.owner,
      repo: created.repo,
      accountId,
      lastSyncedCommit: null,
      lastSyncAt: null,
      send,
      ...(includeProjects ? { includeProjects: true } : {}),
    }, root);
    if (registered.kind !== "done") return { kind: "failed", code: "unknown" };
    const sync = await runSync(root, deps, { trigger: "setup" });
    return { kind: "created", owner: created.owner, repo: created.repo, sync, deleteBranchOnMerge };
  } catch (error) {
    return { kind: "failed", code: toSyncFailure(error).code };
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch {
    return false;
  }
}
