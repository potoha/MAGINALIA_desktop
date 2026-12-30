/**
 * What the Library Index search screen shows (0.2.15 follow-up, PO 2026-12-08: proper results and an advanced search).
 * Pure: no DOM. The renderer turns these into elements; tests check them directly.
 */
import { foldText, highlightTerms, KIND_LABELS, parseQuery, quoteQueryValue, type IndexEntry, type IndexEntryKind, type IndexField } from "./model";

/** The advanced-search form. Every field is optional; together they are ANDed. */
export interface AdvancedForm {
  readonly words: string;
  readonly phrase: string;
  readonly exclude: string;
  readonly title: string;
  readonly author: string;
  readonly publisher: string;
  readonly yearFrom: string;
  readonly yearTo: string;
  readonly isbn: string;
  readonly url: string;
  readonly quote: string;
  readonly memo: string;
  readonly page: string;
  readonly project: string;
  readonly path: string;
  readonly text: string;
  readonly kinds: readonly IndexEntryKind[];
}

export const EMPTY_FORM: AdvancedForm = Object.freeze({
  words: "", phrase: "", exclude: "", title: "", author: "", publisher: "", yearFrom: "", yearTo: "", isbn: "", url: "",
  quote: "", memo: "", page: "", project: "", path: "", text: "", kinds: Object.freeze([]) as readonly IndexEntryKind[]
});

/** The form's text fields in screen order, with the query prefix each one writes. */
export const FORM_FIELDS: readonly { readonly key: keyof AdvancedForm & string; readonly label: string; readonly prefix: IndexField | null; readonly hint?: string }[] = Object.freeze([
  { key: "title", label: "書名・題名", prefix: "title" },
  { key: "author", label: "著者", prefix: "author" },
  { key: "publisher", label: "出版者", prefix: "publisher" },
  { key: "isbn", label: "ISBN", prefix: "isbn", hint: "ハイフンはあってもなくても" },
  { key: "quote", label: "引用の文", prefix: "quote" },
  { key: "memo", label: "メモ", prefix: "memo" },
  { key: "page", label: "ページ・場所", prefix: "locator" },
  { key: "project", label: "Project", prefix: "project" },
  { key: "path", label: "ファイル名", prefix: "path" },
  { key: "text", label: "文書の本文", prefix: "text" },
  { key: "url", label: "URL", prefix: "url" }
]);

const PREFIX_WORD: Readonly<Record<IndexField, string>> = {
  title: "title", author: "author", publisher: "publisher", year: "year", isbn: "isbn", url: "url", quote: "quote",
  memo: "memo", locator: "page", project: "project", path: "path", text: "text"
};

function splitWords(value: string): string[] {
  return value.trim().split(/[\s　]+/u).filter((word) => word.length > 0);
}

/** Form → the query text shown in the search box (so the box always says what is searched). */
export function queryFromForm(form: AdvancedForm): string {
  const parts: string[] = [];
  for (const word of splitWords(form.words)) parts.push(quoteQueryValue(word));
  if (form.phrase.trim().length > 0) parts.push(`「${form.phrase.trim().replace(/[「」]/gu, "")}」`);
  for (const field of FORM_FIELDS) {
    const value = (form[field.key] as string).trim();
    if (value.length > 0 && field.prefix !== null) parts.push(`${PREFIX_WORD[field.prefix]}:${quoteQueryValue(value)}`);
  }
  const from = form.yearFrom.trim().replace(/\D/gu, "").slice(0, 4);
  const to = form.yearTo.trim().replace(/\D/gu, "").slice(0, 4);
  if (from.length > 0 || to.length > 0) parts.push(from === to ? `year:${from}` : `year:${from}..${to}`);
  if (form.kinds.length > 0) parts.push(`kind:${form.kinds.map((kind) => KIND_WORD[kind]).join(",")}`);
  for (const word of splitWords(form.exclude)) parts.push(`-${quoteQueryValue(word)}`);
  return parts.join(" ");
}

