/**
 * Pure helpers of the shortcuts categories (U7a, SET-09): command search,
 * Japanese message text, nothing that touches the DOM or a service.
 */
import type { KeybindingChangeResult, KeybindingCollisionNotice, KeybindingEntry } from "../../../../renderer/keybinding-service";

/** Provider ids (category-provider.ts). `maginalia.settings.shortcuts` opens the first, `maginalia.help.cheatSheet` the second. */
export const SHORTCUTS_CATEGORY_ID = "shortcuts";
export const SHORTCUTS_CATEGORY_LABEL = "ショートカット";
export const CHEATSHEET_CATEGORY_ID = "cheatsheet";
export const CHEATSHEET_CATEGORY_LABEL = "ショートカット一覧";

export const NO_MATCH_TEXT = "一致するショートカットはありません。";
export const UNASSIGNED_TEXT = "未割り当て";
export const NO_DEFAULT_TEXT = "なし";

/**
 * Search key: NFKC (full-width Latin and half-width kana from an IME match their
 * plain forms), lower case, and katakana folded to hiragana so either kana
 * script finds the same command.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[ァ-ヶ]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60))
    .trim();
}

type SearchableEntry = Pick<KeybindingEntry, "title" | "commandId"> & { readonly keybinding?: string | null };

/**
 * SET-09 (b): the command title, the command id or the current chord contains the query (partial
 * match; empty matches all). The chord matches in both its stored form (`Mod+Shift+F9`) and, when
 * `format` is given, the displayed form (`Ctrl+Shift+F9`), as in 0.2.0.
 */
export function matchesCommandQuery(entry: SearchableEntry, query: string, format?: (binding: string) => string): boolean {
  const needle = normalizeSearchText(query);
  if (needle.length === 0) return true;
  if (normalizeSearchText(entry.title).includes(needle) || normalizeSearchText(entry.commandId).includes(needle)) return true;
  const binding = entry.keybinding ?? null;
  if (binding === null) return false;
  if (normalizeSearchText(binding).includes(needle)) return true;
  return format !== undefined && normalizeSearchText(format(binding)).includes(needle);
}

export function filterCommandEntries<T extends SearchableEntry>(entries: readonly T[], query: string, format?: (binding: string) => string): T[] {
  return entries.filter((entry) => matchesCommandQuery(entry, query, format));
}

export type BindingRejectionReason = Extract<KeybindingChangeResult, { kind: "rejected" }>["reason"];

/** Why a chord (or a reset) was refused, in words for the user. */
export function describeRejection(reason: BindingRejectionReason): string {
  switch (reason) {
    case "reserved-keybinding":
      return "このキーの組み合わせは使えません。文字キーには Ctrl などの修飾キーを組み合わせてください。システムやアプリで予約されているキーも登録できません。";
    case "invalid-keybinding":
      return "このキーは登録できません。";
    case "storage-unavailable":
      return "ショートカットを保存できませんでした。変更は反映されていません。";
    case "command-not-found":
    case "command-internal":
      return "このコマンドのショートカットは変更できません。";
  }
}

export type PendingConflictKind = "set" | "reset";

/** The confirmation text shown beside a conflicting registration; names the commands that would lose the chord. */
export function describeConflict(input: {
  readonly kind: PendingConflictKind;
  readonly targetTitle: string;
  readonly binding: string;
  readonly otherTitles: readonly string[];
}): string {
  const others = input.otherTitles.join("、");
  return input.kind === "set"
    ? `${input.binding} は「${others}」に割り当て済みです。「${input.targetTitle}」に割り当てると、「${others}」の割り当てが解除されます。`
    : `既定の ${input.binding} は「${others}」に割り当て済みです。既定値に戻すと、「${others}」の割り当てが解除されます。`;
}

/** User-facing explanation of one deterministic collision resolution (carried over from the 0.2.0 shortcut tab). */
export function describeCollisionNotice(
  notice: KeybindingCollisionNotice,
  titleOf: (commandId: string) => string,
  format: (binding: string) => string
): string {
  const binding = format(notice.keybinding);
  const title = titleOf(notice.commandId);
  switch (notice.kind) {
    case "duplicate-override":
      return `${title} の保存済みショートカット ${binding} は ${titleOf(notice.keptCommandId)} と重複していたため、割り当てを解除しました。`;
    case "reserved-override":
      return `${title} の保存済みショートカット ${binding} はシステムまたはアプリケーションメニューで予約されているため、使用していません。`;
    case "default-shadowed":
      return `${title} の既定ショートカット ${binding} は ${titleOf(notice.keptCommandId)} に割り当て済みのため、無効になっています。`;
  }
}
