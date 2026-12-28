/**
 * Builds the Library Index (0.2.15, #45) from portable files only: the Private Shelf entities and the files of each
 * Project. Reads, never writes. Each source is independent: one that cannot be read is reported as unavailable and
 * the others are still indexed (D-LIX-03), so local data stays searchable when anything else fails.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { QuoteRef } from "@maginalia/writing-core" with { "resolution-mode": "import" };
import { BIBLIOGRAPHY_RELATIVE_PATH, parseBibliographyFile } from "../../bibliography/shared/schema";
import type { IndexEntry, IndexFields, IndexSourceStatus, LibraryIndexFile } from "../shared/model";
import { LIBRARY_INDEX_VERSION, MAX_INDEX_ENTRIES } from "../shared/model";

export const MAX_PROJECT_MARKDOWN_FILES = 5_000;
export const MAX_MARKDOWN_BYTES = 4 * 1024 * 1024;
export const MAX_MATERIALS = 2_000;
const MAX_TEXT_FIELD = 4_000;
const MAX_DEPTH = 12;

/** writing-core is an ES module and the main process is CommonJS, so it is loaded with a dynamic import (as in shelf-resolution.ts). */
export type QuoteRefParser = (marker: string) => QuoteRef | null;
let quoteRefParserPromise: Promise<QuoteRefParser> | undefined;
export async function loadQuoteRefParser(): Promise<QuoteRefParser> {
  quoteRefParserPromise ??= import("@maginalia/writing-core").then((core) => core.parseQuoteRef);
  return quoteRefParserPromise;
}

/** The parts of a Shelf book and annotation the index reads (both the 0.1 and 0.4 shapes). */
export interface ShelfBookLike {
  readonly id: string;
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly publisher?: string;
  readonly year?: number;
  readonly isbn13?: string;
  readonly url?: string;
}
export interface ShelfAnnotationLike {
  readonly id: string;
  readonly source: string | { readonly id: string };
  readonly quote: string;
  readonly location?: { readonly page?: number; readonly path?: string };
  readonly url?: string;
  readonly isbn13?: string;
  readonly comment?: string;
  readonly privateMemo?: string;
  readonly deviceMetadata?: Record<string, unknown>;
}
export interface ShelfEntitiesLike {
  readonly books: readonly ShelfBookLike[];
  readonly annotations: readonly ShelfAnnotationLike[];
}

export interface IndexProject {
  /** `project:<identity>`; the same Project registered and open is indexed once. */
  readonly key: string;
  readonly title: string;
  readonly root: string;
}

function compact(fields: IndexFields): IndexFields {
  const out: IndexFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string" && value.trim().length > 0) out[key as keyof IndexFields] = value;
  }
  return out;
}

/**
 * The canonical Shelf snapshot of a Format v0.1 annotation keeps only its identity and quotation; its private memo
 * lives in the snapshot's records. Put the memo back on the annotation so `memo:` finds it (read-only, in memory).
 */
export function withRecordMemos(entities: ShelfEntitiesLike, records: readonly { readonly annotationId: string; readonly privateMemo?: string }[]): ShelfEntitiesLike {
  const memos = new Map<string, string>();
  for (const record of records) if (typeof record.privateMemo === "string" && record.privateMemo.trim().length > 0) memos.set(record.annotationId, record.privateMemo);
  if (memos.size === 0) return entities;
  return {
    books: entities.books,
    annotations: entities.annotations.map((annotation) => {
      const memo = memos.get(annotation.id);
      return memo === undefined || annotation.privateMemo !== undefined ? annotation : { ...annotation, privateMemo: memo };
    })
  };
}

export function shelfEntries(entities: ShelfEntitiesLike): IndexEntry[] {
  const books = new Map<string, ShelfBookLike>();
  const entries: IndexEntry[] = [];
  for (const book of entities.books) {
    books.set(book.id, book);
    entries.push({
      id: `book:${book.id}`,
      kind: "book",
      fields: compact({
        title: book.title,
        author: book.authors?.join("、"),
        publisher: book.publisher,
        year: book.year === undefined ? undefined : String(book.year),
        isbn: book.isbn13,
        url: book.url
      })
    });
  }
  for (const annotation of entities.annotations) {
    const sourceId = typeof annotation.source === "string" ? annotation.source : annotation.source.id;
    const book = books.get(sourceId);
    const page = annotation.location?.page;
    const reviewer = annotation.deviceMetadata?.maginaliaReviewer;
    const alias = typeof reviewer === "object" && reviewer !== null && typeof (reviewer as { annotationId?: unknown }).annotationId === "string"
      ? (reviewer as { annotationId: string }).annotationId : undefined;
    entries.push({
      id: `quote:${annotation.id}`,
      kind: "quote",
      quoteId: annotation.id,
      ...(alias === undefined || alias === annotation.id ? {} : { quoteAlias: alias }),
      fields: compact({
        quote: annotation.quote,
        memo: [annotation.privateMemo, annotation.comment].filter((value) => typeof value === "string" && value.trim().length > 0).join("\n"),
        locator: page === undefined ? annotation.location?.path : `p.${page}`,
        title: book?.title,
        author: book?.authors?.join("、"),
        publisher: book?.publisher,
        year: book?.year === undefined ? undefined : String(book.year),
        isbn: annotation.isbn13 ?? book?.isbn13,
        url: annotation.url ?? book?.url
      })
    });
  }
  return entries;
}

