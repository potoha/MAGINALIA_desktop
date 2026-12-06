import type { SettingsRegistry, SettingDefinition } from "../../../../renderer/settings-registry";

/** Shared fixtures for panel tests (registry with in-memory adapters). */
export function addSetting(registry: SettingsRegistry, definition: SettingDefinition, initial?: boolean | number | string): { get(): unknown } {
  let stored: unknown = initial;
  registry.register(definition as never, {
    getValue: () => stored,
    setValue: (value: unknown) => { stored = value; }
  } as never);
  return { get: () => stored };
}

export const DIRECTION: SettingDefinition = {
  id: "test.direction", title: "文字方向", description: "新しい文書の既定の文字方向。", category: "表示", scope: "user",
  owner: "test.owner", type: "enum", options: ["horizontal", "vertical"], defaultValue: "horizontal"
};
export const OPTIMIZE: SettingDefinition = {
  id: "test.optimize", title: "最適化", description: "描画を最適化する。", category: "表示", scope: "user",
  owner: "test.owner", type: "boolean", defaultValue: true
};
export const FONT_SIZE: SettingDefinition = {
  id: "test.font-size", title: "文字サイズ", description: "本文の大きさ。", category: "表示", scope: "user",
  owner: "test.owner", type: "number", defaultValue: 16,
  validate: (value: number) => (value < 8 || value > 40 ? "8 から 40 の間で指定してください。" : null)
};
export const HEADER: SettingDefinition = {
  id: "test.header-left", title: "ヘッダー左", description: "左ヘッダーの文字。", category: "書き出し", scope: "project",
  owner: "test.owner", type: "string", defaultValue: ""
};