const KIND_WORD: Readonly<Record<IndexEntryKind, string>> = { book: "本", quote: "引用", citation: "使用箇所", document: "文書", reference: "参考文献", material: "資料" };
const KIND_FROM_WORD: Readonly<Record<string, IndexEntryKind>> = {
  本: "book", book: "book", 引用: "quote", quote: "quote", 使用箇所: "citation", citation: "citation", 文書: "document", document: "document",
  参考文献: "reference", reference: "reference", 資料: "material", material: "material"
};

/** Query text → the form (to open the advanced search on what is already typed). Unknown parts become words. */
export function formFromQuery(query: string): AdvancedForm {
  const form: { -readonly [K in keyof AdvancedForm]: AdvancedForm[K] } = { ...EMPTY_FORM, kinds: [] };
  const words: string[] = [];
  const exclude: string[] = [];
  for (const term of parseQuery(query)) {
    if (term.negate === true) { if (term.field === null) exclude.push(term.value); else words.push(`-${term.field}:${term.value}`); continue; }
    if (term.field === null) { if (term.quoted === true && form.phrase.length === 0) form.phrase = term.value; else words.push(term.quoted === true ? `「${term.value}」` : term.value); continue; }
    if (term.field === "kind") {
      const kinds = term.value.split(/[,、，]/u).map((part) => KIND_FROM_WORD[foldText(part.trim())] ?? KIND_FROM_WORD[part.trim()]).filter((kind): kind is IndexEntryKind => kind !== undefined);
      form.kinds = [...new Set([...form.kinds, ...kinds])];
      continue;
    }
    if (term.field === "year") {
      const range = /^(\d{1,4})?\s*(?:\.\.|〜|~)\s*(\d{1,4})?$/u.exec(foldText(term.value));
      if (range !== null) { form.yearFrom = range[1] ?? ""; form.yearTo = range[2] ?? ""; }
      else { form.yearFrom = term.value; form.yearTo = term.value; }
      continue;
    }
    const slot = FORM_FIELDS.find((field) => field.prefix === term.field);
    if (slot !== undefined && (form[slot.key] as string).length === 0) (form as Record<string, unknown>)[slot.key] = term.value;
    else words.push(`${PREFIX_WORD[term.field]}:${quoteQueryValue(term.value)}`);
  }
  form.words = words.join(" ");
  form.exclude = exclude.join(" ");
  return form;
}

/** One piece of text and whether it is a hit. */
export interface Segment { readonly text: string; readonly hit: boolean }

/** Split `text` into hit / not-hit pieces for the query's words (NFKC- and case-insensitive). */
export function highlight(text: string, query: string): Segment[] {
  const words = highlightTerms(query).map((word) => foldText(word)).filter((word) => word.length > 0);
  if (words.length === 0 || text.length === 0) return [{ text, hit: false }];
  // Fold per character so positions map back to the original text (NFKC may change a character's length).
  const chars = [...text];
  const folded: string[] = chars.map((char) => foldText(char));
  const joined = folded.join("");
  const starts: number[] = [];
  let offset = 0;
  for (const part of folded) { starts.push(offset); offset += part.length; }
  const marks = new Array<boolean>(chars.length).fill(false);
  for (const word of words) {
    let at = joined.indexOf(word);
    while (at >= 0) {
      const end = at + word.length;
      for (let index = 0; index < chars.length; index += 1) {
        const from = starts[index]!; const to = from + folded[index]!.length;
        if (to > at && from < end) marks[index] = true;
      }
      at = joined.indexOf(word, end);
    }
  }
  const segments: Segment[] = [];
  for (let index = 0; index < chars.length; index += 1) {
    const last = segments[segments.length - 1];
    if (last !== undefined && last.hit === marks[index]) segments[segments.length - 1] = { text: last.text + chars[index], hit: last.hit };
    else segments.push({ text: chars[index]!, hit: marks[index]! });
  }
  return segments;
}

