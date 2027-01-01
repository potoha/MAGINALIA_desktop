/**
 * Sync orchestrator (#65 S8: SYNC-21..27, F1..F22, EXT-02).
 *
 * `runSync` performs the procedure from #65 §4 for one folder:
 *   1. flush Autosave            5. fetch, decide (decideSync)
 *   2. checkpoint saved changes  6. ahead: scan, verify private, push
 *   3. resolve remote + account     behind: fast-forward (clean tree only)
 *   4. lock (History operation)     diverged / missing: change nothing
 * It never throws and never blocks saving: every failure is folded into a
 * display state. There is no force, merge, rebase or reset anywhere, and the
 * orchestrator checks the remote's main before and after each push (EXT-02),
 * so a GitTransport implementation cannot widen the guarantees.
 */


import type { SyncSendMode } from "./sync-remotes-schema.js";
import { LocalRepositoryError, createHistorySnapshot, readIdentity, withLocalHistoryOperation, type LocalRepositoryOptions } from "../repository-local-history.js";
import { hasPendingReceive } from "../repository-receive.js";
import type { CredentialStore } from "./credential-store.js";
import type { GitTransport, RemoteTarget } from "./git-transport.js";
import type { HostingEndpoints } from "./hosting-endpoints.js";
import type { HostingProvider } from "./hosting-provider.js";
import { reviewCauseFor, scanOutgoing, type BoundaryFinding, type RepositoryKind } from "./sync-data-boundary.js";
import { decideSync, type FetchedRelation } from "./sync-decision.js";
import { SyncFailure, toSyncFailure, type SyncFailureCode, type SyncLogger } from "./sync-redaction.js";
import type { SyncFolderKind, SyncRemoteEntry, SyncRemoteRegistry } from "./sync-remotes.js";
import { computeRelation, fastForwardMain, holdsProjects, readFetchedMain, publishSquashed, readMain, writeSquashed } from "./sync-repository.js";
import type { DerivedSyncState, NeedsReviewCause } from "./sync-state.js";

export type SyncTrigger = "explicit" | "periodic" | "shutdown" | "project-open" | "startup" | "setup";

export interface SyncDeps {
  readonly registry: SyncRemoteRegistry;
  readonly credentials: CredentialStore;
  readonly hosting: HostingProvider;
  readonly transport: GitTransport;
  readonly endpoints: HostingEndpoints;
  readonly logger: SyncLogger;
  /** Flush pending Autosave writes for this folder (existing `flushAll`). */
  readonly flushSaves?: (root: string) => Promise<void>;
  /** True while the editor holds edits Autosave has not written yet. */
  readonly hasUnsavedEdits?: (root: string) => boolean;
  readonly now?: () => Date;
  /**
   * Extra History options for a folder: which of a Workdesk's validated child
   * Projects belong to it (`includedDirectories`) and which do not.
   */
  readonly historyOptions?: (root: string) => Promise<LocalRepositoryOptions | undefined>;
}

export interface SyncRunOptions {
  readonly trigger: SyncTrigger;
  readonly signal?: AbortSignal;
}

export interface SyncRunResult {
  readonly state: DerivedSyncState;
  /** Internal code of the failure, for logs and tests; never shown. */
  readonly code: SyncFailureCode | null;
  readonly action: "none" | "push" | "initial-push" | "fast-forward" | "keep-both" | "wait-for-save" | "guide-relink" | "blocked" | "skipped";
  /** Paths found by the outgoing scan, for the review screen only. */
  readonly findings: readonly BoundaryFinding[];
  readonly warnings: readonly BoundaryFinding[];
  readonly localHead: string | null;
  readonly remoteHead: string | null;
  readonly lastSyncAt: string | null;
  /** True when this run finished a previously interrupted receive. */
  readonly recoveredReceive?: boolean;
}

export function toFolderKind(kind: RepositoryKind): SyncFolderKind {
  return kind === "workbench" ? "workdesk" : kind;
}

export function toRepositoryKind(kind: SyncFolderKind): RepositoryKind {
  return kind === "workdesk" ? "workbench" : kind;
}

