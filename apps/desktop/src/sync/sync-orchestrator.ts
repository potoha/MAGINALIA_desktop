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
import type { CredentialStore } from "./credential-store.js";
import type { GitTransport, RemoteTarget } from "./git-transport.js";
import type { HostingEndpoints } from "./hosting-endpoints.js";
import type { HostingProvider } from "./hosting-provider.js";
import { reviewCauseFor, scanOutgoing, type BoundaryFinding, type RepositoryKind } from "./sync-data-boundary.js";
import { decideSync, type FetchedRelation } from "./sync-decision.js";
import { SyncFailure, toSyncFailure, type SyncFailureCode, type SyncLogger } from "./sync-redaction.js";
import type { SyncFolderKind, SyncRemoteEntry, SyncRemoteRegistry } from "./sync-remotes.js";
import { computeRelation, fastForwardMain, publishSquashed, readMain, writeSquashed } from "./sync-repository.js";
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
   * Extra History options for a folder, e.g. a Workdesk's validated child
   * Project directories (`excludedDirectories`), which hold their own `.git`.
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

function failureFromHistory(error: unknown): SyncFailure {
  if (error instanceof LocalRepositoryError) {
    if (error.code === "lock-held" || error.code === "changed") return new SyncFailure("lock-held");
    return new SyncFailure("local-history");
  }
  return toSyncFailure(error);
}

const MAX_DECISION_ROUNDS = 3;
/** Triggers that may move the working tree (behind → fast-forward). */
export const FAST_FORWARD_TRIGGERS: ReadonlySet<SyncTrigger> = new Set(["explicit", "project-open", "startup", "setup"]);

export function sendAllows(send: SyncSendMode, trigger: SyncTrigger): boolean {
  if (trigger === "explicit" || trigger === "setup") return true;
  if (send === "manual") return false;
  return send === "on-close" ? trigger === "shutdown" : true;
}

