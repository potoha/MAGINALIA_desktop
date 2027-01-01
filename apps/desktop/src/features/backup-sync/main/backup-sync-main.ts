/**
 * Main-process composition of backup / Sync (#65 S9).
 *
 * Builds the Sync dependencies (credential store over Electron safeStorage,
 * machine-local registry in userData, hosting endpoints), owns the
 * scheduler, and answers the renderer's IPC with enums and fixed wording
 * only. It never imports Electron: the host passes `ipcMain`, `safeStorage`,
 * `shell.openExternal` and `dialog` in.
 */

import path from "node:path";

import type { FetchLike } from "../../../sync/device-flow";
import { SafeStorageCredentialStore, type EncryptionBackend } from "../../../sync/credential-store";
import { IsomorphicGitTransport } from "../../../sync/git-transport";
import { githubEndpoints, loopbackTestEndpoints, type HostingEndpoints } from "../../../sync/hosting-endpoints";
import { GitHubHostingProvider, type HostingRepository } from "../../../sync/hosting-provider";
import { beginSignIn, disconnect, type SignInSession } from "../../../sync/sync-auth";
import type { BoundaryFinding } from "../../../sync/sync-data-boundary";
import { describeSyncState } from "../../../sync/sync-messages";
import type { LocalRepositoryOptions } from "../../../repository-local-history";
import type { SyncDeps, SyncRunResult } from "../../../sync/sync-orchestrator";
import { createSyncLogger, toSyncFailure, type SyncFailureCode } from "../../../sync/sync-redaction";
import type { SyncRemoteEntry, SyncSendMode } from "../../../sync/sync-remotes-schema";
import { SyncRemoteRegistry } from "../../../sync/sync-remotes";
import { listRestoreCandidates, restoreBackup } from "../../../sync/sync-restore";
import { SyncScheduler } from "../../../sync/sync-scheduler";
import { readMain } from "../../../sync/sync-repository";
import { setupBackupDestination, type SetupOutcome } from "../../../sync/sync-setup";
import type { DerivedSyncState } from "../../../sync/sync-state";
import { hasUnrecordedChanges, readIdentity } from "../../../repository-local-history";
import { hasPendingReceive } from "../../../repository-receive";
import {
  BACKUP_CHANGED_CHANNEL,
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_ACCEPT_DOCUMENT_CHANNEL,
  BACKUP_DISCONNECT_CHANNEL,
  BACKUP_PEEK_DOCUMENT_CHANNEL,
  BACKUP_RECEIVED_CHANNEL,
  BACKUP_SET_INCLUDE_PROJECTS_CHANNEL,
  BACKUP_SET_SEND_CHANNEL,
  isBackupAcceptRequest,
  isBackupCreateRequest,
  isBackupDocumentRequest,
  isBackupIncludeProjectsRequest,
  isBackupSendRequest,
  BACKUP_FOLDER_OPENED_CHANNEL,
  BACKUP_NOTE_SAVED_CHANNEL,
  BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL,
  BACKUP_RESTORE_CHANNEL,
  BACKUP_RESTORE_LIST_CHANNEL,
  BACKUP_SIGN_IN_BEGIN_CHANNEL,
  BACKUP_SIGN_IN_CANCEL_CHANNEL,
  BACKUP_SIGN_IN_WAIT_CHANNEL,
  BACKUP_STATUS_CHANNEL,
  BACKUP_SYNC_NOW_CHANNEL,
  isBackupNoteSavedRequest,
  isBackupProjectRequest,
  isBackupRestoreRequest,
  isBackupSyncNowRequest,
  backupTargetOf,
  type BackupActionResult,
  type BackupProjectRequest,
  type BackupTarget,
  type BackupRestoreListResult,
  type BackupSignInBeginResult,
  type BackupSignInWaitResult,
  type BackupStatusView
} from "../shared/ipc-contract";

interface InvokeEvent {
  readonly sender: object;
}

