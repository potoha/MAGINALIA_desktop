/**
 * Pure Notion helpers (no DOM, no Node): read a property value as plain text, guess which column feeds which
 * quotation field, and turn one Notion page into one Shelf import item. Kotobako (コトバコ) column names are not
 * published, so the guess is name-based and the writer can always correct it in the dialog.
 */
import {
  NOTION_TARGET_FIELDS,
  type NotionColumnChoice,
  type NotionColumnMapping,
  type NotionPropertySummary,
  type NotionTargetField
} from "./ipc-contract";

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function richText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map((part) => (isRecord(part) && typeof part.plain_text === "string" ? part.plain_text : "")).join("");
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (isRecord(item) && typeof item.name === "string" && item.name.trim() !== "" ? [item.name.trim()] : []));
}

/** One property value as a list of text pieces (several for multi-select and people). */
export function propertyTexts(property: unknown): string[] {
  if (!isRecord(property) || typeof property.type !== "string") return [];
  const value = property[property.type];
  switch (property.type) {
    case "title":
    case "rich_text":
      return [richText(value)];
    case "url":
    case "email":
    case "phone_number":
    case "created_time":
    case "last_edited_time":
      return typeof value === "string" ? [value] : [];
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? [String(value)] : [];
    case "select":
    case "status":
      return isRecord(value) && typeof value.name === "string" ? [value.name] : [];
    case "multi_select":
    case "people":
      return names(value);
    case "date":
      return isRecord(value) && typeof value.start === "string" ? [value.start] : [];
    case "checkbox":
      return [];
    case "formula":
      if (!isRecord(value)) return [];
      if (typeof value.string === "string") return [value.string];
      if (typeof value.number === "number") return [String(value.number)];
      return [];
    case "rollup":
      if (isRecord(value) && Array.isArray(value.array)) return value.array.flatMap((item) => propertyTexts(item));
      return [];
    default:
      return [];
  }
}

export function propertyText(property: unknown): string {
  return propertyTexts(property).map((text) => text.trim()).filter((text) => text !== "").join("、");
}

/** Plain text of block children (paragraphs, quotes, list items …), one block per line. */
export function blocksText(blocks: readonly unknown[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    if (!isRecord(block) || typeof block.type !== "string") continue;
    const body = block[block.type];
    if (!isRecord(body)) continue;
    const text = richText(body.rich_text);
    if (text.trim() !== "") lines.push(text);
  }
  return lines.join("\n");
}

export function summariseProperties(properties: unknown): NotionPropertySummary[] {
  if (!isRecord(properties)) return [];
  return Object.entries(properties).flatMap(([name, value]) => (
    isRecord(value) && typeof value.type === "string" ? [{ name, type: value.type }] : []
  ));
}

/** Text-ish property types that can feed a field. */
const READABLE_TYPES = new Set(["title", "rich_text", "url", "select", "multi_select", "people", "number", "formula", "rollup", "status", "date", "email"]);

const PATTERNS: Readonly<Record<NotionTargetField, readonly RegExp[]>> = Object.freeze({
  // Most specific first. 「引用元」 is a source, not the quotation.
  quote: [/^(言葉|ことば|コトバ|引用|引用文|本文|テキスト|ハイライト|抜き書き|quote|quotation|text|highlight|content|内容)$/iu, /(言葉|ことば|引用文|本文|ハイライト|quote|highlight)/iu],
  title: [/^(書名|タイトル|本|書籍|作品|出典|引用元|book|title|source)$/iu, /(書名|タイトル|書籍|作品名|出典|引用元|book|source)/iu],
  authors: [/^(著者|著者名|作者|筆者|人物|author|authors|writer)$/iu, /(著者|作者|筆者|author)/iu],
  url: [/^(url|link|リンク|URL)$/iu, /(url|link|リンク)/iu],
  memo: [/^(メモ|コメント|感想|ノート|note|notes|memo|comment)$/iu, /(メモ|コメント|感想|note|memo|comment)/iu],
  location: [/^(位置|ページ|頁|ロケーション|page|location|loc)$/iu, /(位置|ページ|頁|location|page)/iu]
});

const NONE: NotionColumnChoice = Object.freeze({ kind: "none" });

/**
 * Guess the column for each field. Each property is used at most once. When no column looks like the quotation,
 * the database's title column is used (Kotobako-style databases keep the words in the page name).
 */
