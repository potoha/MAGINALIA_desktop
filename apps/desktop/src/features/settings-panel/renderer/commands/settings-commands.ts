/**
 * Settings command handlers (U6, SET-04..07, SET-10, SET-01 Reviewer warning).
 *
 * `createSettingsCommands(deps)` returns plain handler functions keyed by the
 * manifest command ids. It registers nothing: U9 hands the handlers to the
 * CommandRegistry, and the panel buttons (onResetSetting / onResetCategory),
 * the palette and shortcuts all call these same functions, so the logic and
 * the confirmation dialogs live here only. Confirmation is opened by the
 * handler itself, so no surface can skip it.
 *
 * Decisions:
 * - resetUser resets user-scope settings only; keybinding overrides are not
 *   touched (SET-05, Product Owner recommendation).
 * - resetProject / createProjectTemplate are unavailable (with a reason) when
 *   no project is open or no project-scope setting is registered, using the U3
 *   adapter state.
 * - The template never overwrites; an existing file is reported as such.
 * - The category reset asks for confirmation (Product Owner decision, 2026-11-29); the row reset does not.
 *   The panel button, resetCurrentCategory and the palette all go through `resetCategory`, so none can skip it.
 */
import type { SettingMetadata, SettingResetEntry, SettingWriteResult } from "../../../../renderer/settings-registry";
import type { SettingsRegistry } from "../../../../renderer/settings-registry";
import type { ProjectActionDisabledReason, ProjectSettingsAdapter } from "../project-settings-adapter";
import type { UserSettingsSync } from "../user-settings-sync";
import type { OpenSettingsTabOptions } from "../host/settings-tab-host";
import type { ConfirmDialog, ConfirmDialogResult } from "./confirm-dialog";
import { KEYBIND_IO_COMMAND_IDS } from "../keybind-io/keybind-file";
import type { KeybindIo, KeybindIoResult } from "../keybind-io/keybind-io";

export const SETTINGS_COMMAND_IDS = Object.freeze({
  open: "maginalia.settings.open",
  resetCurrentSetting: "maginalia.settings.resetCurrentSetting",
  resetCurrentCategory: "maginalia.settings.resetCurrentCategory",
  resetUser: "maginalia.settings.resetUser",
  resetProject: "maginalia.settings.resetProject",
  createProjectTemplate: "maginalia.settings.createProjectTemplate",
  exportKeybindings: KEYBIND_IO_COMMAND_IDS.exportKeybindings,
  importKeybindings: KEYBIND_IO_COMMAND_IDS.importKeybindings
} as const);

export type SettingsCommandId = (typeof SETTINGS_COMMAND_IDS)[keyof typeof SETTINGS_COMMAND_IDS];

export type SettingsCommandsRegistry = Pick<SettingsRegistry, "get" | "list" | "reset" | "resetCategory" | "resetAllUserSettings">;
export type SettingsCommandsUserSync = Pick<UserSettingsSync, "flush" | "getState">;
export type SettingsCommandsProject = Pick<ProjectSettingsAdapter, "getState" | "flush" | "resetProject" | "createTemplate">;

export interface SettingsNotice {
  readonly level: "info" | "warning" | "error";
  readonly message: string;
}

export interface SettingsCommandsDeps {
  readonly registry: SettingsCommandsRegistry;
  readonly userSync: SettingsCommandsUserSync;
  readonly project: SettingsCommandsProject;
  /** The live panel (settings tab host `getPanel`); null when the tab is closed. */
  readonly getPanel: () => { getSelectedCategory(): string | null; getProviderLabel?(id: string): string | null } | null;
  /** The focused setting row, e.g. `createFocusedSettingTracker(...).getFocusedSettingId`. */
  readonly getFocusedSettingId: () => string | null;
  readonly confirmDialog: Pick<ConfirmDialog, "confirm">;
  /** keybind.json export / import (U7b). It notifies the user itself; the handlers only map its result. */
  readonly keybindIo: Pick<KeybindIo, "exportKeybindings" | "importKeybindings">;
  /** Surfaces a message to the user (toast / status line); U9 wires the product's notification path. */
  readonly notify: (notice: SettingsNotice) => void;
  /** Settings tab host `openSettingsTab`. Its own `dismissServiceView` option must NOT also be set (see U9 notes). */
  readonly openSettingsTab: (options?: OpenSettingsTabOptions) => void | Promise<void>;
  /** True while the Reviewer service view is open. */
  readonly isServiceViewOpen: () => boolean;
  /** Closes the Reviewer (U9: `maginalia.shelf.closeReviewer`). Called only after the user approved. */
  readonly dismissServiceView: () => void | Promise<void>;
  /**
   * Moves the Reviewer's native view out of sight (it stays alive). The confirmation dialog is a DOM element and a
   * native WebContentsView is always painted above the page, so without this the dialog is hidden behind the
   * Reviewer and the user can neither answer it nor see why nothing happens. Resolves once the view is out of the way.
   */
  readonly suspendServiceView: () => void | Promise<void>;
  /** Puts the Reviewer back after a cancelled / failed confirmation. Not needed (and not called) after an approved close. */
  readonly resumeServiceView: () => void | Promise<void>;
}

