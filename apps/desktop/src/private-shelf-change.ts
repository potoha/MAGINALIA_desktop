/**
 * Main-process implementation of "change the Private Shelf registry".
 *
 * One implementation serves every surface (Command Registry command via the
 * Desktop renderer, and the Reviewer settings dialog). The folder path comes
 * only from a native folder picker opened here; no caller can supply one. The
 * flow is read-only until the user has confirmed in a native dialog:
 *
 *   pick folder -> read-only validation (D068 typed marker + library.json)
 *   -> native confirmation (default = cancel) -> configureAndOpen -> settle.
 *
 * It never creates a marker, a library.json or a Shelf, and it never writes
 * into the chosen folder.
 */
import { lstat, realpath } from "node:fs/promises";
import { inspectFolderMarkers } from "./folder-identity";
import { readPrivateShelfLibraryName } from "./collector-shelf-configuration";
import { sameShelfRootPath } from "./configured-private-shelf";
import type { ActivePrivateShelfResult } from "./library-service";
import {
  sanitizeDisplayName,
  sanitizeDisplayPath,
  type PrivateShelfChangeOutcome,
  type PrivateShelfChangeResult,
  type PrivateShelfStatus,
} from "./private-shelf-status";

export interface PrivateShelfCandidate {
  /** Canonical folder (realpath); used for comparison only. */
  readonly canonicalRoot: string;
  readonly name: string;
  /** Typed D068 marker id of the folder. Re-checked right before the registry is written. */
  readonly markerId: string;
}

export type PrivateShelfCandidateInspection =
  | { readonly kind: "valid"; readonly candidate: PrivateShelfCandidate }
  | { readonly kind: "invalid" };

export interface PrivateShelfChangeConfirmation {
  readonly current: PrivateShelfStatus;
  readonly newName: string;
  /** The folder the user picked (display only). */
  readonly newPath: string;
}

export interface PrivateShelfChangeNotice {
  readonly type: "info" | "error";
  readonly message: string;
  readonly detail: string;
}

export interface PrivateShelfChangeDependencies {
  /** The Desktop owner (main window web contents); undefined when no window exists. */
  readonly getOwner: () => object | undefined;
  /** The only source of the folder path: a native folder picker. */
  readonly pickFolder: () => Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;
  /** Read-only: is this folder an existing, valid Private Shelf? */
  readonly inspectCandidate: (folder: string) => Promise<PrivateShelfCandidateInspection>;
  /** True when the canonical candidate is the folder named by `registryValue`. */
  readonly isRegisteredPrivateShelf: (candidateRoot: string, registryValue: string) => Promise<boolean>;
  readonly getStatus: (owner: object) => Promise<PrivateShelfStatus>;
  readonly confirm: (request: PrivateShelfChangeConfirmation) => Promise<boolean>;
  readonly notify: (notice: PrivateShelfChangeNotice) => Promise<void>;
  /** `ConfiguredPrivateShelf.configureAndOpen`: opens, then persists the registry. */
  readonly apply: (owner: object, folder: string) => Promise<ActivePrivateShelfResult>;
  /**
   * Called after every attempt that reached `apply`. Re-aligns the owner's
   * snapshot with the registry, and when `changed` tells the Desktop renderer
   * to reload its Shelf view.
   */
  readonly settle: (owner: object, changed: boolean) => Promise<void>;
  /**
   * Best effort: put the registry back to its previous value after `apply`
   * opened something other than the confirmed Shelf. Not called when there was
   * no previous registry value.
   */
  readonly restore?: (owner: object, previousRegistry: string) => Promise<void>;
  /** Outcome code only; never a path. */
  readonly log: (outcome: PrivateShelfChangeOutcome) => void;
}

const UNAVAILABLE_STATUS: PrivateShelfStatus = Object.freeze({ state: "unavailable" });