const MARKER = /<!-- maginalia:quote-ref v\d+ [^\n]*?-->/gu;

/** Title, headings-as-text, and QuoteRef uses of one Markdown file (pure). */
export function markdownEntries(project: IndexProject, relativePath: string, text: string, parseQuoteRef: QuoteRefParser): IndexEntry[] {
  const lines = text.split(/\r?\n/u);
  const heading = lines.find((line) => /^#\s+\S/u.test(line));
  const title = heading === undefined ? path.posix.basename(relativePath).replace(/\.(md|markdown)$/iu, "") : heading.replace(/^#\s+/u, "").trim();
  const plain = text.replace(MARKER, " ").replace(/\s+/gu, " ").slice(0, MAX_TEXT_FIELD);
  const entries: IndexEntry[] = [{
    id: `document:${project.key}:${relativePath}`,
    kind: "document",
    projectKey: project.key,
    relativePath,
    fields: compact({ title, project: project.title, path: relativePath, text: plain })
  }];
  lines.forEach((line, index) => {
    for (const match of line.matchAll(MARKER)) {
      const ref = parseQuoteRef(match[0]);
      if (ref === null) continue;
      entries.push({
        id: `citation:${project.key}:${relativePath}:${index + 1}:${match.index}`,
        kind: "citation",
        projectKey: project.key,
        relativePath,
        line: index + 1,
        quoteId: ref.quoteId,
        fields: compact({ title, project: project.title, path: relativePath, text: line.replace(MARKER, "〔引用〕").slice(0, 400) })
      });
    }
  });
  return entries;
}

async function isPlainDirectory(target: string): Promise<boolean> {
  const info = await lstat(target).catch(() => null);
  return info !== null && info.isDirectory() && !info.isSymbolicLink();
}

/** Markdown files of a Project (no hidden folders, no node_modules, no links), relative with `/`. */
export async function listMarkdown(root: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(directory: string, relative: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH || found.length >= MAX_PROJECT_MARKDOWN_FILES) return;
    const names = (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of names) {
      if (found.length >= MAX_PROJECT_MARKDOWN_FILES) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const nextRelative = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), nextRelative, depth + 1);
      else if (entry.isFile() && /\.(md|markdown)$/iu.test(entry.name)) found.push(nextRelative);
    }
  }
  await walk(root, "", 0);
  return found;
}

async function readSmallText(file: string, limit: number): Promise<string | null> {
  const info = await lstat(file).catch(() => null);
  if (info === null || !info.isFile() || info.isSymbolicLink() || info.size > limit) return null;
  return readFile(file, "utf8");
}

function digest(parts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part).update("\u0000");
  return hash.digest("hex").slice(0, 32);
}

/** The Shelf as the index saw it: ids, words and memos of every book and annotation (in memory, no file access). */
export function shelfFingerprint(entities: ShelfEntitiesLike): string {
  const parts: string[] = [];
  for (const book of entities.books) {
    parts.push(`b:${book.id}:${book.title ?? ""}:${book.authors?.join("、") ?? ""}:${book.publisher ?? ""}:${book.year ?? ""}:${book.isbn13 ?? ""}:${book.url ?? ""}`);
  }
  for (const annotation of entities.annotations) {
    const sourceId = typeof annotation.source === "string" ? annotation.source : annotation.source.id;
    const reviewer = annotation.deviceMetadata?.maginaliaReviewer;
    const reviewerAnnotationId = typeof reviewer === "object" && reviewer !== null && typeof (reviewer as { annotationId?: unknown }).annotationId === "string"
      ? (reviewer as { annotationId: string }).annotationId
      : "";
    parts.push(`a:${annotation.id}:${sourceId}:${annotation.quote}:${annotation.privateMemo ?? ""}:${annotation.comment ?? ""}:${annotation.location?.page ?? ""}:${annotation.location?.path ?? ""}:${annotation.isbn13 ?? ""}:${annotation.url ?? ""}:${reviewerAnnotationId}`);
  }
  return digest(parts.sort());
}

