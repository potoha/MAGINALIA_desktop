/**
 * Applying the Project bibliography to resolved sources (0.2.13, #57). Pure. Corrections replace only the fields
 * they give; manual entries marked `include` are added as sources of their own. The result keeps the Source shape
 * the existing reference list (renderer/reference-list.ts) formats, so export and 「Refresh References」 stay one
 * path. Missing fields are reported for 「参考文献の不足を確かめる」.
 */
import type { BibliographyFields, BibliographyFile, BibliographyKind, ManualBibliographyEntry } from "./schema";

/** The part of `@maginalia/source-core`'s Source this feature reads and writes. */
export interface SourceLike {
  readonly id: string;
  readonly type: BibliographyKind;
  readonly title?: string;
  readonly authors: readonly string[];
  readonly publisher?: string;
  readonly publishedDate?: string;
  readonly url?: string;
  readonly identifiers?: Readonly<Record<string, string>>;
}

export function correctedSource<S extends SourceLike>(source: S, fields: BibliographyFields | undefined): S {
  if (fields === undefined) return source;
  return Object.freeze({ ...source, ...fields }) as S;
}

export function manualSource(entry: ManualBibliographyEntry): SourceLike {
  return Object.freeze({
    id: entry.id,
    type: entry.kind,
    authors: entry.authors ?? [],
    ...(entry.title === undefined ? {} : { title: entry.title }),
    ...(entry.publisher === undefined ? {} : { publisher: entry.publisher }),
    ...(entry.publishedDate === undefined ? {} : { publishedDate: entry.publishedDate }),
    ...(entry.url === undefined ? {} : { url: entry.url })
  });
}

/** Sources with corrections applied, followed by the included manual entries. */
export function applyBibliography<S extends SourceLike>(sources: readonly S[], file: BibliographyFile): S[] {
  const corrected = sources.map((source) => correctedSource(source, file.overrides[source.id]));
  const manual = file.manual.filter((entry) => entry.include).map((entry) => manualSource(entry) as S);
  return [...corrected, ...manual];
}

export type MissingField = "title" | "authors" | "publisher" | "publishedDate" | "url";

export const MISSING_LABEL: Readonly<Record<MissingField, string>> = Object.freeze({
  title: "題名", authors: "著者", publisher: "出版者", publishedDate: "発行年", url: "URL"
});

/** What a reference of this kind should have: a book or zine needs title, authors, publisher and year; a web page title and URL. */
export function missingFields(source: SourceLike): MissingField[] {
  const missing: MissingField[] = [];
  const blank = (value: string | undefined): boolean => value === undefined || value.trim().length === 0;
  if (blank(source.title)) missing.push("title");
  if (source.type === "web") {
    if (blank(source.url)) missing.push("url");
  } else {
    if (source.authors.every((author) => author.trim().length === 0)) missing.push("authors");
    if (source.type !== "other" && blank(source.publisher)) missing.push("publisher");
    if (source.type !== "other" && blank(source.publishedDate)) missing.push("publishedDate");
  }
  return missing;
}