export function guessMapping(properties: readonly NotionPropertySummary[]): NotionColumnMapping {
  const used = new Set<string>();
  const result: Record<NotionTargetField, NotionColumnChoice> = { quote: NONE, title: NONE, authors: NONE, url: NONE, memo: NONE, location: NONE };
  const readable = properties.filter((property) => READABLE_TYPES.has(property.type));
  for (const level of [0, 1]) {
    for (const field of NOTION_TARGET_FIELDS) {
      if (result[field].kind !== "none") continue;
      const pattern = PATTERNS[field][level]!;
      const hit = readable.find((property) => !used.has(property.name) && pattern.test(property.name)
        && (field !== "url" || property.type === "url" || property.type === "rich_text" || property.type === "formula"));
      if (hit !== undefined) {
        result[field] = { kind: "property", name: hit.name };
        used.add(hit.name);
      }
    }
  }
  if (result.url.kind === "none") {
    const urlColumn = readable.find((property) => property.type === "url" && !used.has(property.name));
    if (urlColumn !== undefined) { result.url = { kind: "property", name: urlColumn.name }; used.add(urlColumn.name); }
  }
  if (result.quote.kind === "none") {
    const titleColumn = properties.find((property) => property.type === "title" && !used.has(property.name));
    result.quote = titleColumn === undefined ? { kind: "page-body" } : { kind: "property", name: titleColumn.name };
  }
  return Object.freeze(result);
}

export function looksLikeKotobako(title: string, properties: readonly NotionPropertySummary[]): boolean {
  if (/コトバコ|ことばこ|kotobako/iu.test(title)) return true;
  const mapping = guessMapping(properties);
  return mapping.quote.kind === "property" && mapping.title.kind === "property" && mapping.authors.kind === "property";
}

/** Validate a mapping that came over IPC against the database's actual columns. */
export function parseMapping(value: unknown, properties: readonly NotionPropertySummary[]): NotionColumnMapping | null {
  if (!isRecord(value)) return null;
  const known = new Set(properties.map((property) => property.name));
  const result: Partial<Record<NotionTargetField, NotionColumnChoice>> = {};
  for (const key of Object.keys(value)) if (!(NOTION_TARGET_FIELDS as readonly string[]).includes(key)) return null;
  for (const field of NOTION_TARGET_FIELDS) {
    const choice = value[field];
    if (choice === undefined) { result[field] = NONE; continue; }
    if (!isRecord(choice)) return null;
    if (choice.kind === "none") result[field] = NONE;
    else if (choice.kind === "page-body" && field === "quote") result[field] = { kind: "page-body" };
    else if (choice.kind === "property" && typeof choice.name === "string" && known.has(choice.name)) result[field] = { kind: "property", name: choice.name };
    else return null;
  }
  if (result.quote!.kind === "none") return null;
  return Object.freeze(result as Record<NotionTargetField, NotionColumnChoice>);
}

export interface NotionImportItem {
  readonly pageId: string;
  readonly quote: string;
  readonly url: string;
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly memo?: string;
  readonly location?: string;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== "";
  } catch {
    return false;
  }
}

function clean(value: string, max: number): string | undefined {
  const text = value.replace(/\r\n?/gu, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, "").trim();
  if (text === "") return undefined;
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("") : text;
}

export function splitAuthorText(value: string): string[] {
  return value.split(/[、,，\n／/]/u).map((author) => author.trim()).filter((author) => author !== "");
}

/**
 * One page → one import item, or null when there is no quotation text. The source URL is the row's URL column
 * when it is http(s) (Kotobako keeps the Kindle / Amazon link there), otherwise the Notion page itself, so every
 * quotation keeps a source that can be opened.
 */
export function pageToItem(page: unknown, mapping: NotionColumnMapping, bodyText?: string): NotionImportItem | null {
  if (!isRecord(page) || typeof page.id !== "string") return null;
  const properties = isRecord(page.properties) ? page.properties : {};
  const read = (field: NotionTargetField): string => {
    const choice = mapping[field];
    if (choice.kind === "property") return propertyText(properties[choice.name]);
    if (choice.kind === "page-body") return bodyText ?? "";
    return "";
  };
  const quote = clean(read("quote"), 20_000);
  if (quote === undefined) return null;
  const rowUrl = read("url").trim();
  const pageUrl = typeof page.url === "string" && isHttpUrl(page.url) ? page.url : `https://www.notion.so/${page.id.replace(/-/gu, "")}`;
  const title = clean(read("title"), 2_000);
  let authors: string[] | undefined;
  if (mapping.authors.kind === "property") {
    const texts = propertyTexts(properties[mapping.authors.name]).flatMap(splitAuthorText).slice(0, 32);
    authors = texts.length === 0 ? undefined : texts.map((author) => Array.from(author).slice(0, 2_000).join(""));
  }
  const memo = clean(read("memo"), 2_000);
  const location = clean(read("location"), 200);
  return Object.freeze({
    pageId: page.id,
    quote,
    url: isHttpUrl(rowUrl) ? rowUrl : pageUrl,
    ...(title === undefined ? {} : { title }),
    ...(authors === undefined ? {} : { authors: Object.freeze(authors) }),
    ...(memo === undefined ? {} : { memo }),
    ...(location === undefined ? {} : { location })
  });
}

/** The Shelf memo: the writer's memo plus the location, which the web-quote record has no field for. */
export function itemComment(item: NotionImportItem): string | undefined {
  const parts = [item.memo, item.location === undefined ? undefined : `位置: ${item.location}`].filter((part): part is string => part !== undefined);
  if (parts.length === 0) return undefined;
  const text = parts.join("\n");
  return Array.from(text).slice(0, 2_000).join("");
}