/** Read-only candidate check: real directory, typed `shelf` marker, valid library.json. */
export async function inspectPrivateShelfCandidate(folder: string): Promise<PrivateShelfCandidateInspection> {
  try {
    const canonicalRoot = await realpath(folder);
    if (!(await lstat(canonicalRoot)).isDirectory()) return { kind: "invalid" };
    const markers = await inspectFolderMarkers(canonicalRoot);
    if (markers.kind !== "valid" || markers.marker.type !== "shelf") return { kind: "invalid" };
    const name = await readPrivateShelfLibraryName(canonicalRoot);
    if (typeof name !== "string") return { kind: "invalid" };
    return { kind: "valid", candidate: { canonicalRoot, name, markerId: markers.marker.id } };
  } catch {
    return { kind: "invalid" };
  }
}

export async function isRegisteredPrivateShelf(candidateRoot: string, registryValue: string): Promise<boolean> {
  try {
    return sameShelfRootPath(candidateRoot, await realpath(registryValue));
  } catch {
    return false;
  }
}

function sameConfirmedShelf(confirmed: PrivateShelfCandidate, latest: PrivateShelfCandidateInspection): boolean {
  return latest.kind === "valid"
    && latest.candidate.canonicalRoot === confirmed.canonicalRoot
    && latest.candidate.markerId.toLowerCase() === confirmed.markerId.toLowerCase()
    && latest.candidate.name === confirmed.name;
}

/** The Shelf `apply` actually opened must be the confirmed one (folder, and marker id when known). */
function openedConfirmedShelf(opened: { readonly canonicalRoot?: string; readonly folderIdentityId?: string }, confirmed: PrivateShelfCandidate): boolean {
  return typeof opened.canonicalRoot === "string"
    && sameShelfRootPath(opened.canonicalRoot, confirmed.canonicalRoot)
    && (opened.folderIdentityId === undefined || opened.folderIdentityId.toLowerCase() === confirmed.markerId.toLowerCase());
}

function displayNameOrPlaceholder(name: unknown): string {
  const clean = sanitizeDisplayName(name);
  return clean === "" ? "（名前なし）" : clean;
}

/** Japanese confirmation text for the native message box. */
export function privateShelfChangeConfirmationText(request: PrivateShelfChangeConfirmation): {
  readonly title: string;
  readonly message: string;
  readonly detail: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
} {
  const { current } = request;
  // Every name and path below is shown through the one sanitizer, so a hostile folder or library
  // name cannot add lines, reorder text (bidi) or push the real text out of the dialog.
  const currentName = displayNameOrPlaceholder(current.displayName);
  let currentLabel: string;
  switch (current.state) {
    case "configured":
      currentLabel = currentName;
      break;
    case "unconfigured":
      currentLabel = "未設定";
      break;
    case "identity-problem":
      currentLabel = `${currentName}（識別マーカーを確認できません）`;
      break;
    default:
      currentLabel = "確認できません";
  }
  const registryPath = sanitizeDisplayPath(current.registryValue);
  const currentPath = registryPath === "" ? "" : `\n    ${registryPath}`;
  const newPath = sanitizeDisplayPath(request.newPath);
  return {
    title: "Shelf の変更",
    message: "引用の登録先 Shelf を変更しますか？",
    detail: `現在: ${currentLabel}${currentPath}\n\n変更後: ${displayNameOrPlaceholder(request.newName)}\n    ${newPath}\n\n変更するのは、このPCに記録された登録先だけです。Shelf のファイルと識別マーカーは変更しません。`,
    confirmLabel: "変更する",
    cancelLabel: "キャンセル",
  };
}

/**
 * Builds the single change function. At most one run is active; a second call
 * while one is running returns `busy` without opening anything.
 */
