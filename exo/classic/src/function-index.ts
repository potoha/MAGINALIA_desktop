/** Structural types only: exo/classic must not import apps/desktop. */
export interface IndexCommand {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly category?: string;
  readonly keywords?: readonly string[];
  readonly visibility?: "public" | "internal";
}

export interface FunctionIndexSource {
  /** Every registered command, including those whose `when` is currently false. */
  listAll(): readonly IndexCommand[];
  /** Only the commands currently enabled. */
  listEnabled(): readonly IndexCommand[];
}

export interface FunctionIndexItem {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
}

export interface FunctionIndexGroup {
  readonly label: string;
  readonly items: readonly FunctionIndexItem[];
}

export const OTHER_GROUP_LABEL = "その他";

/** Fallback only: maginalia.<segment>.xxx -> Japanese group label. */
export const SEGMENT_LABELS: Readonly<Record<string, string>> = {
  editor: "編集",
  document: "文書",
  view: "表示",
  settings: "設定",
  authoring: "執筆",
  export: "書き出し",
  workbench: "ワークベンチ",
  workdesk: "Research Table",
  shelf: "シェルフ",
  collector: "コレクター",
  explorer: "エクスプローラー",
  repository: "履歴・同期",
  quote: "引用",
  mods: "MOD",
  mod: "MOD",
  notation: "表記",
  knowledge: "ナレッジ",
  project: "プロジェクト",
  theme: "テーマ",
  help: "ヘルプ",
  bibliography: "文献",
  table: "表",
  citations: "引用文献",
  link: "リンク"
};

function groupLabelOf(command: IndexCommand): string {
  const category = command.category?.trim();
  if (category) return category;
  const segment = command.id.split(".")[1];
  return (segment !== undefined ? SEGMENT_LABELS[segment] : undefined) ?? OTHER_GROUP_LABEL;
}

const collator = new Intl.Collator("ja");

export function buildFunctionIndex(source: FunctionIndexSource): FunctionIndexGroup[] {
  const enabledIds = new Set(source.listEnabled().map((command) => command.id));
  const groups = new Map<string, Map<string, FunctionIndexItem>>();
  for (const command of source.listAll()) {
    if (command.visibility === "internal") continue;
    const label = groupLabelOf(command);
    const items = groups.get(label) ?? new Map<string, FunctionIndexItem>();
    if (!items.has(command.id)) {
      items.set(command.id, { id: command.id, label: command.title || command.id, enabled: enabledIds.has(command.id) });
    }
    groups.set(label, items);
  }
  return [...groups]
    .map(([label, items]) => ({
      label,
      items: [...items.values()].sort((a, b) => collator.compare(a.label, b.label) || collator.compare(a.id, b.id))
    }))
    .sort((a, b) => collator.compare(a.label, b.label));
}
