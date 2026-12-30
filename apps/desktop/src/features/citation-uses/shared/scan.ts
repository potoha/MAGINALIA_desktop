/**
 * Pure scanning for 「この引用を使っている文書を探す」 and 「Project の引用一覧」 (0.2.12, #46). No DOM, no Electron.
 * A citation is a QuoteRef marker in a Project Markdown document. Nothing here ever edits a document or a citation
 * record: a marker whose quotation is missing, and a document that could not be read, are reported, not removed.
 */
import { parseQuoteRef } from "@maginalia/writing-core";

const MARKER = /<!-- maginalia:quote-ref v\d+ [^\n]*?-->/gu;

export interface CitationDocument {
  readonly fileId: string;
  readonly displayName: string;
  readonly text: string;
}

export interface CitationUse {
  readonly fileId: string;
  readonly displayName: string;
  readonly quoteId: string;
  readonly display: "block" | "inline";
  readonly partial: boolean;
  /** UTF-16 offset and length of the marker in the document text. */
  readonly offset: number;
  readonly length: number;
  /** 1-based line of the marker. */
  readonly line: number;
  /** The text around the marker, with markers replaced by 〔引用〕, for recognising the place. */
  readonly context: string;
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let index = text.indexOf("\n"); index >= 0 && index < offset; index = text.indexOf("\n", index + 1)) line += 1;
  return line;
}

/** The line that holds the marker; when the marker is alone on its line, the previous non-empty line. */
export function contextAround(text: string, offset: number, length: number, limit = 60): string {
  const start = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const newline = text.indexOf("\n", offset + length);
  const end = newline < 0 ? text.length : newline;
  const clean = (value: string): string => value.replace(MARKER, "〔引用〕").replace(/\s+/gu, " ").trim();
  let line = clean(text.slice(start, end));
  if (line === "〔引用〕" || line.length === 0) {
    const before = text.slice(0, start).split("\n").map(clean).filter((value) => value.length > 0 && value !== "〔引用〕");
    line = before.length > 0 ? `${before[before.length - 1]!} → 〔引用〕` : "〔引用〕";
  }
  const characters = Array.from(line);
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : line;
}

export function scanCitations(documents: readonly CitationDocument[]): CitationUse[] {
  const uses: CitationUse[] = [];
  for (const document of documents) {
    for (const match of document.text.matchAll(MARKER)) {
      const ref = parseQuoteRef(match[0]);
      if (ref === null) continue;
      uses.push({
        fileId: document.fileId,
        displayName: document.displayName,
        quoteId: ref.quoteId,
        display: ref.display ?? "block",
        partial: ref.excerpt !== undefined,
        offset: match.index,
        length: match[0].length,
        line: lineAt(document.text, match.index),
        context: contextAround(document.text, match.index, match[0].length)
      });
    }
  }
  return uses;
}

export function usesOf(uses: readonly CitationUse[], quoteId: string): CitationUse[] {
  return uses.filter((use) => use.quoteId === quoteId);
}

/** What the resolver knows about one quotation (absent: not found in the Shelf, or the Shelf is unavailable). */
export interface QuotationInfo {
  readonly sourceKey: string;
  readonly sourceTitle: string;
  readonly authors: readonly string[];
  readonly quote: string;
  readonly page?: number | string;
}

export interface CitationGroup {
  /** `null` for the group of citations whose quotation was not found. */
  readonly sourceKey: string | null;
  readonly title: string;
  readonly authors: readonly string[];
  readonly items: readonly { readonly use: CitationUse; readonly info: QuotationInfo | undefined }[];
}

export const UNRESOLVED_GROUP_TITLE = "Shelf に見つからない引用（記録は消していません）";

/** Citations grouped by source title (then key), unresolved last; inside a group, by document then position. */
export function groupBySource(uses: readonly CitationUse[], info: ReadonlyMap<string, QuotationInfo>, unresolvedTitle: string = UNRESOLVED_GROUP_TITLE): CitationGroup[] {
  const groups = new Map<string | null, { title: string; authors: readonly string[]; items: { use: CitationUse; info: QuotationInfo | undefined }[] }>();
  for (const use of uses) {
    const known = info.get(use.quoteId);
    const key = known?.sourceKey ?? null;
    let group = groups.get(key);
    if (group === undefined) {
      group = { title: known?.sourceTitle || (key === null ? unresolvedTitle : "（題名なし）"), authors: known?.authors ?? [], items: [] };
      groups.set(key, group);
    }
    group.items.push({ use, info: known });
  }
  const byPlace = (a: { use: CitationUse }, b: { use: CitationUse }): number =>
    a.use.displayName.localeCompare(b.use.displayName, "ja") || a.use.offset - b.use.offset;
  return [...groups.entries()]
    .map(([sourceKey, group]) => ({ sourceKey, title: group.title, authors: group.authors, items: group.items.sort(byPlace) }))
    .sort((a, b) => (a.sourceKey === null ? 1 : 0) - (b.sourceKey === null ? 1 : 0) || a.title.localeCompare(b.title, "ja") || String(a.sourceKey).localeCompare(String(b.sourceKey)));
}
