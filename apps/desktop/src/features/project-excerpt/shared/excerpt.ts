/**
 * Pure planning for 「Project の文書の一部を挿入」 (0.2.10, #71 B). No DOM, no editor.
 *
 * Static only: the chosen range is copied as its own block, so later edits of the source never rewrite it.
 * A *synced* part (a Synced Block that follows one range of a document) is not possible with the current
 * Synced Block marker, which names a whole document; it needs a marker change and an ADR (D-PEX-02).
 */
export interface TextRange { readonly start: number; readonly end: number }

export interface ExcerptPlan {
  readonly range: TextRange;
  readonly replacement: string;
  readonly selection: TextRange;
}

export type ExcerptCheck =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "invalid"; readonly message: string };

const SYNCED_MARKER_LINE = /^\s*<!-- maginalia:synced-block\b/mu;
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;

/** Offset where the body starts (after YAML front matter), so the dialog never offers the metadata block. */
export function bodyStart(source: string): number {
  const match = FRONT_MATTER.exec(source);
  return match === null ? 0 : match[0].length;
}

/** The text that will be copied for a range of the source, or why it cannot be copied. */
export function checkExcerpt(source: string, range: TextRange): ExcerptCheck {
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.min(source.length, Math.max(range.start, range.end));
  if (start < bodyStart(source)) return { kind: "invalid", message: "文書の先頭の情報（--- で囲んだ部分）は写せません。本文の中から選んでください。" };
  const text = source.slice(start, end).replace(/\r\n?/gu, "\n").replace(/^\n+|\n+$/gu, "");
  if (text.trim().length === 0) return { kind: "invalid", message: "写す範囲を選んでください（空白だけは写せません）。" };
  // A copied Synced Block marker would silently become a live reference (and could form a cycle).
  if (SYNCED_MARKER_LINE.test(text)) return { kind: "invalid", message: "選んだ範囲に「同期ブロック」の印が含まれています。印を含めずに選ぶか、同期ブロックとして挿入してください。" };
  return { kind: "ok", text };
}

/** Insert the copied text as its own block at the cursor (or in place of the selection). */
export function planStaticExcerpt(target: string, range: TextRange, excerpt: string): ExcerptPlan {
  const before = target.slice(0, range.start);
  const after = target.slice(range.end);
  const prefix = before.length > 0 && !/\n\n$/u.test(before) ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
  const suffix = after.length > 0 && !/^\n\n/u.test(after) ? (after.startsWith("\n") ? "\n" : "\n\n") : (after.length === 0 ? "\n" : "");
  const replacement = `${prefix}${excerpt}${suffix}`;
  const caret = range.start + prefix.length + excerpt.length;
  return { range, replacement, selection: { start: caret, end: caret } };
}
