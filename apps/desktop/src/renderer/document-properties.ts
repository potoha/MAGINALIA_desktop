import { Document, isMap, isNode, isScalar, isSeq, parseDocument } from "yaml";

import { PROJECT_DOCUMENT_TYPES, type ProjectDocumentType } from "../project-metadata";
import { isMarkdownFenceClosing, markdownFirstLevelHeadingContentStart, openingMarkdownFence } from "./markdown-fence";

export interface FrontMatterBoundary {
  readonly openingStart: number;
  readonly yamlStart: number;
  readonly yamlEnd: number;
  readonly closingStart: number;
  readonly closingEnd: number;
  readonly bodyStart: number;
  readonly lineEnding: "\n" | "\r\n" | "\r";
}

/** Front-matter detection must distinguish absence from an unclosed opener. */
export type FrontMatterScan =
  | { readonly kind: "none" }
  | { readonly kind: "bounded"; readonly boundary: FrontMatterBoundary }
  | { readonly kind: "unterminated"; readonly openingStart: number };

export interface DocumentProperties {
  readonly title: string;
  readonly type: ProjectDocumentType;
  readonly author: string;
  readonly tags: readonly string[];
  readonly created: string;
}

export type DocumentPropertiesState =
  | {
    readonly kind: "ready";
    readonly boundary: FrontMatterBoundary | undefined;
    /** The stored title, if one exists. It is used only for the exact H1 sync rule. */
    readonly metadataTitle: string | undefined;
    readonly properties: DocumentProperties;
  }
  | { readonly kind: "invalid"; readonly boundary: FrontMatterBoundary | undefined; readonly message: string }
  | { readonly kind: "raw-only"; readonly boundary: FrontMatterBoundary; readonly message: string };

export interface SourceEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

export type ApplyDocumentPropertiesResult =
  | { readonly kind: "applied"; readonly edit: SourceEdit; readonly properties: DocumentProperties }
  | { readonly kind: "unchanged"; readonly properties: DocumentProperties }
  | { readonly kind: "invalid"; readonly message: string };

interface SourceLine {
  readonly start: number;
  readonly end: number;
  readonly next: number;
  readonly text: string;
  readonly lineEnding: "\n" | "\r\n" | "\r" | undefined;
}

const DOCUMENT_TYPE_SET = new Set<string>(PROJECT_DOCUMENT_TYPES);

function sourceLineAt(source: string, start: number): SourceLine {
  let end = start;
  while (end < source.length && source[end] !== "\r" && source[end] !== "\n") end += 1;
  if (end === source.length) return { start, end, next: end, text: source.slice(start, end), lineEnding: undefined };
  if (source[end] === "\r" && source[end + 1] === "\n") {
    return { start, end, next: end + 2, text: source.slice(start, end), lineEnding: "\r\n" };
  }
  return { start, end, next: end + 1, text: source.slice(start, end), lineEnding: source[end] === "\r" ? "\r" : "\n" };
}