/** A short piece of `text` around the first hit (or its start), at most `size` characters. */
export function snippet(text: string, query: string, size = 120): string {
  const chars = [...text.replace(/\s+/gu, " ").trim()];
  if (chars.length <= size) return chars.join("");
  const folded = chars.map((char) => foldText(char)).join("");
  const word = highlightTerms(query).map((value) => foldText(value)).find((value) => value.length > 0 && folded.includes(value));
  let start = 0;
  if (word !== undefined) {
    // Count characters up to the folded position (close enough for snippets).
    let position = folded.indexOf(word); let index = 0; let seen = 0;
    while (index < chars.length && seen + foldText(chars[index]!).length <= position) { seen += foldText(chars[index]!).length; index += 1; }
    position = index;
    start = Math.max(0, Math.min(position - Math.floor(size / 3), chars.length - size));
  }
  return `${start > 0 ? "…" : ""}${chars.slice(start, start + size).join("")}${start + size < chars.length ? "…" : ""}`;
}

/** What the result's main line, side lines and quoted text are. */
export interface ResultView {
  readonly kindLabel: string;
  readonly heading: string;
  readonly byline: string;
  readonly excerpt: string;
  readonly place: string;
}

export function viewOf(entry: IndexEntry, query: string): ResultView {
  const f = entry.fields;
  const heading = f.title ?? (f.quote === undefined ? undefined : snippet(f.quote, query, 40)) ?? entry.relativePath ?? "（題名なし）";
  const byline = [f.author, f.publisher, f.year, f.isbn === undefined ? undefined : `ISBN ${f.isbn}`, f.locator]
    .filter((value): value is string => value !== undefined && value.length > 0).join("・");
  const body = entry.kind === "quote" || entry.kind === "citation" ? f.quote ?? f.text : f.text ?? f.quote;
  const excerptParts = [body === undefined ? "" : snippet(body, query), f.memo === undefined ? "" : `メモ：${snippet(f.memo, query, 60)}`];
  if (entry.kind === "reference" && f.url !== undefined) excerptParts.push(f.url);
  const placeParts = [f.project, entry.kind === "material" ? f.path : entry.relativePath === undefined ? undefined : `${entry.relativePath}${entry.line === undefined ? "" : `（${entry.line} 行目）`}`];
  if (entry.kind === "quote" && f.project !== undefined) placeParts[0] = `使っている Project：${f.project}`;
  return {
    kindLabel: KIND_LABELS[entry.kind],
    heading,
    byline,
    excerpt: excerptParts.filter((part) => part.length > 0).join("　"),
    place: placeParts.filter((part): part is string => part !== undefined && part.length > 0).join(" › ")
  };
}

/** What a result can do, decided from where it lives. The renderer runs it; `note` explains a missing action. */
export type ResultAction =
  | { readonly kind: "open-document"; readonly label: string; readonly relativePath: string; readonly line?: number }
  | { readonly kind: "open-in-project"; readonly label: string; readonly projectKey: string; readonly relativePath: string; readonly line?: number }
  /** Beside the manuscript, only to look at; the open Project stays. */
  | { readonly kind: "view-document"; readonly label: string; readonly projectKey: string; readonly relativePath: string }
  | { readonly kind: "run-command"; readonly label: string; readonly command: string; readonly projectKey?: string }
  | { readonly kind: "copy"; readonly label: string; readonly text: string };

export interface ActionContext {
  /** The open Project's key in the index. */
  readonly openProjectKey?: string;
  /** True when a Project with this key can be opened from the Workdesk now. */
  readonly canOpenProject: (projectKey: string) => boolean;
  /** True when the screen can show another registered Project's document read-only. */
  readonly canViewDocuments?: boolean;
}

export interface ActionsOf { readonly actions: readonly ResultAction[]; readonly note?: string }

function citationText(entry: IndexEntry): string {
  const f = entry.fields;
  const source = [f.author, f.title === undefined ? undefined : `『${f.title.replace(/^.*（(.+)）$/u, "$1")}』`, f.locator].filter((value) => value !== undefined).join("");
  return `${f.quote === undefined ? "" : `「${f.quote}」`}${source.length > 0 ? `（${source}）` : ""}`;
}

function bookText(entry: IndexEntry): string {
  const f = entry.fields;
  return [f.author, f.title === undefined ? undefined : `『${f.title}』`, f.publisher, f.year].filter((value) => value !== undefined).join("、");
}