function state(stateName: DerivedSyncState["state"], reviewCause: NeedsReviewCause | null = null): DerivedSyncState {
  return Object.freeze({ state: stateName, reviewCause: stateName === "NEEDS_REVIEW" ? reviewCause : null });
}

function result(
  derived: DerivedSyncState,
  action: SyncRunResult["action"],
  extra: Partial<Omit<SyncRunResult, "state" | "action">> = {},
): SyncRunResult {
  return Object.freeze({
    state: derived,
    action,
    code: extra.code ?? null,
    findings: extra.findings ?? [],
    warnings: extra.warnings ?? [],
    localHead: extra.localHead ?? null,
    remoteHead: extra.remoteHead ?? null,
    lastSyncAt: extra.lastSyncAt ?? null,
    ...(extra.recoveredReceive ? { recoveredReceive: true } : {}),
  });
}

/** How a failure code is shown. Nothing here stops saving or editing (SYNC-24). */
export function stateForFailure(code: SyncFailureCode): DerivedSyncState {
  switch (code) {
    case "auth-required":
    case "credentials-unreadable":
      return state("RECONNECT");
    case "not-found":
      return state("NEEDS_REVIEW", "remote-missing");
    case "repository-not-private":
      return state("NEEDS_REVIEW", "remote-public");
    default:
      // offline, 5xx, rate limit, lock held, aborted (budget), unknown: try again later.
      return state("PENDING");
  }
}

export function failureFromHistory(error: unknown): SyncFailure {
  if (error instanceof LocalRepositoryError) {
    if (error.code === "lock-held" || error.code === "changed") return new SyncFailure("lock-held");
    return new SyncFailure("local-history");
  }
  return toSyncFailure(error);
}

/**
 * A checkpoint that cannot be made until the person changes a file (SYNC-30):
 * why, and the file to name on screen. Null for every other failure. A total or
 * count limit has no single file to blame, so it names none.
 */
export function checkpointBlock(error: unknown): { readonly cause: NeedsReviewCause; readonly findings: readonly BoundaryFinding[] } | null {
  if (!(error instanceof LocalRepositoryError)) return null;
  const secret = error.code === "unsafe-secret";
  if (!secret && !(error.code === "limits-exceeded" && error.oversize)) return null;
  return {
    cause: secret ? "secret-detected" : "file-too-large",
    findings: error.paths.map((path) => ({ kind: secret ? "secret" as const : "too-large" as const, path })),
  };
}

const MAX_DECISION_ROUNDS = 3;
/** Triggers that may move the working tree (behind → fast-forward). */
export const FAST_FORWARD_TRIGGERS: ReadonlySet<SyncTrigger> = new Set(["explicit", "project-open", "startup", "setup"]);

export function sendAllows(send: SyncSendMode, trigger: SyncTrigger, includeProjects = false): boolean {
  if (trigger === "explicit" || trigger === "setup") return true;
  // SYNC-34: a Workdesk that holds its Projects sends when the person moves on to another one, and at quit.
  if (includeProjects && (trigger === "project-open" || trigger === "shutdown")) return true;
  if (send === "manual") return false;
  return send === "on-close" ? trigger === "shutdown" : true;
}

