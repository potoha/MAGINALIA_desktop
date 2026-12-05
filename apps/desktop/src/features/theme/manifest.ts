/**
 * Theme feature manifest (0.2.3): module id, commands and the settings category it contributes.
 * Pure data; register.ts wires it.
 */
import { BUILTIN_THEMES } from "./shared/builtin-themes";

export const THEME_FEATURE_ID = "maginalia.theme";
export const THEME_COMMAND_CATEGORY = "テーマ";

export interface ThemeCommandManifestEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
}

/** `builtin.night` -> `maginalia.theme.use-night`. */
export function builtinThemeCommandId(themeId: string): string {
  return `maginalia.theme.use-${themeId.replace(/^builtin\./u, "")}`;
}

export const THEME_COMMANDS: readonly ThemeCommandManifestEntry[] = Object.freeze([
  { id: "maginalia.theme.open", title: "テーマを開く", description: "", keywords: [] },
  { id: "maginalia.theme.next", title: "次のテーマに切り替える", description: "", keywords: [] },
  ...BUILTIN_THEMES.map((theme) => ({
    id: builtinThemeCommandId(theme.id),
    title: `テーマ: ${theme.name}`,
    description: `同梱のテーマ「${theme.name}」を適用します。`,
    keywords: [theme.scheme === "dark" ? "dark" : "light", theme.scheme === "dark" ? "ダーク" : "ライト"]
  })),
  { id: "maginalia.theme.export", title: "テーマを書き出す", description: "", keywords: [] },
  { id: "maginalia.theme.import", title: "テーマを読み込む", description: "", keywords: [] }
]);