async function statPart(file: string, label: string): Promise<string> {
  const info = await lstat(file).catch(() => null);
  return info === null ? `${label}:-` : `${label}:${info.size}:${Math.trunc(info.mtimeMs)}`;
}

/**
 * A Project as the index saw it: the names, sizes and modification times of its Markdown files, its reference list
 * and its materials. Cheap (no file is read), so a search can notice a change and rebuild (0.2.15 h4).
 */
export async function projectFingerprint(project: IndexProject): Promise<string> {
  if (!await isPlainDirectory(project.root)) return "missing";
  const parts: string[] = [];
  for (const relativePath of await listMarkdown(project.root)) parts.push(await statPart(path.join(project.root, ...relativePath.split("/")), `m:${relativePath}`));
  parts.push(await statPart(path.join(project.root, ...BIBLIOGRAPHY_RELATIVE_PATH.split("/")), "bib"));
  const knowledge = path.join(project.root, ".maginalia", "knowledge");
  if (await isPlainDirectory(knowledge)) {
    const dirs = (await readdir(knowledge, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^doc-[0-9a-f]{16}$/u.test(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name))
      .slice(0, MAX_MATERIALS);
    for (const entry of dirs) {
      parts.push(await statPart(path.join(knowledge, entry.name, "document.json"), `k:${entry.name}`));
    }
  }
  return digest(parts);
}

/** Hand-entered reference-list entries of a Project (0.2.13). */
async function referenceEntries(project: IndexProject): Promise<IndexEntry[]> {
  const text = await readSmallText(path.join(project.root, ...BIBLIOGRAPHY_RELATIVE_PATH.split("/")), 2 * 1024 * 1024).catch(() => null);
  if (text === null) return [];
  const parsed = parseBibliographyFile(text);
  if (parsed.kind !== "ok") return [];
  return parsed.value.manual.map((entry) => ({
    id: `reference:${project.key}:${entry.id}`,
    kind: "reference" as const,
    projectKey: project.key,
    fields: compact({ title: entry.title, author: entry.authors?.join("、"), publisher: entry.publisher, year: entry.publishedDate, url: entry.url, project: project.title })
  }));
}

/** Imported materials (0.2.4, `.maginalia/knowledge/<id>/document.json`): title, file name and the first text. */
async function materialEntries(project: IndexProject): Promise<IndexEntry[]> {
  const base = path.join(project.root, ".maginalia", "knowledge");
  if (!await isPlainDirectory(base)) return [];
  const entries: IndexEntry[] = [];
  for (const entry of (await readdir(base, { withFileTypes: true })).slice(0, MAX_MATERIALS)) {
    if (!entry.isDirectory() || !/^doc-[0-9a-f]{16}$/u.test(entry.name)) continue;
    const text = await readSmallText(path.join(base, entry.name, "document.json"), 32 * 1024 * 1024).catch(() => null);
    if (text === null) continue;
    let document: { title?: unknown; source?: { fileName?: unknown }; segments?: unknown };
    try { document = JSON.parse(text) as typeof document; } catch { continue; }
    const fileName = typeof document.source?.fileName === "string" ? document.source.fileName : undefined;
    const title = typeof document.title === "string" ? document.title : fileName;
    const body = Array.isArray(document.segments)
      ? document.segments.map((segment) => (typeof segment === "object" && segment !== null && typeof (segment as { text?: unknown }).text === "string" ? (segment as { text: string }).text : "")).join(" ").replace(/\s+/gu, " ").slice(0, MAX_TEXT_FIELD)
      : undefined;
    entries.push({
      id: `material:${project.key}:${entry.name}`,
      kind: "material",
      projectKey: project.key,
      relativePath: `.maginalia/knowledge/${entry.name}`,
      fields: compact({ title, path: fileName, text: body, project: project.title })
    });
  }
  return entries;
}

export async function projectEntries(project: IndexProject, parseQuoteRef?: QuoteRefParser): Promise<IndexEntry[]> {
  if (!await isPlainDirectory(project.root)) throw new Error("Project のフォルダが見つかりません。");
  const parse = parseQuoteRef ?? await loadQuoteRefParser();
  const entries: IndexEntry[] = [];
  for (const relativePath of await listMarkdown(project.root)) {
    const text = await readSmallText(path.join(project.root, ...relativePath.split("/")), MAX_MARKDOWN_BYTES).catch(() => null);
    if (text !== null) entries.push(...markdownEntries(project, relativePath, text, parse));
  }
  entries.push(...await referenceEntries(project));
  entries.push(...await materialEntries(project));
  return entries;
}

/** Shelf quotations learn which Projects use them (searchable with `project:`). */
export function linkCitations(entries: readonly IndexEntry[], projectTitles: ReadonlyMap<string, string>): IndexEntry[] {
  const usedIn = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (entry.kind !== "citation" || entry.quoteId === undefined || entry.projectKey === undefined) continue;
    const title = projectTitles.get(entry.projectKey);
    if (title === undefined) continue;
    (usedIn.get(entry.quoteId) ?? usedIn.set(entry.quoteId, new Set()).get(entry.quoteId)!).add(title);
  }
  const quoteFields = new Map<string, IndexFields>();
  for (const entry of entries) {
    if (entry.kind !== "quote" || entry.quoteId === undefined) continue;
    quoteFields.set(entry.quoteId, entry.fields);
    if (entry.quoteAlias !== undefined) quoteFields.set(entry.quoteAlias, entry.fields);
  }
  return entries.map((entry) => {
    if (entry.kind === "quote" && entry.quoteId !== undefined) {
      const projects = new Set([...(usedIn.get(entry.quoteId) ?? []), ...(entry.quoteAlias === undefined ? [] : usedIn.get(entry.quoteAlias) ?? [])]);
      if (projects.size > 0) return { ...entry, fields: { ...entry.fields, project: [...projects].join("、") } };
    }
    if (entry.kind === "citation" && entry.quoteId !== undefined) {
      // A citation is found by its quotation's words, book and author too.
      const quote = quoteFields.get(entry.quoteId);
      if (quote !== undefined) {
        return { ...entry, fields: { ...entry.fields, quote: quote.quote, author: quote.author, isbn: quote.isbn, locator: quote.locator, ...(quote.title === undefined ? {} : { title: `${entry.fields.title ?? ""}（${quote.title}）` }) } };
      }
    }
    return entry;
  });
}

