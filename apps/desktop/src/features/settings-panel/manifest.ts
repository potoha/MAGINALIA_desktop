/**
 * Declarative description of the settings-panel feature module (SET-10, SET-12).
 * Pure data: registration code in later units reads it; nothing here has side effects.
 */

export interface SettingsPanelCommandManifest {
  readonly id: string;
  readonly title: string;
}

export const SETTINGS_PANEL_COMMAND_CATEGORY = "設定";

/**
 * Ids are fixed by specs/settings-panel.md SET-10. The first three exist today
 * and keep their ids and titles; the other titles are provisional wording.
 */
export const SETTINGS_PANEL_COMMANDS: readonly SettingsPanelCommandManifest[] = Object.freeze([
  { id: "maginalia.settings.open", title: "設定" },
  { id: "maginalia.settings.shortcuts", title: "ショートカット設定" },
  { id: "maginalia.help.cheatSheet", title: "ショートカット一覧" },
  { id: "maginalia.settings.close", title: "設定を閉じる" },
  { id: "maginalia.settings.focusSearch", title: "設定を検索" },
  { id: "maginalia.settings.resetCurrentSetting", title: "この設定を既定値に戻す" },
  { id: "maginalia.settings.resetCurrentCategory", title: "このカテゴリをリセット" },
  { id: "maginalia.settings.resetUser", title: "ユーザー設定をすべてリセット" },
  { id: "maginalia.settings.resetProject", title: "プロジェクト設定をすべてリセット" },
  { id: "maginalia.settings.createProjectTemplate", title: "プロジェクト設定テンプレートを作成" },
  { id: "maginalia.settings.exportKeybindings", title: "ショートカットをファイルに書き出し" },
  { id: "maginalia.settings.importKeybindings", title: "ショートカットをファイルから読み込み" }
].map((command) => Object.freeze(command)));

export const SETTINGS_PANEL_MANIFEST = Object.freeze({
  id: "maginalia.core.settings-panel",
  commandCategory: SETTINGS_PANEL_COMMAND_CATEGORY,
  commands: SETTINGS_PANEL_COMMANDS,
  /** Existing contracts the module consumes; it must not reach into other internals. */
  dependsOn: Object.freeze(["settings-registry", "command-registry", "keybinding-service"])
});