export function createPrivateShelfChanger(
  dependencies: PrivateShelfChangeDependencies,
): () => Promise<PrivateShelfChangeResult> {
  let busy = false;

  async function statusOf(owner: object | undefined): Promise<PrivateShelfStatus> {
    if (owner === undefined) return UNAVAILABLE_STATUS;
    try {
      return await dependencies.getStatus(owner);
    } catch {
      return UNAVAILABLE_STATUS;
    }
  }

  /** A rejecting message box must never change the result of an already-decided outcome. */
  async function say(notice: PrivateShelfChangeNotice): Promise<void> {
    try {
      await dependencies.notify(notice);
    } catch {
      // The outcome stands even when the notice could not be shown.
    }
  }

  function done(outcome: PrivateShelfChangeOutcome, status: PrivateShelfStatus): PrivateShelfChangeResult {
    try {
      dependencies.log(outcome);
    } catch {
      // Logging must never change the result.
    }
    return Object.freeze({ changed: outcome === "changed", outcome, status });
  }

  async function run(owner: object): Promise<PrivateShelfChangeResult> {
    const before = await statusOf(owner);

    let selection: Awaited<ReturnType<PrivateShelfChangeDependencies["pickFolder"]>>;
    try {
      selection = await dependencies.pickFolder();
    } catch {
      return done("failed", before);
    }
    if (selection.canceled || selection.filePaths.length !== 1 || typeof selection.filePaths[0] !== "string") {
      return done("cancelled", before);
    }
    const folder = selection.filePaths[0];

    const inspected = await dependencies.inspectCandidate(folder);
    if (inspected.kind !== "valid") {
      await say({
        type: "error",
        message: "選んだフォルダーは Shelf として使えません。",
        detail: "library.json と識別マーカー（.magi）がある、既存の Shelf フォルダーを選んでください。Shelf の新規作成や修復は行いません。設定は変更されていません。",
      });
      return done("invalid-folder", before);
    }
    const { candidate } = inspected;

    // Picking the registered Shelf again is "unchanged" unless the open Shelf is known to differ
    // (matches === false is a mismatch to repair, so it goes through the normal confirmation).
    if (before.registryValue !== undefined && before.matches !== false
      && await dependencies.isRegisteredPrivateShelf(candidate.canonicalRoot, before.registryValue)) {
      await say({
        type: "info",
        message: "すでにこの Shelf が登録されています。",
        detail: "設定は変更されていません。",
      });
      return done("unchanged", before);
    }

    const confirmed = await dependencies.confirm({ current: before, newName: candidate.name, newPath: folder });
    if (!confirmed) return done("declined", before);

    // The folder may have been swapped while the dialog was open. Only the exact Shelf that was
    // confirmed (same canonical folder, same marker id, same name) may be written.
    if (!sameConfirmedShelf(candidate, await dependencies.inspectCandidate(folder))) {
      await say({
        type: "error",
        message: "選んだフォルダーが、確認している間に変わりました。",
        detail: "登録先は変更されていません。もう一度、フォルダーを選び直してください。",
      });
      return done("changed-during-confirm", before);
    }

    let applied: ActivePrivateShelfResult;
    try {
      applied = await dependencies.apply(owner, folder);
    } catch {
      applied = { kind: "error", code: "invalid-library-config", message: "" };
    }
    const verified = applied.kind === "private-shelf" && openedConfirmedShelf(applied, candidate);
    if (applied.kind === "private-shelf" && !verified && before.registryValue !== undefined) {
      try {
        await dependencies.restore?.(owner, before.registryValue);
      } catch {
        // Best effort; settle below re-aligns the owner with whatever the registry now holds.
      }
    }
    try {
      await dependencies.settle(owner, verified);
    } catch {
      // The registry result stands; a failed refresh is retried by the next normal Shelf read.
    }
    const after = await statusOf(owner);
    if (!verified) {
      await say({
        type: "error",
        message: "Shelf を変更できませんでした。",
        detail: "登録先は変更されていません。",
      });
      return done("failed", after);
    }
    await say({
      type: "info",
      message: `Shelf を「${displayNameOrPlaceholder(candidate.name)}」に変更しました。`,
      detail: "Reviewer で承認済みの引用は、Desktop の「Shelfを更新」で新しい Shelf に反映されます（旧 Shelf の内容は変わりません）。",
    });
    return done("changed", after);
  }

  return async () => {
    if (busy) return done("busy", await statusOf(dependencies.getOwner()));
    busy = true;
    try {
      const owner = dependencies.getOwner();
      if (owner === undefined) return done("unavailable", UNAVAILABLE_STATUS);
      return await run(owner);
    } catch {
      return done("failed", UNAVAILABLE_STATUS);
    } finally {
      busy = false;
    }
  };
}