export type SettingsCommandUnavailableReason =
  | ProjectActionDisabledReason
  | "project-changed"
  | "settings-not-open"
  | "no-focused-setting"
  | "no-selected-category"
  | "unknown-setting";

export type SettingsCommandResult =
  | { readonly kind: "done"; readonly ids?: readonly string[]; readonly relativePath?: string }
  | { readonly kind: "cancelled" }
  /** Another confirmation flow is already in progress. */
  | { readonly kind: "busy" }
  | { readonly kind: "exists"; readonly relativePath: string }
  | { readonly kind: "unavailable"; readonly reason: SettingsCommandUnavailableReason; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export type SettingsCommandHandler<Args extends unknown[] = []> = (...args: Args) => Promise<SettingsCommandResult>;

export interface ProjectActionAvailability {
  readonly enabled: boolean;
  /** Japanese reason shown when disabled; null when enabled. */
  readonly reason: string | null;
}

export interface SettingsCommands {
  /** Handlers by manifest command id (what U9 registers). */
  readonly handlers: {
    readonly [SETTINGS_COMMAND_IDS.open]: SettingsCommandHandler<[options?: OpenSettingsTabOptions]>;
    readonly [SETTINGS_COMMAND_IDS.resetCurrentSetting]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.resetCurrentCategory]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.resetUser]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.resetProject]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.createProjectTemplate]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.exportKeybindings]: SettingsCommandHandler;
    readonly [SETTINGS_COMMAND_IDS.importKeybindings]: SettingsCommandHandler;
  };
  /** Panel entry point `onResetSetting`: same logic as the resetCurrentSetting command, for an explicit id. */
  resetSetting(settingId: string): Promise<SettingsCommandResult>;
  /** Panel entry point `onResetCategory`: same logic as the resetCurrentCategory command, for an explicit category. */
  resetCategory(category: string): Promise<SettingsCommandResult>;
  /** Opens the settings tab with the Reviewer warning. U7 / U9 use it for the shortcuts and cheat-sheet commands too. */
  openSettings(options?: OpenSettingsTabOptions): Promise<SettingsCommandResult>;
  /** For disabling the project buttons / palette entries and showing the reason. Reads live adapter state. */
  getProjectActionAvailability(): { readonly resetProject: ProjectActionAvailability; readonly createProjectTemplate: ProjectActionAvailability };
}

export const REVIEWER_WARNING_MESSAGE = "Reviewer を閉じます。作業中の状態は失われます。";

const DISABLED_REASON_MESSAGES: Readonly<Record<ProjectActionDisabledReason, string>> = {
  "no-project": "プロジェクトが開かれていません",
  "no-project-settings": "プロジェクト範囲の設定はまだ登録されていません",
  "settings-unsupported-version": "プロジェクトの設定ファイルが新しい版のため、この操作はできません",
  "settings-unavailable": "プロジェクトの設定ファイルを利用できないため、この操作はできません"
};

export function describeProjectActionDisabledReason(reason: ProjectActionDisabledReason): string {
  return DISABLED_REASON_MESSAGES[reason];
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "不明なエラーです。";
}

function failureCount(entries: readonly SettingResetEntry[]): number {
  return entries.filter((entry) => entry.result.kind === "invalid" || entry.result.kind === "failed").length;
}

function writeFailed(result: SettingWriteResult): boolean {
  return result.kind === "invalid" || result.kind === "failed";
}

