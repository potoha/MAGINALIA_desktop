/**
 * Cross-Project Library Index (0.2.15, #45): the cached index file and its typed search. Pure (no DOM, no Node).
 *
 * The index is a cache, never an authority: it is derived from the Private Shelf (books, annotations) and from the
 * files of the Projects (Markdown, QuoteRefs, `.maginalia/bibliography.json`, `.maginalia/knowledge/*`), and can be
 * dropped and rebuilt from them at any time. Nothing here writes to the Shelf or to a Project.
 */
export const LIBRARY_INDEX_VERSION = 1 as const;
export const MAX_INDEX_ENTRIES = 50_000;
export const MAX_INDEX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_SEARCH_RESULTS = 200;
export const MAX_QUERY_CHARS = 500;

export type IndexEntryKind = "book" | "quote" | "document" | "citation" | "reference" | "material";

export const INDEX_FIELDS = ["title", "author", "publisher", "year", "isbn", "url", "quote", "memo", "locator", "project", "path", "text"] as const;
export type IndexField = typeof INDEX_FIELDS[number];
export type IndexFields = Partial<Record<IndexField, string>>;

export interface IndexEntry {
  /** Stable within one build: `<kind>:<source key>`. */
  readonly id: string;
  readonly kind: IndexEntryKind;
  readonly fields: IndexFields;
  /** Present for entries that live in a Project. */
  readonly projectKey?: string;
  /** Project-relative path with `/`, for documents, citations and materials. */
  readonly relativePath?: string;
  readonly line?: number;
  /** Shelf annotation id behind a quote or a citation. */
  readonly quoteId?: string;
  /** A quote's Reviewer annotationId (QuoteRefs may use either id). */
  readonly quoteAlias?: string;
}

export type IndexSourceKind = "shelf" | "project";

export interface IndexSourceStatus {
  readonly kind: IndexSourceKind;
  /** `shelf`, or `project:<identity or open-Project id>`. */
  readonly key: string;
  readonly title: string;
  readonly status: "ok" | "unavailable";
  readonly message?: string;
  readonly entries: number;
}

export interface LibraryIndexFile {
  readonly version: typeof LIBRARY_INDEX_VERSION;
  readonly builtAt: string;
  readonly sources: readonly IndexSourceStatus[];
  readonly entries: readonly IndexEntry[];
}

const KINDS = new Set<IndexEntryKind>(["book", "quote", "document", "citation", "reference", "material"]);
const FIELD_SET = new Set<string>(INDEX_FIELDS);
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

function clean(value: unknown, max = 20_000): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(CONTROL, "").slice(0, max);
  return text.trim().length === 0 ? undefined : text;
}

function validEntry(value: unknown): IndexEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Record<string, unknown>;
  const id = clean(candidate.id, 600);
  if (id === undefined || typeof candidate.kind !== "string" || !KINDS.has(candidate.kind as IndexEntryKind)) return null;
  if (typeof candidate.fields !== "object" || candidate.fields === null) return null;
  const fields: IndexFields = {};
  for (const [key, raw] of Object.entries(candidate.fields as Record<string, unknown>)) {
    if (!FIELD_SET.has(key)) continue;
    const text = clean(raw);
    if (text !== undefined) fields[key as IndexField] = text;
  }
  const projectKey = clean(candidate.projectKey, 600);
  const relativePath = clean(candidate.relativePath, 2_000);
  const quoteId = clean(candidate.quoteId, 600);
  const quoteAlias = clean(candidate.quoteAlias, 600);
  const line = typeof candidate.line === "number" && Number.isSafeInteger(candidate.line) && candidate.line > 0 ? candidate.line : undefined;
  if (relativePath !== undefined && (relativePath.startsWith("/") || relativePath.split("/").includes(".."))) return null;
  return {
    id,
    kind: candidate.kind as IndexEntryKind,
    fields,
    ...(projectKey === undefined ? {} : { projectKey }),
    ...(relativePath === undefined ? {} : { relativePath }),
    ...(line === undefined ? {} : { line }),
    ...(quoteId === undefined ? {} : { quoteId }),
    ...(quoteAlias === undefined ? {} : { quoteAlias })
  };
}

function validSource(value: unknown): IndexSourceStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Record<string, unknown>;
  const key = clean(candidate.key, 600);
  const title = clean(candidate.title, 600) ?? "";
  if (key === undefined || (candidate.kind !== "shelf" && candidate.kind !== "project")) return null;
  if (candidate.status !== "ok" && candidate.status !== "unavailable") return null;
  const entries = typeof candidate.entries === "number" && Number.isSafeInteger(candidate.entries) && candidate.entries >= 0 ? candidate.entries : 0;
  const message = clean(candidate.message, 600);
  return { kind: candidate.kind, key, title, status: candidate.status, entries, ...(message === undefined ? {} : { message }) };
}

export type ParsedIndex =
  | { readonly kind: "ok"; readonly value: LibraryIndexFile }
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "corrupt" };