function fallbackTitle(value: string): string {
  return value.replace(/\.(?:md|markdown)$/iu, "") || value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function trimTags(tags: readonly string[]): string[] {
  return tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
}

function normalizeRequestedProperties(properties: DocumentProperties, allowBody: boolean): DocumentProperties | undefined {
  const title = properties.title.trim();
  if (!title || title.length > 240 || !DOCUMENT_TYPE_SET.has(properties.type)) return undefined;
  if (!allowBody && properties.type === "body") return undefined;
  const author = properties.author.trim();
  const created = properties.created.trim();
  if (created && !isDate(created)) return undefined;
  return { title, type: properties.type, author, tags: trimTags(properties.tags), created };
}

function yamlValue(value: unknown, key: string): { readonly value: string | undefined } | { readonly message: string } {
  if (value === undefined || value === null) return { value: undefined };
  if (typeof value !== "string") return { message: `${key} requires raw source editing because it is not plain text.` };
  return { value };
}

/**
 * Locates YAML front matter without normalizing BOMs or line endings. All
 * returned offsets use JavaScript UTF-16 string positions in the original
 * Markdown document.
 */
export function scanFrontMatter(source: string): FrontMatterScan {
  const openingStart = source.startsWith("\uFEFF") ? 1 : 0;
  const opening = sourceLineAt(source, openingStart);
  if (!/^---[ \t]*$/u.test(opening.text) || opening.lineEnding === undefined) return { kind: "none" };

  let cursor = opening.next;
  while (cursor < source.length) {
    const line = sourceLineAt(source, cursor);
    if (/^(?:---|\.\.\.)[ \t]*$/u.test(line.text)) {
      return {
        kind: "bounded",
        boundary: {
          openingStart,
          yamlStart: opening.next,
          yamlEnd: line.start,
          closingStart: line.start,
          closingEnd: line.end,
          bodyStart: line.next,
          lineEnding: opening.lineEnding,
        }
      };
    }
    if (line.next === cursor) break;
    cursor = line.next;
  }
  return { kind: "unterminated", openingStart };
}

export function findFrontMatterBoundary(source: string): FrontMatterBoundary | undefined {
  const scan = scanFrontMatter(source);
  return scan.kind === "bounded" ? scan.boundary : undefined;
}

/** Return the body projection while retaining the source offset of that body. */
export function projectMarkdownBody(source: string): { readonly body: string; readonly start: number } {
  const scan = scanFrontMatter(source);
  return scan.kind !== "bounded"
    ? { body: source, start: 0 }
    : { body: source.slice(scan.boundary.bodyStart), start: scan.boundary.bodyStart };
}

export function readDocumentProperties(source: string, fileName: string): DocumentPropertiesState {
  const scan = scanFrontMatter(source);
  const fallback = fallbackTitle(fileName);
  if (scan.kind === "unterminated") {
    return {
      kind: "invalid",
      boundary: undefined,
      message: "Metadata front matter is not closed. Open raw source to repair it."
    };
  }
  if (scan.kind === "none") {
    return {
      kind: "ready",
      boundary: undefined,
      metadataTitle: undefined,
      properties: { title: fallback, type: "other", author: "", tags: [], created: "" },
    };
  }
  const boundary = scan.boundary;

  const invalid = { kind: "invalid", boundary, message: "Metadata is invalid. Open raw source to repair it." } as const;
  let data: unknown;
  try {
    const document = parseDocument(source.slice(boundary.yamlStart, boundary.yamlEnd), { prettyErrors: false, keepSourceTokens: true });
    if (document.errors.length > 0) return invalid;
    // Throws for an alias without its anchor.
    data = document.toJS();
  } catch (_error: unknown) {
    return invalid;
  }
  if (data !== null && !isRecord(data)) {
    return { kind: "raw-only", boundary, message: "Metadata requires raw source editing because it is not a key/value document." };
  }
  const record = data ?? {};
  const titleResult = yamlValue(record.title, "Title");
  const authorResult = yamlValue(record.author, "Author");
  const createdResult = yamlValue(record.created, "Created");
  if ("message" in titleResult) return { kind: "raw-only", boundary, message: titleResult.message };
  if ("message" in authorResult) return { kind: "raw-only", boundary, message: authorResult.message };
  if ("message" in createdResult) return { kind: "raw-only", boundary, message: createdResult.message };

  const typeValue = record.type;
  if (typeValue !== undefined && (typeof typeValue !== "string" || !DOCUMENT_TYPE_SET.has(typeValue))) {
    return { kind: "raw-only", boundary, message: "Document type requires raw source editing because it is unsupported." };
  }
  const tagsValue = record.tags;
  if (tagsValue !== undefined && tagsValue !== null && (!Array.isArray(tagsValue) || tagsValue.some((tag) => typeof tag !== "string"))) {
    return { kind: "raw-only", boundary, message: "Tags require raw source editing because they are not a plain list." };
  }

  const title = titleResult.value?.trim() || fallback;
  if (titleResult.value !== undefined && !titleResult.value.trim()) {
    return { kind: "raw-only", boundary, message: "Title requires raw source editing because it is empty." };
  }
  if (title.length > 240) {
    return { kind: "raw-only", boundary, message: "Title requires raw source editing because it exceeds the supported length." };
  }
  const created = createdResult.value?.trim() ?? "";
  if (created && !isDate(created)) {
    return { kind: "raw-only", boundary, message: "Created requires raw source editing because it is not a valid date." };
  }
  return {
    kind: "ready",
    boundary,
    metadataTitle: titleResult.value?.trim(),
    properties: {
      title,
      type: (typeValue as ProjectDocumentType | undefined) ?? "other",
      author: authorResult.value?.trim() ?? "",
      tags: (tagsValue as readonly string[] | undefined) ?? [],
      created,
    },
  };
}

const PROPERTY_KEYS = ["type", "title", "author", "tags", "created"] as const;
type PropertyKey = (typeof PROPERTY_KEYS)[number];
const RAW_SOURCE_MESSAGE = "この書き方のプロパティは、ほかの項目を変えずに直せません。ソースコードで直してください。";

/** One `key: value` in the file's own line ending and indent; an old quoted or `[…]` value keeps its style. */
function propertyText(key: PropertyKey, value: string | readonly string[], old: unknown, indent: string, lineEnding: string): string {
  const document = new Document({});
  const node = document.createNode(value);
  if (isScalar(node) && isScalar(old) && (old.type === "QUOTE_DOUBLE" || old.type === "QUOTE_SINGLE")) node.type = old.type;
  if (isSeq(node) && isSeq(old)) node.flow = old.flow === true;
  document.set(key, node);
  return document.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n+$/u, "").replace(/\n/gu, `${lineEnding}${indent}`);
}