export interface BackupIpcMainLike {
  handle(channel: string, listener: (event: InvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface RegisterBackupSyncMainOptions {
  readonly ipcMain: BackupIpcMainLike;
  readonly getUserDataPath: () => string;
  readonly safeStorage: EncryptionBackend;
  /** `shell.openExternal`; only ever called with the fixed verification or settings page. */
  readonly openExternal: (url: string) => Promise<void>;
  /** Folder chooser for restore; returns an absolute path or null. */
  readonly chooseEmptyFolder: (sender: object) => Promise<string | null>;
  readonly resolveProjectRoot: (owner: object, projectId: string) => Promise<{ kind: string; canonicalRoot?: string }>;
  /**
   * Root of the Workdesk or the Private Shelf this window uses, or null.
   * Resolved here in the main process; the renderer never names a path.
   */
  readonly resolveFolderRoot?: (owner: object, target: Exclude<BackupTarget, "project">) => Promise<string | null>;
  /** A Workdesk's validated child Projects, split by what its History records. */
  readonly workdeskZones?: (root: string, policy: WorkdeskBackupPolicy) => Promise<WorkdeskZones>;
  /** Write into the Workdesk which Projects have a backup of their own, for its other devices. */
  readonly recordIndependentProjects?: (root: string, projectIds: ReadonlySet<string>) => Promise<void>;
  /** Called after Sync moved a Workdesk or Shelf forward, so its service can re-read the files. */
  readonly afterFastForward?: (owner: object, target: Exclude<BackupTarget, "project">) => Promise<void>;
  readonly isTrustedSender: (sender: object) => boolean;
  /** Opened documents, so a receive can be shown without reopening them. */
  readonly documents?: {
    changedOnDisk(owner: object, underRoot?: string): Promise<readonly string[]>;
    peek(owner: object, sessionId: string): Promise<string | null>;
    accept(owner: object, sessionId: string, text: string): Promise<boolean>;
  };
  /** `app.isPackaged`: the loopback test host can be used only in unpackaged builds. */
  readonly isPackaged: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
}

/** Which child Projects a Workdesk's one backup holds. Null (no backup): none, as before. */
export type WorkdeskBackupPolicy = { readonly include: boolean; readonly independent: ReadonlySet<string> } | null;

/** Directories are `projects/<folder>`. */
export interface WorkdeskZones extends Pick<LocalRepositoryOptions, "excludedDirectories" | "includedDirectories"> {
  readonly projects?: { readonly total: number; readonly independent: number };
}

export interface BackupSyncMainRegistration {
  readonly scheduler: SyncScheduler;
  /** Await from before-quit after Autosave flushed; resolves within the budget. */
  shutdown(): Promise<void>;
  /** History options of a folder, the same for its local versions as for its backup. */
  historyOptions(root: string): Promise<WorkdeskZones | undefined>;
  /** A save the main process wrote into this folder. */
  noteSaved(root: string): void;
  /** Re-enable scheduling if before-quit is aborted after shutdown(). */
  resume(): void;
  dispose(): void;
}

const CHANNELS = [
  BACKUP_STATUS_CHANNEL, BACKUP_SIGN_IN_BEGIN_CHANNEL, BACKUP_SIGN_IN_WAIT_CHANNEL, BACKUP_SIGN_IN_CANCEL_CHANNEL,
  BACKUP_CREATE_DESTINATION_CHANNEL, BACKUP_SET_INCLUDE_PROJECTS_CHANNEL, BACKUP_SET_SEND_CHANNEL, BACKUP_PEEK_DOCUMENT_CHANNEL, BACKUP_ACCEPT_DOCUMENT_CHANNEL, BACKUP_SYNC_NOW_CHANNEL, BACKUP_DISCONNECT_CHANNEL, BACKUP_NOTE_SAVED_CHANNEL,
  BACKUP_FOLDER_OPENED_CHANNEL, BACKUP_RESTORE_LIST_CHANNEL, BACKUP_RESTORE_CHANNEL, BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL
] as const;

/** Fixed wording for failure codes (setup screen may name the hosting service). */
export const FAILURE_MESSAGES: Readonly<Record<SyncFailureCode, string>> = Object.freeze({
  offline: "接続できませんでした。ネットワークを確認して、もう一度お試しください。",
  "auth-required": "再接続が必要です。",
  "not-found": "バックアップ先が見つかりません。",
  rejected: "バックアップ先が先に更新されていました。少し待ってから、もう一度お試しください。",
  "rate-limited": "混み合っています。しばらく待ってから、もう一度お試しください。",
  "server-error": "バックアップ先が一時的に応答していません。しばらく待ってから、もう一度お試しください。",
  "too-large": "サイズが大きすぎるファイルがあり、バックアップできません。",
  "lock-held": "履歴の保存中です。少し待ってから、もう一度お試しください。",
  "encryption-unavailable": "この環境では接続情報を安全に保存できないため、バックアップを始められません。",
  "credentials-unreadable": "接続情報を読み取れませんでした。再接続してください。",
  "device-flow-expired": "確認コードの有効期限が切れました。もう一度「バックアップ・共有を始める」からやり直してください。",
  "device-flow-denied": "GitHub での承認が取り消されました。",
  "device-flow-disabled": "このビルドではバックアップを利用できません（接続の設定がありません）。",
  "device-flow-cancelled": "接続を中止しました。",
  "invalid-response": "予期しない応答がありました。しばらく待ってから、もう一度お試しください。",
  "repository-not-private": "バックアップ先が非公開ではありません。GitHub の設定で非公開に戻してください。",
  "name-conflict": "バックアップ先の名前を決められませんでした。",
  "local-history": "このフォルダの履歴を確認できませんでした。",
  aborted: "時間内に終わらなかったため、次の機会に同期します。",
  unknown: "うまくいきませんでした。もう一度お試しください。"
});

function setupMessage(outcome: SetupOutcome): { ok: boolean; message: string } {
  switch (outcome.kind) {
    case "created":
      return outcome.sync.state.state === "SYNCED"
        ? { ok: true, message: "バックアップ先を作成し、最初のバックアップを送りました。" }
        : { ok: true, message: "バックアップ先を作成しました。最初のバックアップは次の同期で送ります。" };
    case "history-blocked":
      return { ok: false, message: "過去の履歴にバックアップの対象にしない内容（取り込んだ資料・画像・PDF など）がすでに含まれているため、履歴を書き換えずに安全のためバックアップ先を作成しませんでした。" };
    case "checkpoint-blocked":
      return outcome.cause === "secret-detected"
        ? { ok: false, message: "パスワードや鍵のような内容が含まれている可能性があるため、バックアップ先を作成しませんでした。該当する内容を取り除いてから、もう一度作成してください。" }
        : { ok: false, message: "ファイルが大きすぎるか多すぎるため、バックアップ先を作成しませんでした。大きなファイルはバックアップに含まれないフォルダ（プロジェクトなら assets）へ移してから、もう一度作成してください。" };
    case "existing-repository":
      return { ok: false, message: "このフォルダのバックアップ先がすでにあります。「別の端末・以前のバックアップから復元」をお使いください。" };
    case "already-registered":
      return { ok: true, message: "このフォルダはすでにバックアップを設定済みです。" };
    case "needs-review":
      return { ok: false, message: "このフォルダは、以前に別の場所で設定されたフォルダのコピーか、移動したフォルダです。" };
    case "failed":
      return { ok: false, message: FAILURE_MESSAGES[outcome.code] };
  }
}

const OPEN_FIRST: Readonly<Record<BackupTarget, { create: string; sync: string }>> = Object.freeze({
  project: { create: "バックアップするプロジェクトを開いてください。", sync: "同期するプロジェクトを開いてください。" },
  workdesk: { create: "Workdesk を開いてから、もう一度実行してください。", sync: "Workdesk を開いてから、もう一度実行してください。" },
  shelf: { create: "書架を設定してから、もう一度実行してください。", sync: "書架を設定してから、もう一度実行してください。" }
});

function runDetail(run: SyncRunResult | null): string | null {
  if (!run) return null;
  switch (run.action) {
    case "push":
    case "initial-push":
      return "この端末の変更を送りました。";
    case "fast-forward":
      return "別の端末の変更を読み込みました。";
    case "wait-for-save":
      return "別の端末の変更があります。「今すぐ同期」で読み込みます。";
    default:
      return run.code ? FAILURE_MESSAGES[run.code] : null;
  }
}

export function selectEndpoints(isPackaged: boolean, env: NodeJS.ProcessEnv): HostingEndpoints {
  const testHost = env.MAGINALIA_TEST_SYNC_HOST;
  if (!isPackaged && testHost) {
    return loopbackTestEndpoints(testHost, env.MAGINALIA_TEST_SYNC_CLIENT_ID ?? "");
  }
  return githubEndpoints();
}

export function registerBackupSyncMain(options: RegisterBackupSyncMainOptions): BackupSyncMainRegistration {
  const env = options.env ?? process.env;
  const endpoints = selectEndpoints(options.isPackaged, env);
  const fetchImpl = fetch as unknown as FetchLike;
  let deps: SyncDeps | null = null;
  let credentials: SafeStorageCredentialStore | null = null;
  let tokenForRedaction: string | null = null;

  const logger = createSyncLogger(options.log ?? ((line) => console.info(line)), () => (tokenForRedaction ? [tokenForRedaction] : []));
  const unsavedByRoot = new Map<string, boolean>();

  function ensureDeps(): SyncDeps & { credentials: SafeStorageCredentialStore } {
    if (!deps || !credentials) {
      const userData = options.getUserDataPath();
      credentials = new SafeStorageCredentialStore(userData, options.safeStorage);
      deps = {
        registry: new SyncRemoteRegistry(userData),
        credentials,
        hosting: new GitHubHostingProvider(endpoints, fetchImpl),
        transport: new IsomorphicGitTransport(endpoints),
        endpoints,
        logger,
        hasUnsavedEdits: (root) => unsavedByRoot.get(root) === true,
        historyOptions
      };
    }
    return deps as SyncDeps & { credentials: SafeStorageCredentialStore };
  }

  // The scheduler is created lazily too, but its object must exist for callers.
  let schedulerInstance: SyncScheduler | null = null;
  const notifiedRuns = new WeakSet<SyncRunResult>();
  const pendingReceived = new Map<SyncRunResult, Promise<void>>();

  function notifyReceived(root: string, run: SyncRunResult, fallbackOwner?: object): Promise<void> {
    const existing = pendingReceived.get(run);
    if (existing) return existing;
    if (notifiedRuns.has(run)) return Promise.resolve();
    const folder = folderOwners.get(root);
    const owner = folder?.owner ?? fallbackOwner;
    if (!owner) return Promise.resolve();
    notifiedRuns.add(run);
    const promise = (async () => {
      await showReceived(owner, root).catch(() => undefined);
      if (folder && folder.target !== "project" && options.afterFastForward) {
        await options.afterFastForward(owner, folder.target).catch(() => undefined);
      }
    })().finally(() => {
      pendingReceived.delete(run);
    });
    pendingReceived.set(run, promise);
    return promise;
  }

  function scheduler(): SyncScheduler {
    if (!schedulerInstance) {
      schedulerInstance = new SyncScheduler(ensureDeps(), { sendMode: async (root) => (await entryFor(root))?.send ?? "manual" });
      schedulerInstance.onStateChange((root, _state, run) => {
        const watcher = folderOwners.get(root)?.owner as { send?: (channel: string) => void; isDestroyed?: () => boolean } | undefined;
        if (watcher && !watcher.isDestroyed?.()) watcher.send?.(BACKUP_CHANGED_CHANNEL);
        if ((run?.action !== "fast-forward" && !run?.recoveredReceive) || !run) return;
        void notifyReceived(root, run);
      });
    }
    return schedulerInstance;
  }

  async function showReceived(owner: object, root?: string): Promise<void> {
    const changed = await options.documents?.changedOnDisk(owner, root) ?? [];
    const sender = owner as { send?: (channel: string, value: unknown) => void; isDestroyed?: () => boolean };
    if (changed.length > 0 && !sender.isDestroyed?.()) sender.send?.(BACKUP_RECEIVED_CHANNEL, changed);
  }

  async function entryFor(root: string) {
    const identity = await readIdentity(root);
    const resolution = await ensureDeps().registry.resolveFolder(identity.id, root);
    return resolution.kind === "registered" ? resolution.entry : null;
  }

  /** Change settings of a registered folder; null when it has no destination or could not be saved. */
  async function saveEntry(root: string, change: Partial<Pick<SyncRemoteEntry, "send" | "includeProjects">>): Promise<SyncRemoteEntry | null> {
    const entry = await entryFor(root);
    if (!entry) return null;
    const { includeProjects: _dropped, ...rest } = { ...entry, ...change };
    const updated: SyncRemoteEntry = { ...rest, ...("includeProjects" in change ? change : entry).includeProjects ? { includeProjects: true } : {} };
    return (await ensureDeps().registry.register(updated, root)).kind === "done" ? updated : null;
  }

  async function syncUnsentFlag(root: string, entry: { readonly send?: SyncSendMode; readonly lastSyncedCommit: string | null }): Promise<void> {
    if ((entry.send ?? "manual") === "manual") return;
    const head = await readMain(root).catch(() => null);
    if (head && head !== entry.lastSyncedCommit) scheduler().markUnsent(root);
  }

  /** Set while a destination is being created, before the setting is stored. */
  const includeAtSetup = new Set<string>();

  /** Projects whose own first backup arrived. Until then the Workdesk keeps holding them. */
  async function independentProjects(): Promise<ReadonlySet<string>> {
    const loaded = await ensureDeps().registry.load();
    if (loaded.kind !== "loaded") throw new Error("registry unreadable");
    return new Set(loaded.records.filter((record) => record.kind === "project" && record.lastSyncedCommit !== null).map((record) => record.folderId.toLowerCase()));
  }

  async function workdeskPolicy(root: string): Promise<WorkdeskBackupPolicy> {
    const include = includeAtSetup.has(root) || (await entryFor(root))?.includeProjects;
    if (include === undefined && !await entryFor(root)) return null;
    return { include: include === true, independent: await independentProjects() };
  }

  async function zonesOf(root: string): Promise<WorkdeskZones | undefined> {
    if (!options.workdeskZones || (await readIdentity(root)).kind !== "workbench") return undefined;
    return options.workdeskZones(root, await workdeskPolicy(root));
  }

  /** For a version about to be recorded: first note which Projects left. */
  async function historyOptions(root: string): Promise<WorkdeskZones | undefined> {
    if (options.recordIndependentProjects && (await readIdentity(root)).kind === "workbench") {
      const policy = await workdeskPolicy(root);
      if (policy?.include) await options.recordIndependentProjects(root, policy.independent);
    }
    return zonesOf(root);
  }

  /** Child Project roots last seen held by a Workdesk's backup, and that Workdesk. */
  const heldBy = new Map<string, string>();

  /** The Workdesk whose backup holds this Project, or null when it stands on its own. */
  async function holdingWorkdesk(owner: object, projectRoot: string): Promise<string | null> {
    heldBy.delete(projectRoot);
    if ((await entryFor(projectRoot).catch(() => null))?.lastSyncedCommit) return null;
    const workdesk = await options.resolveFolderRoot?.(owner, "workdesk").catch(() => null);
    if (!workdesk || path.relative(path.join(workdesk, "projects"), projectRoot) !== path.basename(projectRoot)) return null;
    const zones = await entryFor(workdesk).then((entry) => entry?.includeProjects ? zonesOf(workdesk) : undefined).catch(() => undefined);
    if (!zones?.includedDirectories?.has(`projects/${path.basename(projectRoot)}`)) return null;
    heldBy.set(projectRoot, workdesk);
    return workdesk;
  }

  let startupChecked = false;
  async function ensureStartupWatched(owner: object): Promise<void> {
    if (startupChecked) return;
    startupChecked = true;
    for (const target of ["workdesk", "shelf"] as const) {
      const folder = await rootFor(owner, { projectId: null, target });
      if (!folder) continue;
      const entry = await entryFor(folder).catch(() => null);
      if (!entry) continue;
      scheduler().watch(folder);
      scheduler().start();
      await syncUnsentFlag(folder, entry);
      scheduler().folderOpened(folder, "startup");
    }
  }

  async function isRegistered(root: string): Promise<boolean> {
    try {
      const identity = await readIdentity(root);
      return (await ensureDeps().registry.resolveFolder(identity.id, root)).kind === "registered";
    } catch {
      return false;
    }
  }

  let signIn: SignInSession | null = null;
  let restoreListing: readonly HostingRepository[] = [];
  const setupInFlight = new Set<string>();
  /** Owner and kind of each folder root seen, for re-reading after a fast-forward. */
  const folderOwners = new Map<string, { owner: object; target: BackupTarget }>();

  /** The folder that is synced for a request: a Project held by its Workdesk's backup goes with the Workdesk. */
  async function syncedRootFor(sender: object, request: BackupProjectRequest): Promise<{ root: string | null; held: boolean }> {
    const own = await rootFor(sender, request);
    if (own === null || backupTargetOf(request) !== "project" || await holdingWorkdesk(sender, own) === null) return { root: own, held: false };
    const root = await rootFor(sender, { projectId: null, target: "workdesk" });
    return root === null ? { root: own, held: false } : { root, held: true };
  }

  async function rootFor(sender: object, request: BackupProjectRequest): Promise<string | null> {
    const target = backupTargetOf(request);
    try {
      if (target === "project") {
        if (request.projectId === null) return null;
        const resolved = await options.resolveProjectRoot(sender, request.projectId);
        if (resolved.kind !== "resolved" || typeof resolved.canonicalRoot !== "string") return null;
        // On the Workdesk's own screen, what is open is the Workdesk itself.
        const workdesk = await options.resolveFolderRoot?.(sender, "workdesk").catch(() => null);
        if (workdesk === resolved.canonicalRoot) return await rootFor(sender, { projectId: null, target: "workdesk" });
        folderOwners.set(resolved.canonicalRoot, { owner: sender, target });
        return resolved.canonicalRoot;
      }
      const root = options.resolveFolderRoot ? await options.resolveFolderRoot(sender, target) : null;
      if (typeof root !== "string" || root.length === 0) return null;
      // The folder must really be of the asked kind (Workdesk = "workbench" in .magi),
      // unless a pending receive journal exists and the user moved .magi aside to recover.
      let identity;
      try {
        identity = await readIdentity(root);
      } catch {
        if (await hasPendingReceive(root)) {
          folderOwners.set(root, { owner: sender, target });
          return root;
        }
        return null;
      }
      if (identity.kind !== (target === "workdesk" ? "workbench" : "shelf")) return null;
      folderOwners.set(root, { owner: sender, target });
      if (await isRegistered(root)) {
        scheduler().watch(root);
        scheduler().start();
      }
      return root;
    } catch {
      return null;
    }
  }

  /** Create one folder's destination and send its first backup; null while that is already under way. */
  async function createDestination(root: string, target: BackupTarget, send: SyncSendMode, includeProjects = false): Promise<SetupOutcome | null> {
    if (setupInFlight.has(root)) return null;
    setupInFlight.add(root);
    if (includeProjects) includeAtSetup.add(root);
    try {
      const outcome = await setupBackupDestination(root, ensureDeps(), send, includeProjects);
      if (outcome.kind === "created") {
        scheduler().recordResult(root, outcome.sync);
        scheduler().start();
        if (target !== "project") scheduler().watch(root);
      }
      return outcome;
    } finally {
      setupInFlight.delete(root);
      includeAtSetup.delete(root);
    }
  }

  async function projectsView(root: string): Promise<BackupStatusView["projects"]> {
    const include = (await entryFor(root).catch(() => null))?.includeProjects === true;
    try {
      // What the choice covers, whether or not it is on.
      const zones = await options.workdeskZones?.(root, { include: true, independent: await independentProjects() });
      if (!zones?.projects) return null;
      const { total, independent } = zones.projects;
      const included = zones.includedDirectories?.size ?? 0;
      return Object.freeze({ include, included, independent, outside: Math.max(0, total - included - independent) });
    } catch {
      return Object.freeze({ include, included: 0, independent: 0, outside: 0 });
    }
  }

  async function statusFor(root: string | null, run: SyncRunResult | null = null, extraFindings?: readonly BoundaryFinding[], heldByWorkdesk = false): Promise<BackupStatusView> {
    const d = ensureDeps();
    const availableBuild = endpoints.clientId.length > 0;
    const encryption = d.credentials.isAvailable();
    const loaded = await d.credentials.load();
    tokenForRedaction = loaded.status === "ok" ? loaded.credential.token : null;
    let derived: DerivedSyncState = { state: "NOT_CONFIGURED", reviewCause: null };
    let lastSyncAt: string | null = null;
    let send: SyncSendMode | null = null;
    let unsent = false;
    const last = run ?? (root ? scheduler().lastResult(root) : null);
    if (root) {
      try {
        const identity = await readIdentity(root);
        const resolution = await d.registry.resolveFolder(identity.id, root);
        if (resolution.kind === "registered") {
          lastSyncAt = resolution.entry.lastSyncAt;
          send = resolution.entry.send ?? "manual";
          if (loaded.status !== "ok") derived = { state: "RECONNECT", reviewCause: null };
          else if (loaded.credential.accountId !== resolution.entry.accountId) derived = { state: "NEEDS_REVIEW", reviewCause: "account-mismatch" };
          else derived = last ? last.state : { state: "PENDING", reviewCause: null };
          const synced = resolution.entry.lastSyncedCommit;
          try {
            unsent = synced === null || await readMain(root) !== synced
              || await hasUnrecordedChanges(root, await zonesOf(root));
          } catch {
            // It cannot be compared with History (an oversized file, or mid-write):
            // never let the footer say it was sent.
            unsent = true;
          }
          if (scheduler().isRunning(root)) derived = { state: "SYNCING", reviewCause: null };
        } else if (resolution.kind === "needs-review") {
          derived = { state: "NEEDS_REVIEW", reviewCause: "remote-missing" };
        }
      } catch {
        derived = await hasPendingReceive(root)
          ? (last ? last.state : { state: "NEEDS_REVIEW", reviewCause: "interrupted-receive" })
          : { state: "NOT_CONFIGURED", reviewCause: null };
      }
    }
    const view = describeSyncState(derived);
    const folder = root ? folderOwners.get(root) : undefined;
    return Object.freeze({
      projects: root && folder?.target === "workdesk" && !heldByWorkdesk ? await projectsView(root) : null,
      heldByWorkdesk,
      available: availableBuild && encryption,
      unavailableReason: !availableBuild ? "not-configured-build" : !encryption ? "encryption-unavailable" : null,
      connected: loaded.status === "ok",
      accountLogin: loaded.status === "ok" ? loaded.credential.login : null,
      hasFolder: root !== null,
      state: derived.state,
      unsent,
      send,
      reviewCause: derived.reviewCause,
      label: view.label,
      note: view.note,
      lastSyncAt: last?.lastSyncAt ?? lastSyncAt,
      detail: runDetail(last),
      findings: (run?.findings ?? extraFindings ?? last?.findings ?? []).map((finding) => finding.path).slice(0, 50)
    });
  }

  function guarded<T>(fallback: T, handler: (event: InvokeEvent, ...args: unknown[]) => Promise<T>) {
    return async (event: InvokeEvent, ...args: unknown[]): Promise<T> => {
      if (!options.isTrustedSender(event.sender)) return fallback;
      try {
        return await handler(event, ...args);
      } catch (error) {
        logger.log({ event: "ipc.failed", code: toSyncFailure(error).code });
        return fallback;
      }
    };
  }

  const unavailableStatus: BackupStatusView = Object.freeze({
    available: false, unavailableReason: null, connected: false, accountLogin: null, hasFolder: false,
    state: "NOT_CONFIGURED", unsent: false, send: null, reviewCause: null, label: "バックアップは未設定です", note: null, lastSyncAt: null, detail: null, findings: [], projects: null, heldByWorkdesk: false
  });
  const genericError = { kind: "error", message: FAILURE_MESSAGES.unknown, status: null } as const;

  const { ipcMain } = options;
  ipcMain.handle(BACKUP_STATUS_CHANNEL, guarded<BackupStatusView>(unavailableStatus, async (event, request) => {
    if (!isBackupProjectRequest(request)) return unavailableStatus;
    const { root, held } = await syncedRootFor(event.sender, request);
    void ensureStartupWatched(event.sender).catch(() => undefined);
    return statusFor(root, null, undefined, held);
  }));

  ipcMain.handle(BACKUP_SIGN_IN_BEGIN_CHANNEL, guarded<BackupSignInBeginResult>({ kind: "error", message: FAILURE_MESSAGES.unknown }, async () => {
    signIn?.cancel();
    signIn = null;
    try {
      const d = ensureDeps();
      const session = await beginSignIn({ endpoints, fetch: fetchImpl, hosting: d.hosting, credentials: d.credentials });
      signIn = session;
      // Fixed page from the endpoint table, validated in requestDeviceCode.
      await options.openExternal(session.prompt.verificationUri).catch(() => undefined);
      return { kind: "started", userCode: session.prompt.userCode, expiresAt: session.prompt.expiresAt };
    } catch (error) {
      return { kind: "error", message: FAILURE_MESSAGES[toSyncFailure(error).code] };
    }
  }));

  ipcMain.handle(BACKUP_SIGN_IN_WAIT_CHANNEL, guarded<BackupSignInWaitResult>({ kind: "error", message: FAILURE_MESSAGES.unknown }, async () => {
    const session = signIn;
    if (!session) return { kind: "error", message: FAILURE_MESSAGES["device-flow-cancelled"] };
    try {
      const done = await session.complete();
      return { kind: "connected", accountLogin: done.login, accountChanged: done.accountChanged };
    } catch (error) {
      return { kind: "error", message: FAILURE_MESSAGES[toSyncFailure(error).code] };
    } finally {
      if (signIn === session) signIn = null;
    }
  }));

  ipcMain.handle(BACKUP_SIGN_IN_CANCEL_CHANNEL, guarded<void>(undefined, async () => {
    signIn?.cancel();
    signIn = null;
  }));

  ipcMain.handle(BACKUP_CREATE_DESTINATION_CHANNEL, guarded<BackupActionResult>(genericError, async (event, request) => {
    if (!isBackupCreateRequest(request)) return genericError;
    const root = await rootFor(event.sender, request);
    if (!root) return { kind: "error", message: OPEN_FIRST[backupTargetOf(request)].create, status: null };
    const workdesk = backupTargetOf(request) === "project" ? await holdingWorkdesk(event.sender, root) : null;
    const outcome = await createDestination(root, backupTargetOf(request), request.send, request.includeProjects === true);
    if (!outcome) return genericError;
    const message = setupMessage(outcome);
    const status = await statusFor(
      root,
      outcome.kind === "created" ? outcome.sync : null,
      outcome.kind === "history-blocked" || outcome.kind === "checkpoint-blocked" ? outcome.findings : undefined
    );
    if (outcome.kind === "created" && workdesk && outcome.sync.state.state === "SYNCED") {
      heldBy.delete(root);
      // The Workdesk's next version leaves it out; nothing has to be pressed when it is sent automatically.
      scheduler().markUnsent(workdesk);
      return { kind: "done", message: `${message.message}Workdesk のバックアップからは、次に Workdesk を同期したときに外れます。`, status };
    }
    return message.ok ? { kind: "done", message: message.message, status } : { kind: "error", message: message.message, status };
  }));

  ipcMain.handle(BACKUP_SET_SEND_CHANNEL, guarded<BackupActionResult>(genericError, async (event, request) => {
    if (!isBackupSendRequest(request)) return genericError;
    const { root, held } = await syncedRootFor(event.sender, request);
    const updatedEntry = root ? await saveEntry(root, { send: request.send }) : null;
    if (!root || !updatedEntry) return genericError;
    scheduler().start();
    await syncUnsentFlag(root, updatedEntry);
    return { kind: "done", message: held ? "Workdesk の送り方を変更しました。" : "送り方を変更しました。", status: await statusFor(root, null, undefined, held) };
  }));

  ipcMain.handle(BACKUP_SET_INCLUDE_PROJECTS_CHANNEL, guarded<BackupActionResult>(genericError, async (event, request) => {
    if (!isBackupIncludeProjectsRequest(request)) return genericError;
    const root = await rootFor(event.sender, { projectId: null, target: "workdesk" });
    if (!root || !await saveEntry(root, { includeProjects: request.include ? true : undefined })) return genericError;
    return {
      kind: "done",
      message: request.include
        ? "次の同期から、中のプロジェクトも Workdesk のバックアップに含めます。"
        : "次の同期で、中のプロジェクトを Workdesk のバックアップから外します。この端末のファイルはそのままです。",
      status: await statusFor(root)
    };
  }));

  ipcMain.handle(BACKUP_PEEK_DOCUMENT_CHANNEL, guarded<string | null>(null, async (event, request) => {
    if (!isBackupDocumentRequest(request)) return null;
    return await options.documents?.peek(event.sender, request.sessionId) ?? null;
  }));

  ipcMain.handle(BACKUP_ACCEPT_DOCUMENT_CHANNEL, guarded<boolean>(false, async (event, request) => {
    if (!isBackupAcceptRequest(request)) return false;
    return await options.documents?.accept(event.sender, request.sessionId, request.text) ?? false;
  }));

  ipcMain.handle(BACKUP_SYNC_NOW_CHANNEL, guarded<BackupActionResult>(genericError, async (event, request) => {
    if (!isBackupSyncNowRequest(request)) return genericError;
    const { root, held } = await syncedRootFor(event.sender, request);
    if (!root) return { kind: "error", message: OPEN_FIRST[backupTargetOf(request)].sync, status: null };
    // Unsaved edits are in Projects: they concern a Workdesk only while it holds them.
    unsavedByRoot.set(root, request.unsaved && (backupTargetOf(request) !== "workdesk" || (await entryFor(root).catch(() => null))?.includeProjects === true));
    const run = await scheduler().request(root, "explicit");
    if (run.action === "fast-forward" || run.recoveredReceive) {
      await notifyReceived(root, run, event.sender);
    }
    const status = await statusFor(root, run, undefined, held);
    const view = describeSyncState(run.state);
    return { kind: run.state.state === "SYNCED" ? "done" : "error", message: status.detail ?? view.label, status };
  }));

  ipcMain.handle(BACKUP_DISCONNECT_CHANNEL, guarded<BackupActionResult>(genericError, async () => {
    const d = ensureDeps();
    await disconnect(d.credentials);
    tokenForRedaction = null;
    restoreListing = [];
    signIn?.cancel();
    signIn = null;
    return { kind: "done", message: "接続を解除しました。この端末の接続情報を削除しました。バックアップ先のデータは削除していません。", status: await statusFor(null) };
  }));

  ipcMain.handle(BACKUP_NOTE_SAVED_CHANNEL, guarded<void>(undefined, async (event, request) => {
    if (!isBackupNoteSavedRequest(request)) return;
    const { root } = await syncedRootFor(event.sender, request);
    if (!root) return;
    unsavedByRoot.set(root, false);
    scheduler().noteSaved(root, { chars: request.chars, fileAddedOrRemoved: request.fileAddedOrRemoved });
  }));

  ipcMain.handle(BACKUP_FOLDER_OPENED_CHANNEL, guarded<void>(undefined, async (event, request) => {
    if (!isBackupProjectRequest(request)) return;
    const { root, held } = await syncedRootFor(event.sender, request);
    if (!root) return;
    scheduler().start();
    const entry = await entryFor(root).catch(() => null);
    if (entry) await syncUnsentFlag(root, entry);
    // Going back to the Workdesk's screen is not a switch: the next Project opened sends.
    if (held || !entry?.includeProjects) scheduler().folderOpened(root, "project-open");
    // The Project left behind may belong to the Workdesk even when this one does not (SYNC-34).
    const workdesk = await rootFor(event.sender, { projectId: null, target: "workdesk" });
    if (workdesk && workdesk !== root && (await entryFor(workdesk).catch(() => null))?.includeProjects) {
      scheduler().folderOpened(workdesk, "project-open");
    }
    await ensureStartupWatched(event.sender);
  }));

  ipcMain.handle(BACKUP_RESTORE_LIST_CHANNEL, guarded<BackupRestoreListResult>({ kind: "error", message: FAILURE_MESSAGES.unknown }, async () => {
    try {
      restoreListing = await listRestoreCandidates(ensureDeps());
    } catch (error) {
      return { kind: "error", message: FAILURE_MESSAGES[toSyncFailure(error).code] };
    }
    const labels: Record<string, string> = { project: "プロジェクト", workdesk: "Workdesk", shelf: "書架" };
    return {
      kind: "listed",
      candidates: restoreListing.map((repo, index) => {
        const match = /^maginalia-(project|workdesk|shelf)-([0-9a-f]{8})/.exec(repo.repo);
        return { index, label: match ? `${labels[match[1]]}（${match[2]}）` : `バックアップ ${index + 1}` };
      })
    };
  }));

  ipcMain.handle(BACKUP_RESTORE_CHANNEL, guarded<BackupActionResult>(genericError, async (event, request) => {
    if (!isBackupRestoreRequest(request)) return genericError;
    const candidate = restoreListing[request.index];
    if (!candidate) return genericError;
    const target = await options.chooseEmptyFolder(event.sender);
    if (!target) return { kind: "error", message: "復元を中止しました。", status: null };
    const outcome = await restoreBackup(target, candidate.owner, candidate.repo, ensureDeps());
    switch (outcome.kind) {
      case "restored":
        return {
          kind: "done",
          message: outcome.originals === "relink"
            ? "復元しました。書架の原本（画像・PDF）はバックアップに含まれないため、原本を紐づけ直してください。フォルダを開くと使えます。"
            : "復元しました。フォルダを開くと使えます。",
          status: await statusFor(null)
        };
      case "target-not-empty":
        return { kind: "error", message: "空のフォルダを選んでください。", status: null };
      case "invalid-backup":
        return { kind: "error", message: "このバックアップは MAGINALIA のフォルダとして確認できませんでした。選んだフォルダの中身は残してあります。", status: null };
      case "already-registered":
        return { kind: "error", message: "このフォルダは、この端末ですでに別の場所に復元されています。", status: null };
      case "failed":
        return { kind: "error", message: FAILURE_MESSAGES[outcome.code], status: null };
    }
  }));

  ipcMain.handle(BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL, guarded<void>(undefined, async () => {
    await options.openExternal(endpoints.applicationsSettingsPage).catch(() => undefined);
  }));

  return {
    get scheduler() { return scheduler(); },
    historyOptions,
    noteSaved: (saved) => {
      const root = heldBy.get(saved) ?? saved;
      unsavedByRoot.set(root, false);
      scheduler().noteSaved(root, { chars: 1, fileAddedOrRemoved: false });
    },
    shutdown: () => schedulerInstance ? schedulerInstance.shutdown() : Promise.resolve(),
    resume: () => schedulerInstance?.resume(),
    dispose() {
      signIn?.cancel();
      for (const channel of CHANNELS) ipcMain.removeHandler(channel);
    }
  };
}
