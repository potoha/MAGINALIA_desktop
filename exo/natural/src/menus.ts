/** The menu bar is built from the commands' categories (design 1.5): no hand-written command list. */
export const MENU_NAMES = ["ファイル", "編集", "挿入", "表示", "ヘルプ"] as const;
export type MenuName = typeof MENU_NAMES[number];

const BY_CATEGORY: readonly (readonly [RegExp, MenuName])[] = [
  [/^(document|project|workdesk|repository|shelf|collector|ドキュメント|書き出し|バックアップ|ファイル)/iu, "ファイル"],
  [/(insert|link|引用|挿入|注|記法|参考文献|citation|quote)/iu, "挿入"],
  [/(view|renderer|workbench|画面|表示|テーマ|theme|layout)/iu, "表示"],
  [/(editor|table|search|properties|編集|検索)/iu, "編集"]
];

export function menuFor(category: string | undefined): MenuName {
  const name = category ?? "";
  return BY_CATEGORY.find(([pattern]) => pattern.test(name))?.[1] ?? "ヘルプ";
}