export async function runSync(root: string, deps: SyncDeps, options: SyncRunOptions): Promise<SyncRunResult> {
  const { logger } = deps;
  const now = deps.now ?? (() => new Date());
  let recoveredReceive = false;
  try {
    // Identity and remote registration.
    let identity;
    try {
      identity = await readIdentity(root);
    } catch {
      // If a pending receive touched the .magi marker and the user moved it
      // aside as instructed, an explicit sync can still finish the recovery.
      if (options.trigger === "explicit" && await hasPendingReceive(root)) {
        try {
          recoveredReceive = await withLocalHistoryOperation(root, "sync-recover", async (_rootReal, recovered) => recovered);
          identity = await readIdentity(root);
        } catch (recoverError) {
          if (recoverError instanceof LocalRepositoryError && recoverError.code === "receive-blocked") {
            return result(state("NEEDS_REVIEW", "interrupted-receive"), "blocked", {
              code: "local-history",
              findings: recoverError.paths.map((path) => ({ kind: "excluded" as const, path })),
            });
          }
          return result(state("PENDING"), "skipped", { code: "local-history" });
        }
      } else {
        return result(state("PENDING"), "skipped", { code: "local-history" });
      }
    }
    const resolution = await deps.registry.resolveFolder(identity.id, root);
    if (resolution.kind === "unregistered") return result(state("NOT_CONFIGURED"), "skipped", { recoveredReceive });
    if (resolution.kind === "needs-review") return result(state("NEEDS_REVIEW", "remote-missing"), "skipped", { recoveredReceive });
    if (resolution.kind !== "registered") return result(state("PENDING"), "skipped", { code: "unknown", recoveredReceive });
    let entry = resolution.entry;
    // Manual is the default: nothing talks to the network, and no file moves,
    // unless the person asked for this run or chose an automatic setting.
    if (!sendAllows(entry.send ?? "manual", options.trigger, entry.includeProjects)) return result(state("PENDING"), "skipped", { recoveredReceive });

    // Credentials and account (F15, F21).
    const loaded = await deps.credentials.load();
    if (loaded.status !== "ok") {
      return result(state("RECONNECT"), "skipped", {
        code: loaded.status === "unreadable" ? "credentials-unreadable" : "auth-required",
        recoveredReceive,
      });
    }
    if (loaded.credential.accountId !== entry.accountId) {
      return result(state("NEEDS_REVIEW", "account-mismatch"), "skipped", { recoveredReceive });
    }
    const target: RemoteTarget = { url: deps.endpoints.gitUrl(entry.owner, entry.repo), token: loaded.credential.token };

    // 1. flush Autosave, 2. checkpoint saved changes (SYNC-21, SYNC-22).
    if (deps.flushSaves) {
      try {
        await deps.flushSaves(root);
      } catch {
        // A failed flush leaves unsaved edits; the decision below waits for them.
      }
    }
    try {
      if (entry.kind === "workdesk") {
        // An interrupted receive ends first: it can change which Projects the next version holds.
        if (await hasPendingReceive(root)) {
          recoveredReceive = await withLocalHistoryOperation(root, "sync-recover", async (_rootReal, recovered) => recovered) || recoveredReceive;
        }
        entry = await followRecoveredReceive(deps, root, entry);
      }
      const snapshot = await createHistorySnapshot(root, await deps.historyOptions?.(root));
      if (snapshot.recoveredReceive) recoveredReceive = true;
    } catch (error) {
      if (error instanceof LocalRepositoryError && error.code === "receive-blocked") {
        return result(state("NEEDS_REVIEW", "interrupted-receive"), "blocked", {
          code: "local-history",
          findings: error.paths.map((path) => ({ kind: "excluded" as const, path })),
        });
      }
      const blocked = checkpointBlock(error);
      if (blocked) {
        logger.log({ event: "checkpoint.blocked", fields: { findings: blocked.findings.length } });
        return result(state("NEEDS_REVIEW", blocked.cause), "blocked", { findings: blocked.findings, recoveredReceive });
      }
      if (error instanceof LocalRepositoryError && error.code === "unsafe-path") {
        return result(state("NEEDS_REVIEW", "secret-detected"), "blocked", { code: "local-history", recoveredReceive });
      }
      const failure = failureFromHistory(error);
      logger.log({ event: "checkpoint.failed", code: failure.code });
      return result(stateForFailure(failure.code), "skipped", { code: failure.code, recoveredReceive });
    }
    if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted", recoveredReceive });

    // 3..6 under the History operation lock (SYNC-23, F8).
    return await withLocalHistoryOperation(root, "sync", async (rootReal, recovered) => {
      if (recovered) recoveredReceive = true;
      for (let round = 1; round <= MAX_DECISION_ROUNDS; round += 1) {
        let localHead = await readMain(rootReal);
        const originalLocalHead = localHead;
        const fetched = await deps.transport.fetchMain(rootReal, target, options.signal).catch((error: unknown) => {
          const failure = toSyncFailure(error);
          if (failure.code === "not-found") return null;
          throw failure;
        });
        const relation: FetchedRelation = fetched === null
          ? "remote-not-found"
          : await computeRelation(rootReal, localHead, fetched.remoteHead);
        const remoteHead = fetched?.remoteHead ?? null;
        const unsaved = deps.hasUnsavedEdits?.(root) ?? false;
        const decision = decideSync({ relation, hasUnsavedEdits: unsaved, isSetup: options.trigger === "setup" || entry.lastSyncedCommit === null });
        logger.log({ event: "sync.decided", fields: { round, unsaved } , note: `${options.trigger} ${relation} ${decision.action.kind}` });

        switch (decision.action.kind) {
          case "none":
            return await finish(deps, root, entry, localHead, localHead, "none", now, recoveredReceive);
          case "keep-both":
            return result(state("NEEDS_REVIEW", "diverged"), "keep-both", { localHead, remoteHead, recoveredReceive });
          case "guide-relink":
            return result(state("NEEDS_REVIEW", "remote-missing"), "guide-relink", { localHead, remoteHead, recoveredReceive });
          case "wait-for-save":
            return result(state("PENDING"), "wait-for-save", { localHead, remoteHead, recoveredReceive });
          case "fast-forward": {
            if (!remoteHead) throw new SyncFailure("invalid-response");
            // Background triggers never rewrite files under an open editor:
            // only an explicit Sync, opening a folder, or launch fast-forwards.
            if (!FAST_FORWARD_TRIGGERS.has(options.trigger)) {
              return result(state("PENDING"), "wait-for-save", { localHead, remoteHead, recoveredReceive });
            }
            if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted", recoveredReceive });
            const moved = await fastForwardMain(rootReal, localHead, remoteHead, { keepDepartedProjects: entry.kind === "workdesk" });
            if (!moved) return result(state("PENDING"), "wait-for-save", { localHead, remoteHead, recoveredReceive });
            if (await readMain(rootReal) !== remoteHead) throw new SyncFailure("local-history");
            return await finish(deps, root, await withReceivedProjects(rootReal, entry, localHead, remoteHead), remoteHead, remoteHead, "fast-forward", now, recoveredReceive);
          }
          case "push":
          case "initial-push": {
            const kind = decision.action.kind;
            // SYNC-30/31: scan everything that would leave the machine.
            let report = await scanOutgoing(rootReal, toRepositoryKind(entry.kind), localHead, remoteHead, entry.includeProjects);
            let pendingSquash: string | null = null;
            if (report.blocked && remoteHead) {
              // The cause may only be in unsent snapshots (the person has since
              // removed the file). Prepare one snapshot of the folder as it is
              // now; wait to update `main` until all remote pre-checks pass so
              // an offline or failed push never drops local History commits.
              const squashed = await writeSquashed(rootReal, localHead, remoteHead);
              const again = await scanOutgoing(rootReal, toRepositoryKind(entry.kind), squashed, remoteHead, entry.includeProjects);
              if (!again.blocked) {
                pendingSquash = squashed;
                localHead = squashed;
                report = again;
              }
            }
            if (report.blocked) {
              logger.log({ event: "push.blocked", fields: { findings: report.findings.length } });
              return result(state("NEEDS_REVIEW", reviewCauseFor(report)), "blocked", {
                findings: report.findings,
                warnings: report.warnings,
                localHead,
                remoteHead,
                recoveredReceive,
              });
            }
            // SYNC-04 / F18: the destination must still exist and be private.
            const repository = await deps.hosting.getRepository(target.token, entry.owner, entry.repo, options.signal);
            if (!repository) return result(state("NEEDS_REVIEW", "remote-missing"), "guide-relink", { localHead: originalLocalHead, remoteHead, recoveredReceive });
            if (!repository.isPrivate) return result(state("NEEDS_REVIEW", "remote-public"), "blocked", { localHead: originalLocalHead, remoteHead, recoveredReceive });
            if (repository.ownerId !== entry.accountId) return result(state("NEEDS_REVIEW", "account-mismatch"), "skipped", { recoveredReceive });
            // EXT-02 pre-check: the remote is still where the decision saw it.
            const before = await deps.transport.remoteMain(target, options.signal);
            if (before !== remoteHead) {
              logger.log({ event: "push.remote-moved", fields: { round } });
              continue;
            }
            if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted", recoveredReceive });
            if (pendingSquash) {
              await publishSquashed(rootReal, pendingSquash);
            }
            try {
              await deps.transport.pushMain(rootReal, target, options.signal);
            } catch (error) {
              const failure = toSyncFailure(error);
              if (pendingSquash) {
                const confirmedUnchanged = failure.code === "rejected"
                  || await deps.transport.remoteMain(target, options.signal).then((head) => head === remoteHead, () => false);
                if (confirmedUnchanged) {
                  await publishSquashed(rootReal, originalLocalHead);
                  localHead = originalLocalHead;
                }
              }
              if (failure.code === "rejected" && round < MAX_DECISION_ROUNDS) {
                // F6: the remote moved first. Fetch and decide again; never force.
                logger.log({ event: "push.rejected", fields: { round } });
                continue;
              }
              throw failure;
            }
            // EXT-02 post-check: the remote's main is exactly our main.
            const after = await deps.transport.remoteMain(target, options.signal);
            if (after !== localHead) {
              if (pendingSquash && after === remoteHead) {
                await publishSquashed(rootReal, originalLocalHead);
                localHead = originalLocalHead;
              }
              logger.log({ event: "push.verify-failed" });
              return result(state("PENDING"), kind, { code: "invalid-response", localHead, remoteHead: after, recoveredReceive });
            }
            const finished = await finish(deps, root, entry, localHead, localHead, kind, now, recoveredReceive);
            return { ...finished, warnings: report.warnings };
          }
        }
      }
      return result(state("PENDING"), "skipped", { code: "rejected", recoveredReceive });
    });
  } catch (error) {
    const failure = error instanceof LocalRepositoryError ? failureFromHistory(error) : toSyncFailure(error);
    if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted", recoveredReceive });
    logger.log({ event: "sync.failed", code: failure.code, fields: failure.detail === null ? {} : { status: failure.detail } });
    return result(stateForFailure(failure.code), "skipped", { code: failure.code, recoveredReceive });
  }
}