export interface BuildSources {
  readonly readShelf: () => Promise<ShelfEntitiesLike | { readonly unavailable: string }>;
  readonly projects: () => Promise<readonly (IndexProject | { readonly key: string; readonly title: string; readonly unavailable: string })[]>;
  readonly now?: () => Date;
}

export async function buildLibraryIndex(sources: BuildSources): Promise<LibraryIndexFile> {
  const statuses: IndexSourceStatus[] = [];
  let entries: IndexEntry[] = [];
  try {
    const shelf = await sources.readShelf();
    if ("unavailable" in shelf) statuses.push({ kind: "shelf", key: "shelf", title: "本棚", status: "unavailable", message: shelf.unavailable, entries: 0 });
    else {
      const found = shelfEntries(shelf);
      entries.push(...found);
      statuses.push({ kind: "shelf", key: "shelf", title: "本棚", status: "ok", entries: found.length, fingerprint: shelfFingerprint(shelf) });
    }
  } catch {
    statuses.push({ kind: "shelf", key: "shelf", title: "本棚", status: "unavailable", message: "本棚を読めませんでした。", entries: 0 });
  }
  const titles = new Map<string, string>();
  let projects: Awaited<ReturnType<BuildSources["projects"]>> = [];
  try {
    projects = await sources.projects();
  } catch {
    statuses.push({ kind: "project", key: "project:*", title: "Research Table", status: "unavailable", message: "Research Table の Project 一覧を読めませんでした。", entries: 0 });
  }
  for (const project of projects) {
    titles.set(project.key, project.title);
    if ("unavailable" in project) {
      statuses.push({ kind: "project", key: project.key, title: project.title, status: "unavailable", message: project.unavailable, entries: 0 });
      continue;
    }
    try {
      // Taken before reading, so a file changed while the index is built is seen as a change next time.
      const fingerprint = await projectFingerprint(project).catch(() => undefined);
      const found = await projectEntries(project);
      entries.push(...found);
      statuses.push({ kind: "project", key: project.key, title: project.title, status: "ok", entries: found.length, ...(fingerprint === undefined ? {} : { fingerprint }) });
    } catch (error) {
      statuses.push({ kind: "project", key: project.key, title: project.title, status: "unavailable", message: error instanceof Error && /[ぁ-んァ-ン一-龠]/u.test(error.message) ? error.message : "Project のファイルを読めませんでした。", entries: 0 });
    }
  }
  entries = linkCitations(entries, titles).slice(0, MAX_INDEX_ENTRIES);
  return { version: LIBRARY_INDEX_VERSION, builtAt: (sources.now?.() ?? new Date()).toISOString(), sources: statuses, entries };
}
