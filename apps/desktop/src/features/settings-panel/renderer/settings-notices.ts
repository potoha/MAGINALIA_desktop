/**
 * User-facing notices of the settings panel (U9).
 *
 * Two sources feed the panel's notice area:
 * - persistent notices derived from the sync state (a corrupt or newer settings file, a failed
 *   migration or write, values that could not be saved). They are recomputed from the live state, so
 *   they disappear when the state recovers;
 * - transient notices from commands (`notify`), kept in a short log until dismissed.
 * Pure data and functions: no DOM, no storage.
 */
import type { ProjectSyncState } from "./project-settings-adapter";
import type { UserSyncState } from "./user-settings-sync";

export type NoticeLevel = "info" | "warning" | "error";

export interface PanelNotice {
  readonly id: string;
  readonly level: NoticeLevel;
  readonly message: string;
}

function backupText(quarantinedAs: string | undefined): string {
  return quarantinedAs === undefined ? "別名で退避し、" : `「${quarantinedAs}」として退避し、`;
}

/** Notices for the user settings file (SET-08). Empty while everything is fine. */
export function describeUserSyncNotices(state: UserSyncState): readonly PanelNotice[] {
  const notices: PanelNotice[] = [];
  for (const code of state.notices) {
    switch (code) {
      case "settings-recovered":
        notices.push({
          id: `user:${code}`,
          level: "warning",
          message: `設定ファイルが壊れていたため、${backupText(state.quarantinedAs)}既定値で起動しました。`
        });
        break;
      case "settings-unsupported-version":
        notices.push({
          id: `user:${code}`,
          level: "warning",
          message: "設定ファイルが新しい版のアプリで作られているため、既定値で動いています。このファイルは変更しません。"
        });
        break;
      case "settings-unavailable":
        notices.push({
          id: `user:${code}`,
          level: "error",
          message: "設定ファイルを読み込めませんでした。変更はこの起動中だけ有効で、保存されません。"
        });
        break;
      case "migration-failed":
        notices.push({
          id: `user:${code}`,
          level: "warning",
          message: "以前の設定を新しい保存先へ移せませんでした。以前の設定でこのまま動き、次回の起動でもう一度試します。"
        });
        break;
      case "write-failed":
        notices.push({
          id: `user:${code}`,
          level: "error",
          message: "設定ファイルに保存できませんでした。画面の値はこのまま使えますが、次の変更のときにもう一度保存を試します。"
        });
        break;
      case "values-rejected":
        notices.push({
          id: `user:${code}`,
          level: "warning",
          message: `${state.rejectedIds.length} 件の項目をファイルへ保存、またはファイルから適用できませんでした。機械固有のパスを含む値などは、この起動中だけ有効で、再起動すると既定値に戻ります。`
        });
        break;
    }
  }
  return notices;
}

/** Notices for the open project's settings file (SET-06, SET-07). Empty without a project. */
export function describeProjectSyncNotices(state: ProjectSyncState): readonly PanelNotice[] {
  if (state.projectId === null) return [];
  const notices: PanelNotice[] = [];
  if (state.load === "recovered") {
    notices.push({
      id: "project:settings-recovered",
      level: "warning",
      message: `プロジェクトの設定ファイルが壊れていたため、${backupText(state.quarantinedAs)}既定値で動いています。`
    });
  } else if (state.load === "unsupported-version") {
    notices.push({
      id: "project:settings-unsupported-version",
      level: "warning",
      message: "プロジェクトの設定ファイルが新しい版のアプリで作られているため、既定値で動いています。このファイルは変更しません。"
    });
  } else if (state.load === "unavailable") {
    notices.push({
      id: "project:settings-unavailable",
      level: "error",
      message: "プロジェクトの設定ファイルを読み込めませんでした。変更はこの起動中だけ有効で、保存されません。"
    });
  }
  if (state.writes.kind === "failed") {
    notices.push({
      id: "project:write-failed",
      level: "error",
      message: "プロジェクトの設定ファイルに保存できませんでした。次の変更のときにもう一度保存を試します。"
    });
  }
  if (state.rejectedIds.length > 0) {
    notices.push({
      id: "project:values-rejected",
      level: "warning",
      message: `プロジェクトの ${state.rejectedIds.length} 件の設定を保存、またはファイルから適用できませんでした。機械固有のパスを含む値などは、この起動中だけ有効です。`
    });
  }
  return notices;
}

/** A short log of command notices. Newest last; the oldest are dropped past `limit`. */
export interface NoticeLog {
  add(level: NoticeLevel, message: string): void;
  list(): readonly PanelNotice[];
  clear(): void;
  onDidChange(listener: () => void): () => void;
}

export function createNoticeLog(limit = 5): NoticeLog {
  let entries: PanelNotice[] = [];
  let sequence = 0;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* an observer cannot break the log */ }
    }
  };
  return {
    add(level, message) {
      sequence += 1;
      entries = [...entries, { id: `notice:${sequence}`, level, message }].slice(-limit);
      emit();
    },
    list: () => entries,
    clear() {
      if (entries.length === 0) return;
      entries = [];
      emit();
    },
    onDidChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