export function createSettingsCommands(deps: SettingsCommandsDeps): SettingsCommands {
  let busy = false;

  function unavailable(reason: SettingsCommandUnavailableReason, message: string): SettingsCommandResult {
    deps.notify({ level: "info", message });
    return { kind: "unavailable", reason, message };
  }

  /** Waits for the sync layer and reports a save problem; in-memory values are kept either way. */
  async function settle(scopes: readonly ("user" | "project")[]): Promise<void> {
    try {
      if (scopes.includes("user")) {
        await deps.userSync.flush();
        const writes = deps.userSync.getState().writes;
        if (writes.kind === "failed") {
          deps.notify({ level: "error", message: `リセットしましたが、設定ファイルへの保存に失敗しました。${writes.message}` });
        } else if (writes.kind === "refused") {
          deps.notify({ level: "warning", message: "リセットしましたが、設定ファイルに保存できない状態です。この値は再起動すると元に戻る場合があります。" });
        }
      }
      if (scopes.includes("project")) {
        await deps.project.flush();
        const writes = deps.project.getState().writes;
        if (writes.kind === "failed") {
          deps.notify({ level: "error", message: `リセットしましたが、プロジェクト設定ファイルへの保存に失敗しました。${writes.message}` });
        } else if (writes.kind === "refused" && writes.reason !== "no-project") {
          deps.notify({ level: "warning", message: "リセットしましたが、プロジェクト設定ファイルに保存できない状態です。" });
        }
      }
    } catch (error: unknown) {
      deps.notify({ level: "error", message: `設定ファイルへの保存を確認できませんでした。${errorText(error)}` });
    }
  }

  function scopeOf(metadata: SettingMetadata | null): "user" | "project" | null {
    return metadata === null ? null : metadata.scope;
  }

  async function resetSetting(settingId: string): Promise<SettingsCommandResult> {
    const metadata = deps.registry.get(settingId);
    const scope = scopeOf(metadata);
    if (scope === null) return unavailable("unknown-setting", "リセットする設定が見つかりません。");
    const result = deps.registry.reset(settingId);
    if (writeFailed(result)) {
      const message = `「${metadata?.title ?? settingId}」を既定値に戻せませんでした。`;
      deps.notify({ level: "error", message });
      return { kind: "failed", message };
    }
    await settle([scope]);
    return { kind: "done", ids: [settingId] };
  }

  async function resetCategory(category: string): Promise<SettingsCommandResult> {
    const members = deps.registry.list().filter((setting) => setting.category === category);
    if (members.length === 0) return unavailable("no-selected-category", `カテゴリ「${category}」に設定がありません。`);
    return exclusive(async () => {
      const answer = await deps.confirmDialog.confirm({
        title: `カテゴリ「${category}」をリセットしますか？`,
        message: `カテゴリ「${category}」の設定（${members.length} 件）を、すべて既定値に戻します。この操作は取り消せません。`,
        confirmLabel: `カテゴリ「${category}」をリセット`,
        destructive: true
      });
      if (answer !== "confirmed") return { kind: "cancelled" };
      const entries = deps.registry.resetCategory(category);
      if (entries.length === 0) return unavailable("no-selected-category", `カテゴリ「${category}」に設定がありません。`);
      const failed = failureCount(entries);
      await settle(["user", "project"]);
      const ids = entries.filter((entry) => entry.result.kind === "updated").map((entry) => entry.id);
      if (failed > 0) {
        const message = `カテゴリ「${category}」の ${failed} 件の設定を既定値に戻せませんでした。`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
      deps.notify({ level: "info", message: `カテゴリ「${category}」を既定値に戻しました。` });
      return { kind: "done", ids };
    });
  }

  async function resetCurrentSetting(): Promise<SettingsCommandResult> {
    if (deps.getPanel() === null) return unavailable("settings-not-open", "設定タブを開いてから実行してください。");
    const settingId = deps.getFocusedSettingId();
    if (settingId === null) return unavailable("no-focused-setting", "既定値に戻す設定の行を選んでから実行してください。");
    return resetSetting(settingId);
  }

  async function resetCurrentCategory(): Promise<SettingsCommandResult> {
    const panel = deps.getPanel();
    if (panel === null) return unavailable("settings-not-open", "設定タブを開いてから実行してください。");
    const category = panel.getSelectedCategory();
    if (category === null) return unavailable("no-selected-category", "リセットするカテゴリを選んでから実行してください。");
    const providerLabel = panel.getProviderLabel?.(category) ?? null;
    if (providerLabel !== null) {
      return unavailable("no-selected-category", `「${providerLabel}」はカテゴリ単位では既定値に戻せません。項目ごとの「既定値に戻す」を使ってください。`);
    }
    return resetCategory(category);
  }

  /** Runs `body` as the only confirmation flow in progress. */
  async function exclusive(body: () => Promise<SettingsCommandResult>): Promise<SettingsCommandResult> {
    if (busy) return { kind: "busy" };
    busy = true;
    try {
      return await body();
    } finally {
      busy = false;
    }
  }

  async function resetUser(): Promise<SettingsCommandResult> {
    return exclusive(async () => {
      const answer = await deps.confirmDialog.confirm({
        title: "ユーザー設定をすべてリセットしますか？",
        message: "ユーザー範囲のすべての設定を既定値に戻します。プロジェクト設定とショートカット（キーバインド）は変更されません。この操作は取り消せません。",
        confirmLabel: "ユーザー設定をすべてリセット",
        destructive: true
      });
      if (answer !== "confirmed") return { kind: "cancelled" };
      const entries = deps.registry.resetAllUserSettings();
      const failed = failureCount(entries);
      await settle(["user"]);
      if (failed > 0) {
        const message = `${failed} 件のユーザー設定を既定値に戻せませんでした。`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
      deps.notify({ level: "info", message: "ユーザー設定をすべて既定値に戻しました。" });
      return { kind: "done", ids: entries.filter((entry) => entry.result.kind === "updated").map((entry) => entry.id) };
    });
  }

  function projectBlock(action: "reset" | "template"): { readonly reason: ProjectActionDisabledReason } | null {
    const state = deps.project.getState();
    if (action === "reset") return state.canResetProject ? null : { reason: state.disabledReason ?? "no-project" };
    if (state.canCreateTemplate) return null;
    return { reason: state.projectId === null ? "no-project" : state.disabledReason ?? "no-project-settings" };
  }

  async function resetProject(): Promise<SettingsCommandResult> {
    const blocked = projectBlock("reset");
    if (blocked !== null) return unavailable(blocked.reason, describeProjectActionDisabledReason(blocked.reason));
    const projectId = deps.project.getState().projectId;
    return exclusive(async () => {
      const answer = await deps.confirmDialog.confirm({
        title: "プロジェクト設定をすべてリセットしますか？",
        message: "現在のプロジェクトのプロジェクト範囲の設定を、すべて既定値に戻します。ユーザー設定とほかのプロジェクトは変更されません。この操作は取り消せません。",
        confirmLabel: "プロジェクト設定をすべてリセット",
        destructive: true
      });
      if (answer !== "confirmed") return { kind: "cancelled" };
      // The project can change while the dialog is open; never reset a different one than was confirmed.
      const stillBlocked = projectBlock("reset");
      if (stillBlocked !== null) return unavailable(stillBlocked.reason, describeProjectActionDisabledReason(stillBlocked.reason));
      if (deps.project.getState().projectId !== projectId) {
        return unavailable("project-changed", "確認中にプロジェクトが切り替わったため、リセットしませんでした。");
      }
      const ids = deps.project.resetProject();
      await settle(["project"]);
      deps.notify({ level: "info", message: "プロジェクト設定をすべて既定値に戻しました。" });
      return { kind: "done", ids };
    });
  }

  async function createProjectTemplate(): Promise<SettingsCommandResult> {
    const blocked = projectBlock("template");
    if (blocked !== null) return unavailable(blocked.reason, describeProjectActionDisabledReason(blocked.reason));
    let outcome;
    try {
      outcome = await deps.project.createTemplate();
    } catch (error: unknown) {
      const message = `プロジェクト設定テンプレートを作成できませんでした。${errorText(error)}`;
      deps.notify({ level: "error", message });
      return { kind: "failed", message };
    }
    switch (outcome.kind) {
      case "created":
        deps.notify({ level: "info", message: `プロジェクト設定テンプレートを作成しました（${outcome.relativePath}）。` });
        return { kind: "done", relativePath: outcome.relativePath };
      case "exists":
        deps.notify({ level: "info", message: `${outcome.relativePath} はすでに存在するため、上書きしませんでした。` });
        return { kind: "exists", relativePath: outcome.relativePath };
      case "empty":
        return unavailable("no-project-settings", describeProjectActionDisabledReason("no-project-settings"));
      case "unavailable":
        return unavailable(outcome.reason, describeProjectActionDisabledReason(outcome.reason));
      case "failed":
      case "error": {
        const message = `プロジェクト設定テンプレートを作成できませんでした。${outcome.message}`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
    }
  }

  async function openSettings(options?: OpenSettingsTabOptions): Promise<SettingsCommandResult> {
    if (deps.isServiceViewOpen()) {
      const resumeQuietly = async (): Promise<void> => {
        try { await deps.resumeServiceView(); } catch { /* best effort: the Reviewer's own bounds sync repairs it on the next resize */ }
      };
      const decision = await exclusive(async () => {
        // The dialog must be visible before it is asked: hide the native Reviewer view first (see suspendServiceView).
        try {
          await deps.suspendServiceView();
        } catch (error: unknown) {
          await resumeQuietly();
          const message = `Reviewer を一時的に退避できず、確認を表示できないため、設定を開きませんでした。${errorText(error)}`;
          deps.notify({ level: "error", message });
          return { kind: "failed", message } as const;
        }
        let answer: ConfirmDialogResult = "dismissed";
        try {
          answer = await deps.confirmDialog.confirm({
            title: "設定を開きますか？",
            message: REVIEWER_WARNING_MESSAGE,
            confirmLabel: "Reviewer を閉じて設定を開く",
            destructive: true
          });
        } finally {
          // Anything but approval leaves the Reviewer open, so it must come back (also when the dialog threw).
          if (answer !== "confirmed") await resumeQuietly();
        }
        if (answer !== "confirmed") return { kind: "cancelled" } as const;
        try {
          await deps.dismissServiceView();
        } catch (error: unknown) {
          // Opening over a Reviewer that failed to close would leave its native view on top of the panel.
          await resumeQuietly();
          const message = `Reviewer を閉じられなかったため、設定を開きませんでした。${errorText(error)}`;
          deps.notify({ level: "error", message });
          return { kind: "failed", message } as const;
        }
        return { kind: "done" } as const;
      });
      if (decision.kind !== "done") return decision;
    }
    await deps.openSettingsTab(options);
    return { kind: "done" };
  }

  function fromKeybindIo(result: KeybindIoResult): SettingsCommandResult {
    switch (result.kind) {
      case "done": return { kind: "done" };
      case "cancelled": return { kind: "cancelled" };
      case "busy": return { kind: "busy" };
      case "rejected":
      case "failed": return { kind: "failed", message: result.message };
    }
  }

  async function runKeybindIo(run: () => Promise<KeybindIoResult>): Promise<SettingsCommandResult> {
    try {
      return fromKeybindIo(await run());
    } catch (error: unknown) {
      const message = `ショートカットのファイル操作に失敗しました。${errorText(error)}`;
      deps.notify({ level: "error", message });
      return { kind: "failed", message };
    }
  }

  function getProjectActionAvailability(): ReturnType<SettingsCommands["getProjectActionAvailability"]> {
    const describe = (action: "reset" | "template"): ProjectActionAvailability => {
      const blocked = projectBlock(action);
      return blocked === null
        ? { enabled: true, reason: null }
        : { enabled: false, reason: describeProjectActionDisabledReason(blocked.reason) };
    };
    return { resetProject: describe("reset"), createProjectTemplate: describe("template") };
  }

  return {
    handlers: {
      [SETTINGS_COMMAND_IDS.open]: openSettings,
      [SETTINGS_COMMAND_IDS.resetCurrentSetting]: resetCurrentSetting,
      [SETTINGS_COMMAND_IDS.resetCurrentCategory]: resetCurrentCategory,
      [SETTINGS_COMMAND_IDS.resetUser]: resetUser,
      [SETTINGS_COMMAND_IDS.resetProject]: resetProject,
      [SETTINGS_COMMAND_IDS.createProjectTemplate]: createProjectTemplate,
      [SETTINGS_COMMAND_IDS.exportKeybindings]: () => runKeybindIo(() => deps.keybindIo.exportKeybindings()),
      [SETTINGS_COMMAND_IDS.importKeybindings]: () => runKeybindIo(() => deps.keybindIo.importKeybindings())
    },
    resetSetting,
    resetCategory,
    openSettings,
    getProjectActionAvailability
  };
}
