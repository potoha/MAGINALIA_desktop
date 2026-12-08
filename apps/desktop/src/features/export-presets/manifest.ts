/**
 * Export presets feature manifest (0.2.4, #127): module id and commands. Pure data; renderer/register.ts wires it.
 */
export const EXPORT_PRESETS_FEATURE_ID = "maginalia.exportPresets";
export const EXPORT_PRESETS_COMMAND_CATEGORY = "書き出し";

export interface ExportPresetsCommandManifestEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
}

export const EXPORT_PRESETS_COMMANDS: readonly ExportPresetsCommandManifestEntry[] = Object.freeze([
  {
    id: "maginalia.export.openSettings",
    title: "書き出し設定を開く",
    description: "設定の「書き出し」（用紙・余白・書体・文字サイズ・行間・ヘッダー）を開きます。",
    keywords: ["export", "pdf", "settings", "margin", "font", "書き出し", "設定", "余白", "書体", "フォント", "文字サイズ", "行間"]
  },
  {
    id: "maginalia.exportPreset.open",
    title: "書き出しプリセットを開く",
    description: "このプロジェクトの書き出しプリセットの一覧を開きます。",
    keywords: ["export", "preset", "pdf", "書き出し", "プリセット"]
  },
  {
    id: "maginalia.exportPreset.saveCurrent",
    title: "現在の書き出し設定をプリセットとして保存",
    description: "現在の書き出し設定に名前を付けて、このプロジェクトに保存します（名前は後で変えられます）。",
    keywords: ["export", "preset", "save", "書き出し", "プリセット", "保存"]
  },
  {
    id: "maginalia.exportPreset.applyDefault",
    title: "プロジェクト既定の書き出しプリセットを適用",
    description: "このプロジェクトの既定の書き出しプリセットを、現在の書き出し設定に適用します。",
    keywords: ["export", "preset", "apply", "default", "書き出し", "プリセット", "適用", "既定"]
  },
  {
    id: "maginalia.exportPreset.next",
    title: "次の書き出しプリセットを適用",
    description: "このプロジェクトの書き出しプリセットを順に切り替えて適用します。",
    keywords: ["export", "preset", "switch", "next", "書き出し", "プリセット", "切り替え"]
  }
]);