export function actionsOf(entry: IndexEntry, context: ActionContext): ActionsOf {
  const inOpen = entry.projectKey !== undefined && entry.projectKey === context.openProjectKey;
  const elsewhere = entry.projectKey !== undefined && !inOpen;
  const openable = elsewhere && context.canOpenProject(entry.projectKey!);
  const unreachable = "この Project は Research Table から開けません（Research Table に登録していないか、この PC に見つかりません）。";
  switch (entry.kind) {
    case "document":
    case "citation": {
      if (entry.relativePath === undefined) return { actions: [] };
      const line = entry.line === undefined ? {} : { line: entry.line };
      const actions: ResultAction[] = [];
      if (inOpen) actions.push({ kind: "open-document", label: entry.kind === "citation" ? "その行を開く" : "開く", relativePath: entry.relativePath, ...line });
      else if (openable) actions.push({ kind: "open-in-project", label: "Project を開いて移動", projectKey: entry.projectKey!, relativePath: entry.relativePath, ...line });
      if (elsewhere && context.canViewDocuments === true && entry.projectKey!.startsWith("project:")) actions.push({ kind: "view-document", label: "見るだけで開く", projectKey: entry.projectKey!, relativePath: entry.relativePath });
      if (entry.kind === "citation" && entry.fields.quote !== undefined) actions.push({ kind: "copy", label: "引用文をコピー", text: citationText(entry) });
      return elsewhere && !openable ? { actions, note: unreachable } : { actions };
    }
    case "material":
      if (inOpen) return { actions: [{ kind: "run-command", label: "資料の一覧を開く", command: "maginalia.knowledge.open" }] };
      if (openable) return { actions: [{ kind: "run-command", label: "Project を開いて資料の一覧へ", command: "maginalia.knowledge.open", projectKey: entry.projectKey! }] };
      return { actions: [], note: unreachable };
    case "reference":
      if (inOpen) return { actions: [{ kind: "run-command", label: "参考文献を開く", command: "maginalia.bibliography.edit" }] };
      if (openable) return { actions: [{ kind: "run-command", label: "Project を開いて参考文献へ", command: "maginalia.bibliography.edit", projectKey: entry.projectKey! }] };
      return { actions: [], note: unreachable };
    case "quote":
      return { actions: [{ kind: "copy", label: "引用文をコピー", text: citationText(entry) }], note: entry.fields.project === undefined ? "本棚の引用です。原稿にはまだ使っていません。" : undefined };
    case "book":
      return { actions: [{ kind: "copy", label: "書誌をコピー", text: bookText(entry) }] };
  }
}

/** The order the result list can be put in. "relevance" is the server's order. */
export type SortOrder = "relevance" | "title" | "year-new" | "year-old" | "place";
export const SORT_LABELS: Readonly<Record<SortOrder, string>> = { relevance: "関連の高い順", title: "書名・題名順", "year-new": "発行年の新しい順", "year-old": "発行年の古い順", place: "Project・ファイル順" };

function yearOf(entry: IndexEntry): number | null {
  const match = /\d{4}/u.exec(entry.fields.year ?? "");
  return match === null ? null : Number(match[0]);
}

export function sortResults(results: readonly IndexEntry[], order: SortOrder): IndexEntry[] {
  const list = results.map((entry, index) => ({ entry, index }));
  const collator = new Intl.Collator("ja");
  const byIndex = (a: { index: number }, b: { index: number }): number => a.index - b.index;
  switch (order) {
    case "relevance": return results.slice();
    case "title": list.sort((a, b) => collator.compare(a.entry.fields.title ?? "￿", b.entry.fields.title ?? "￿") || byIndex(a, b)); break;
    case "year-new":
    case "year-old": list.sort((a, b) => {
      const ya = yearOf(a.entry); const yb = yearOf(b.entry);
      if (ya === null || yb === null) return (ya === null ? 1 : 0) - (yb === null ? 1 : 0) || byIndex(a, b);
      return (order === "year-new" ? yb - ya : ya - yb) || byIndex(a, b);
    }); break;
    case "place": list.sort((a, b) => collator.compare(`${a.entry.fields.project ?? "￿"}/${a.entry.relativePath ?? ""}`, `${b.entry.fields.project ?? "￿"}/${b.entry.relativePath ?? ""}`) || (a.entry.line ?? 0) - (b.entry.line ?? 0) || byIndex(a, b)); break;
  }
  return list.map((item) => item.entry);
}