/** The values as the form holds them: tags are compared without outer spaces and empty entries. */
function formValue(properties: DocumentProperties, key: PropertyKey): string {
  return JSON.stringify(key === "tags" ? trimTags(properties.tags) : properties[key]);
}

/** The items the form does not know, as data. */
function otherItems(yaml: string): string | null {
  try {
    const document = parseDocument(yaml, { prettyErrors: false });
    const data: unknown = document.toJS();
    if (document.errors.length > 0 || (data !== null && !isRecord(data))) return null;
    return JSON.stringify(Object.entries(data ?? {}).filter(([key]) => !(PROPERTY_KEYS as readonly string[]).includes(key)));
  } catch {
    return null;
  }
}

/**
 * Rewrites only the lines of the properties that change; every other character stays. Null when that cannot be done
 * (an alias to a changed value, a `{…}` document): the caller then changes nothing.
 */
function editYaml(yaml: string, before: DocumentProperties, after: DocumentProperties, lineEnding: string): string | null {
  const contents = parseDocument(yaml, { prettyErrors: false, keepSourceTokens: true }).contents;
  if (contents !== null && !(isMap(contents) && contents.flow !== true) && !(isScalar(contents) && contents.value === null)) return null;
  const items = isMap(contents) ? contents.items : [];
  const firstKey = items[0]?.key;
  const firstStart = isScalar(firstKey) && firstKey.range ? firstKey.range[0] : 0;
  const indent = yaml.slice(yaml.lastIndexOf("\n", firstStart - 1) + 1, firstStart);
  if (/\S/u.test(indent)) return null;

  const edits: SourceEdit[] = [];
  let added = "";
  for (const key of PROPERTY_KEYS) {
    const value = after[key];
    const pair = items.find((item) => isScalar(item.key) && item.key.value === key);
    if (pair === undefined) {
      if (value.length > 0) added += `${indent}${propertyText(key, value, undefined, indent, lineEnding)}${lineEnding}`;
      continue;
    }
    if (formValue(before, key) === formValue(after, key)) continue;
    const keyRange = isNode(pair.key) ? pair.key.range : undefined;
    const valueRange = isNode(pair.value) ? pair.value.range : undefined;
    if (!keyRange || !valueRange) return null;
    const [start, keyEnd] = keyRange;
    // Something before the key on its line (a tag, an anchor) belongs to it and cannot be kept.
    if (yaml.slice(yaml.lastIndexOf("\n", start - 1) + 1, start) !== indent) return null;
    // Only YAML white space: a full-width space is part of a value.
    const end = start + yaml.slice(start, valueRange[1]).replace(/[ \t\r\n]+$/u, "").length;
    if (value.length > 0) {
      const replacement = propertyText(key, value, pair.value, indent, lineEnding);
      // A comment between the key and its value, or on a block text header, would be lost.
      if (yaml.slice(keyEnd, Math.min(valueRange[0], end)).includes("#")) return null;
      if (/^[|>][-+\d]*[ \t]+#/u.test(yaml.slice(valueRange[0], end))) return null;
      // A comment after an empty value would move to the last line of a new list.
      if (isScalar(pair.value) && pair.value.value === null && replacement.includes("\n") && /^[ \t]*#/u.test(yaml.slice(end))) return null;
      edits.push({ start, end, replacement });
    } else {
      const lineEnd = yaml.indexOf("\n", end);
      edits.push({ start: start - indent.length, end: lineEnd < 0 ? yaml.length : lineEnd + 1, replacement: "" });
    }
  }
  let next = yaml;
  for (const edit of edits.sort((a, b) => b.start - a.start)) next = `${next.slice(0, edit.start)}${edit.replacement}${next.slice(edit.end)}`;
  return `${next}${added}`;
}

function serializeMetadata(source: string, state: Extract<DocumentPropertiesState, { readonly kind: "ready" }>, properties: DocumentProperties): string | null {
  const boundary = state.boundary;
  if (boundary === undefined) {
    const lineEnding = source.includes("\r\n") ? "\r\n" : "\n";
    const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
    return `${bom}---${lineEnding}${editYaml("", properties, properties, lineEnding) ?? ""}---${lineEnding}${lineEnding}${source.slice(bom.length)}`;
  }
  const yaml = source.slice(boundary.yamlStart, boundary.yamlEnd);
  const edited = editYaml(yaml, state.properties, properties, boundary.lineEnding);
  if (edited === null) return null;
  const next = `${source.slice(0, boundary.yamlStart)}${edited}${source.slice(boundary.yamlEnd)}`;
  // Never write what does not read back as asked, or what changes an item the form does not know.
  const written = readDocumentProperties(next, properties.title);
  if (written.kind !== "ready" || PROPERTY_KEYS.some((key) => formValue(written.properties, key) !== formValue(properties, key))) return null;
  const others = otherItems(yaml);
  return others !== null && others === otherItems(edited) ? next : null;
}

function firstH1ContentRange(source: string, bodyStart: number): SourceEdit | undefined {
  let cursor = bodyStart;
  let fence: ReturnType<typeof openingMarkdownFence> = null;
  while (cursor < source.length) {
    const line = sourceLineAt(source, cursor);
    if (fence !== null) {
      if (isMarkdownFenceClosing(line.text, fence)) fence = null;
      if (line.next === cursor) break;
      cursor = line.next;
      continue;
    }
    const opening = openingMarkdownFence(line.text);
    if (opening !== null) {
      fence = opening;
      if (line.next === cursor) break;
      cursor = line.next;
      continue;
    }
    const contentStart = markdownFirstLevelHeadingContentStart(line.text);
    if (contentStart !== null) {
      return { start: line.start + contentStart, end: line.end, replacement: "" };
    }
    if (line.next === cursor) break;
    cursor = line.next;
  }
  return undefined;
}

function smallestSourceEdit(before: string, after: string): SourceEdit | undefined {
  if (before === after) return undefined;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return { start, end: beforeEnd, replacement: after.slice(start, afterEnd) };
}

/**
 * Applies only the H.7.4 supported fields, and only those that change (BED-07).
 * Every other character of the front matter and the Markdown body is kept,
 * except for the deliberately narrow, exact-match title/H1 synchronization.
 */
export function applyDocumentProperties(
  source: string,
  fileName: string,
  requested: DocumentProperties,
  options: { readonly allowBody: boolean },
): ApplyDocumentPropertiesResult {
  const state = readDocumentProperties(source, fileName);
  if (state.kind !== "ready") return { kind: "invalid", message: state.message };
  const properties = normalizeRequestedProperties(requested, options.allowBody);
  if (properties === undefined) return { kind: "invalid", message: "Complete the required properties with valid values before applying." };

  const written = serializeMetadata(source, state, properties);
  if (written === null) return { kind: "invalid", message: RAW_SOURCE_MESSAGE };
  let next = written;
  if (state.metadataTitle !== undefined && state.metadataTitle !== properties.title) {
    const previousHeading = firstH1ContentRange(source, state.boundary?.bodyStart ?? 0);
    if (previousHeading !== undefined && source.slice(previousHeading.start, previousHeading.end) === state.metadataTitle) {
      const nextBody = projectMarkdownBody(next);
      const nextHeading = firstH1ContentRange(next, nextBody.start);
      if (nextHeading !== undefined) {
        next = `${next.slice(0, nextHeading.start)}${properties.title}${next.slice(nextHeading.end)}`;
      }
    }
  }
  const edit = smallestSourceEdit(source, next);
  return edit === undefined ? { kind: "unchanged", properties } : { kind: "applied", edit, properties };
}