/** Another device decides whether the Workdesk carries its Projects: follow it when that changed. */
async function withReceivedProjects(rootReal: string, entry: SyncRemoteEntry, before: string, after: string): Promise<SyncRemoteEntry> {
  if (entry.kind !== "workdesk") return entry;
  const holds = await holdsProjects(rootReal, after);
  if (holds === await holdsProjects(rootReal, before)) return entry;
  const { includeProjects: _previous, ...rest } = entry;
  return holds ? { ...rest, includeProjects: true } : rest;
}

/** The same after a receive that was finished outside a run, which never reached `finish`. */
async function followRecoveredReceive(deps: SyncDeps, root: string, entry: SyncRemoteEntry): Promise<SyncRemoteEntry> {
  if (entry.lastSyncedCommit === null) return entry;
  const head = await readMain(root);
  if (head === entry.lastSyncedCommit || head !== await readFetchedMain(root)) return entry;
  const followed = await withReceivedProjects(root, entry, entry.lastSyncedCommit, head);
  if (followed !== entry) await deps.registry.register(followed, root);
  return followed;
}

async function finish(
  deps: SyncDeps,
  root: string,
  entry: SyncRemoteEntry,
  localHead: string,
  remoteHead: string,
  action: SyncRunResult["action"],
  now: () => Date,
  recoveredReceive = false,
): Promise<SyncRunResult> {
  const lastSyncAt = now().toISOString();
  const updated: SyncRemoteEntry = { ...entry, lastSyncedCommit: localHead, lastSyncAt };
  const written = await deps.registry.register(updated, root);
  if (written.kind !== "done") deps.logger.log({ event: "registry.update-failed" });
  return result(state("SYNCED"), action, { localHead, remoteHead, lastSyncAt, recoveredReceive });
}

/**
 * Run with a time budget (shutdown, F16). When the budget runs out the run is
 * cancelled and reported as PENDING; the caller never waits longer.
 */
export async function runSyncWithBudget(root: string, deps: SyncDeps, trigger: SyncTrigger, budgetMs: number): Promise<SyncRunResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SyncRunResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(result(state("PENDING"), "skipped", { code: "aborted" }));
    }, budgetMs);
  });
  try {
    return await Promise.race([runSync(root, deps, { trigger, signal: controller.signal }), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
