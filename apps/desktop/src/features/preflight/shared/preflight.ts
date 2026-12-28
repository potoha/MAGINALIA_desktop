/**
 * Pre-export check (0.2.9, #123 「出力前チェック」). Pure: the manuscript text plus the QuoteRef problems the
 * resolver reported become one list of issues with their source ranges. No DOM, no IPC.
 *
 * Retreated paragraphs and memos (#120 `%%`) never reach an export, so nothing inside them is reported.
 * Fenced code, code spans and HTML comments (other than QuoteRef markers, which the resolver reports) are
 * not Markdown prose and are ignored.
 */
import { parseNumberedNotes } from "../../special-syntax/shared/numbered-notes";
import { parseSpecialSyntax } from "../../special-syntax/shared/special-syntax";

export type PreflightSeverity = "error" | "warning";
export type PreflightKind =
  | "quote-unresolved"
  | "quote-check-unavailable"
  | "note-empty"
  | "note-unclosed"
  | "footnote-undefined"
  | "footnote-unused"
  | "link-empty"
  | "quote-inline-long";

export interface PreflightRange { readonly start: number; readonly end: number }
export interface PreflightIssue {
  readonly severity: PreflightSeverity;
  readonly kind: PreflightKind;
  readonly message: string;
  /** null for a document-wide issue (the resolver could not run). */
  readonly range: PreflightRange | null;
  /** 1-based line of range.start; 0 when range is null. */
  readonly line: number;
}

export interface QuoteProblem {
  readonly offset: number;
  readonly length: number;
  readonly code: string;
}

const QUOTE_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  "malformed-marker": "引用の印が壊れています。引用を挿入し直してください。",
  "quote-not-found": "本棚にこの引用が見つかりません（消されたか、別の本棚です）。",
  "isbn-absent": "引用元の本に ISBN が無いため、出典を確かめられません。",
  "isbn-invalid": "引用元の本の ISBN が正しくありません。",
  "publication-unavailable": "引用元の本の書誌が見つかりません。",
  "publication-malformed": "引用元の本の書誌が壊れています。",
  "publication-mismatch": "引用元の本の書誌が食い違っています。",
  "excerpt-stale": "引用元の文が変わったため、引用した部分を確かめられません。引用を挿入し直してください。"
});

/** A resolved inline QuoteRef whose displayed text is longer than the inline limit (D-QIN-06). */
export interface LongInlineQuote {
  readonly offset: number;
  readonly length: number;
  readonly characters: number;
  readonly limit: number;
}

export function quoteProblemMessage(code: string): string {
  return QUOTE_MESSAGES[code] ?? "引用を確かめられません。";
}

/** Same-length mask: code fences, code spans and HTML comments become spaces so offsets stay valid. */
export function maskNonProse(text: string): string {
  const blank = (match: string): string => match.replace(/[^\r\n]/gu, " ");
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gmu, blank)
    .replace(/<!--[\s\S]*?-->/gu, blank)
    .replace(/`[^`\n]+`/gu, blank);
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

export function collectPreflightIssues(
  text: string,
  quoteProblems: readonly QuoteProblem[] | "unavailable",
  longInlineQuotes: readonly LongInlineQuote[] = []
): readonly PreflightIssue[] {
  const spans = parseSpecialSyntax(text);
  const retreats = spans.filter((span) => span.kind === "retreat-paragraph" || span.kind === "retreat-inline");
  const retreated = (offset: number): boolean => retreats.some((span) => offset >= span.from && offset < span.to);
  const issues: PreflightIssue[] = [];
  const push = (severity: PreflightSeverity, kind: PreflightKind, message: string, range: PreflightRange | null): void => {
    if (range !== null && retreated(range.start)) return;
    issues.push(Object.freeze({ severity, kind, message, range, line: range === null ? 0 : lineOf(text, range.start) }));
  };

  if (quoteProblems === "unavailable") {
    push("error", "quote-check-unavailable", "本棚につながらないため、引用を確かめられませんでした。本棚の設定を確かめてください。", null);
  } else {
    for (const problem of quoteProblems) {
      push("error", "quote-unresolved", quoteProblemMessage(problem.code), { start: problem.offset, end: problem.offset + problem.length });
    }
  }

  for (const quote of longInlineQuotes) {
    push("warning", "quote-inline-long", `文中の引用が長すぎます（${quote.characters}字、文中は${quote.limit}字まで）。段落の引用にすることを考えてください（「引用を文中／段落で切り替え」）。`, { start: quote.offset, end: quote.offset + quote.length });
  }

  const masked = maskNonProse(text);
  const notes = spans.filter((span): span is Extract<typeof span, { kind: "note" }> => span.kind === "note");
  for (const note of notes) {
    const body = text.slice(note.bodyFrom, note.bodyTo);
    if (body.trim().length === 0) push("warning", "note-empty", "中身のない注です。", { start: note.from, end: note.to });
  }
  for (const match of masked.matchAll(/\^\[/gu)) {
    const at = match.index;
    if (at > 0 && masked[at - 1] === "\\") continue;
    // `^[]` is an empty note waiting for text; it reads as a note only once it has a body.
    if (masked.startsWith("^[]", at)) {
      push("warning", "note-empty", "中身のない注です。", { start: at, end: at + 3 });
      continue;
    }
    if (!notes.some((note) => note.from === at)) push("warning", "note-unclosed", "閉じていない注です（^[ に対応する ] がありません）。", { start: at, end: at + 2 });
  }

  const definitions = new Map<string, PreflightRange>();
  for (const match of masked.matchAll(/^\[\^([^\]\s]+)\]:/gmu)) {
    definitions.set(match[1]!, { start: match.index, end: match.index + match[0].length });
  }
  const referenced = new Set<string>();
  for (const match of masked.matchAll(/\[\^([^\]\s]+)\](?!:)/gu)) {
    const id = match[1]!;
    referenced.add(id);
    if (!definitions.has(id)) {
      push("warning", "footnote-undefined", `注番号 [^${id}] に対応する注の本文がありません。`, { start: match.index, end: match.index + match[0].length });
    }
  }
  for (const definition of parseNumberedNotes(text).definitions.values()) {
    if (definition.body.length === 0) push("warning", "note-empty", `注 [^${definition.id}] の本文がまだありません。`, { start: definition.from, end: definition.labelTo });
  }
  for (const [id, range] of definitions) {
    if (!referenced.has(id)) push("warning", "footnote-unused", `注の本文 [^${id}] が本文のどこからも参照されていません。`, range);
  }

  for (const match of masked.matchAll(/(!?)\[[^\]\n]*\]\(\s*\)/gu)) {
    push("warning", "link-empty", match[1] === "!" ? "画像の場所が空です。" : "リンク先が空です。", { start: match.index, end: match.index + match[0].length });
  }

  return Object.freeze(issues.sort((a, b) => (a.range?.start ?? -1) - (b.range?.start ?? -1)
    || (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1)));
}

export function summarisePreflight(issues: readonly PreflightIssue[]): string {
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.length - errors;
  if (issues.length === 0) return "問題は見つかりませんでした。";
  const parts = [errors > 0 ? `書き出しを止める問題 ${errors} 件` : "", warnings > 0 ? `確かめてほしい点 ${warnings} 件` : ""].filter(Boolean);
  return `${parts.join("、")}があります。`;
}