export function parseLibraryIndex(text: string): ParsedIndex {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "corrupt" };
  }
  if (typeof raw !== "object" || raw === null) return { kind: "corrupt" };
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.version === "number" && candidate.version > LIBRARY_INDEX_VERSION) return { kind: "unsupported-version", version: candidate.version };
  if (candidate.version !== LIBRARY_INDEX_VERSION || typeof candidate.builtAt !== "string" || !Array.isArray(candidate.entries) || !Array.isArray(candidate.sources)) return { kind: "corrupt" };
  if (candidate.entries.length > MAX_INDEX_ENTRIES) return { kind: "corrupt" };
  const entries: IndexEntry[] = [];
  for (const entry of candidate.entries) {
    const valid = validEntry(entry);
    if (valid === null) return { kind: "corrupt" };
    entries.push(valid);
  }
  const sources: IndexSourceStatus[] = [];
  for (const source of candidate.sources) {
    const valid = validSource(source);
    if (valid === null) return { kind: "corrupt" };
    sources.push(valid);
  }
  return { kind: "ok", value: { version: LIBRARY_INDEX_VERSION, builtAt: candidate.builtAt.slice(0, 40), sources, entries } };
}

export function serializeLibraryIndex(file: LibraryIndexFile): string {
  return `${JSON.stringify(file)}\n`;
}

/** NFKC, lower case, and for ISBNs no hyphens or spaces: the same folding on both sides of a match. */
export function foldText(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

function foldIsbn(value: string): string {
  return foldText(value).replace(/[-\s]/gu, "");
}

export const QUERY_FIELD_ALIASES: Readonly<Record<string, IndexField | "kind">> = Object.freeze({
  title: "title", 書名: "title", 題名: "title", タイトル: "title",
  author: "author", 著者: "author",
  publisher: "publisher", 出版者: "publisher", 出版社: "publisher",
  year: "year", 年: "year", 発行年: "year",
  isbn: "isbn",
  url: "url",
  quote: "quote", 引用: "quote",
  memo: "memo", メモ: "memo",
  page: "locator", locator: "locator", ページ: "locator", 場所: "locator",
  project: "project", プロジェクト: "project",
  path: "path", file: "path", ファイル: "path",
  text: "text", 本文: "text",
  kind: "kind", 種類: "kind"
});

export const KIND_LABELS: Readonly<Record<IndexEntryKind, string>> = Object.freeze({
  book: "本", quote: "引用", document: "文書", citation: "引用の使用箇所", reference: "参考文献（手入力）", material: "資料"
});

const KIND_ALIASES: Readonly<Record<string, IndexEntryKind>> = Object.freeze({
  book: "book", 本: "book", quote: "quote", 引用: "quote", document: "document", 文書: "document",
  citation: "citation", 使用箇所: "citation", reference: "reference", 参考文献: "reference", material: "material", 資料: "material"
});

export interface QueryTerm {
  readonly field: IndexField | "kind" | null;
  readonly value: string;
}

/** `author:山田 "時代の子" year:2020` → typed terms; unknown prefixes stay free text. Quotes keep spaces. */
export function parseQuery(query: string): QueryTerm[] {
  const terms: QueryTerm[] = [];
  const pattern = /(?:([^\s:：]+)[:：])?(?:"([^"]*)"|“([^”]*)”|「([^」]*)」|(\S+))/gu;
  for (const match of query.slice(0, MAX_QUERY_CHARS).matchAll(pattern)) {
    const prefix = match[1];
    const value = (match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").trim();
    const field = prefix === undefined ? null : QUERY_FIELD_ALIASES[foldText(prefix)] ?? QUERY_FIELD_ALIASES[prefix] ?? undefined;
    if (field === undefined) {
      const whole = `${prefix}:${value}`.trim();
      if (whole.length > 0) terms.push({ field: null, value: whole });
      continue;
    }
    if (value.length > 0) terms.push({ field, value });
  }
  return terms;
}

function fieldMatches(entry: IndexEntry, field: IndexField, value: string): boolean {
  const text = entry.fields[field];
  if (text === undefined) return false;
  return field === "isbn" ? foldIsbn(text).includes(foldIsbn(value)) : foldText(text).includes(foldText(value));
}

function termMatches(entry: IndexEntry, term: QueryTerm): boolean {
  if (term.field === "kind") {
    const kind = KIND_ALIASES[foldText(term.value)] ?? KIND_ALIASES[term.value];
    return kind !== undefined && entry.kind === kind;
  }
  if (term.field !== null) return fieldMatches(entry, term.field, term.value);
  return INDEX_FIELDS.some((field) => fieldMatches(entry, field, term.value));
}

const KIND_ORDER: Readonly<Record<IndexEntryKind, number>> = { book: 0, quote: 1, reference: 2, material: 3, document: 4, citation: 5 };

function score(entry: IndexEntry, terms: readonly QueryTerm[]): number {
  let value = KIND_ORDER[entry.kind];
  for (const term of terms) {
    if (term.field === null && entry.fields.title !== undefined && foldText(entry.fields.title).includes(foldText(term.value))) value -= 10;
  }
  return value;
}

export interface SearchOutcome {
  readonly results: readonly IndexEntry[];
  readonly total: number;
}

/** Every term must match (AND). Title hits first, then by kind. An empty query matches nothing. */
export function searchIndex(entries: readonly IndexEntry[], query: string, limit: number = MAX_SEARCH_RESULTS): SearchOutcome {
  const terms = parseQuery(query);
  if (terms.length === 0) return { results: [], total: 0 };
  const matched = entries.filter((entry) => terms.every((term) => termMatches(entry, term)));
  const ranked = matched.map((entry, index) => ({ entry, index, score: score(entry, terms) }))
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((item) => item.entry);
  return { results: ranked.slice(0, limit), total: matched.length };
}