export async function runSync(root: string, deps: SyncDeps, options: SyncRunOptions): Promise<SyncRunResult> {
  const { logger } = deps;
  const now = deps.now ?? (() => new Date());
  try {
    // Identity and remote registration.
    let identity;
    try {
      identity = await readIdentity(root);
    } catch {
      return result(state("PENDING"), "skipped", { code: "local-history" });
    }
    const resolution = await deps.registry.resolveFolder(identity.id, root);
    if (resolution.kind === "unregistered") return result(state("NOT_CONFIGURED"), "skipped");
    if (resolution.kind === "needs-review") return result(state("NEEDS_REVIEW", "remote-missing"), "skipped");
    if (resolution.kind !== "registered") return result(state("PENDING"), "skipped", { code: "unknown" });
    const entry = resolution.entry;
    // Manual is the default: nothing talks to the network, and no file moves,
    // unless the person asked for this run or chose an automatic setting.
    if (!sendAllows(entry.send ?? "manual", options.trigger)) return result(state("PENDING"), "skipped");

    // Credentials and account (F15, F21).
    const loaded = await deps.credentials.load();
    if (loaded.status !== "ok") {
      return result(state("RECONNECT"), "skipped", { code: loaded.status === "unreadable" ? "credentials-unreadable" : "auth-required" });
    }
    if (loaded.credential.accountId !== entry.accountId) {
      return result(state("NEEDS_REVIEW", "account-mismatch"), "skipped");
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
      await createHistorySnapshot(root, await deps.historyOptions?.(root));
    } catch (error) {
      if (error instanceof LocalRepositoryError && error.code === "receive-blocked") {
        return result(state("NEEDS_REVIEW", "interrupted-receive"), "blocked", {
          code: "local-history",
          findings: error.paths.map((path) => ({ kind: "excluded" as const, path })),
        });
      }
      if (error instanceof LocalRepositoryError && (error.code === "unsafe-secret" || error.code === "unsafe-path")) {
        return result(state("NEEDS_REVIEW", "secret-detected"), "blocked", { code: "local-history" });
      }
      const failure = failureFromHistory(error);
      logger.log({ event: "checkpoint.failed", code: failure.code });
      return result(stateForFailure(failure.code), "skipped", { code: failure.code });
    }
    if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted" });

    // 3..6 under the History operation lock (SYNC-23, F8).
    return await withLocalHistoryOperation(root, "sync", async (rootReal) => {
      for (let round = 1; round <= MAX_DECISION_ROUNDS; round += 1) {
        let localHead = await readMain(rootReal);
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
            return await finish(deps, root, entry, localHead, localHead, "none", now);
          case "keep-both":
            return result(state("NEEDS_REVIEW", "diverged"), "keep-both", { localHead, remoteHead });
          case "guide-relink":
            return result(state("NEEDS_REVIEW", "remote-missing"), "guide-relink", { localHead, remoteHead });
          case "wait-for-save":
            return result(state("PENDING"), "wait-for-save", { localHead, remoteHead });
          case "fast-forward": {
            if (!remoteHead) throw new SyncFailure("invalid-response");
            // Background triggers never rewrite files under an open editor:
            // only an explicit Sync, opening a folder, or launch fast-forwards.
            if (!FAST_FORWARD_TRIGGERS.has(options.trigger)) {
              return result(state("PENDING"), "wait-for-save", { localHead, remoteHead });
            }
            const moved = await fastForwardMain(rootReal, localHead, remoteHead);
            if (!moved) return result(state("PENDING"), "wait-for-save", { localHead, remoteHead });
            if (await readMain(rootReal) !== remoteHead) throw new SyncFailure("local-history");
            return await finish(deps, root, entry, remoteHead, remoteHead, "fast-forward", now);
          }
          case "push":
          case "initial-push": {
            const kind = decision.action.kind;
            // SYNC-30/31: scan everything that would leave the machine.
            let report = await scanOutgoing(rootReal, toRepositoryKind(entry.kind), localHead, remoteHead);
            if (report.blocked && remoteHead) {
              // The cause may only be in unsent snapshots (the person has since
              // removed the file). Fold them into one snapshot of the folder as
              // it is now; no file changes, and the scan decides again.
              const squashed = await writeSquashed(rootReal, localHead, remoteHead);
              const again = await scanOutgoing(rootReal, toRepositoryKind(entry.kind), squashed, remoteHead);
              if (!again.blocked) {
                await publishSquashed(rootReal, squashed);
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
              });
            }
            // SYNC-04 / F18: the destination must still exist and be private.
            const repository = await deps.hosting.getRepository(target.token, entry.owner, entry.repo);
            if (!repository) return result(state("NEEDS_REVIEW", "remote-missing"), "guide-relink", { localHead, remoteHead });
            if (!repository.isPrivate) return result(state("NEEDS_REVIEW", "remote-public"), "blocked", { localHead, remoteHead });
            if (repository.ownerId !== entry.accountId) return result(state("NEEDS_REVIEW", "account-mismatch"), "skipped");
            // EXT-02 pre-check: the remote is still where the decision saw it.
            const before = await deps.transport.remoteMain(target, options.signal);
            if (before !== remoteHead) {
              logger.log({ event: "push.remote-moved", fields: { round } });
              continue;
            }
            try {
              await deps.transport.pushMain(rootReal, target, options.signal);
            } catch (error) {
              const failure = toSyncFailure(error);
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
              logger.log({ event: "push.verify-failed" });
              return result(state("PENDING"), kind, { code: "invalid-response", localHead, remoteHead: after });
            }
            const finished = await finish(deps, root, entry, localHead, localHead, kind, now);
            return { ...finished, warnings: report.warnings };
          }
        }
      }
      return result(state("PENDING"), "skipped", { code: "rejected" });
    });
  } catch (error) {
    const failure = error instanceof LocalRepositoryError ? failureFromHistory(error) : toSyncFailure(error);
    if (options.signal?.aborted) return result(state("PENDING"), "skipped", { code: "aborted" });
    logger.log({ event: "sync.failed", code: failure.code, fields: failure.detail === null ? {} : { status: failure.detail } });
    return result(stateForFailure(failure.code), "skipped", { code: failure.code });
  }
}

async function finish(
  deps: SyncDeps,
  root: string,
  entry: SyncRemoteEntry,
  localHead: string,
  remoteHead: string,
  action: SyncRunResult["action"],
  now: () => Date,
): Promise<SyncRunResult> {
  const lastSyncAt = now().toISOString();
  const updated: SyncRemoteEntry = { ...entry, lastSyncedCommit: localHead, lastSyncAt };
  const written = await deps.registry.register(updated, root);
  if (written.kind !== "done") deps.logger.log({ event: "registry.update-failed" });
  return result(state("SYNCED"), action, { localHead, remoteHead, lastSyncAt });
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
