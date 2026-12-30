/**
 * Project bibliography file (0.2.13, #57): `<project>/.maginalia/bibliography.json`. Corrections of the source
 * metadata the Shelf gave (per source id) and manual entries, kept in the Project only: the Shelf is never
 * written. Pure (no DOM, no Node). Unknown fields are dropped; a file from a newer build is never overwritten.
 */
export const BIBLIOGRAPHY_RELATIVE_PATH = ".maginalia/bibliography.json";
export const BIBLIOGRAPHY_FILE_VERSION = 1;
export const MAX_BIBLIOGRAPHY_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_BIBLIOGRAPHY_ENTRIES = 2000;
const MAX_FIELD = 1000;
const MAX_AUTHORS = 50;

export type BibliographyKind = "book" | "zine" | "web" | "other";
export const BIBLIOGRAPHY_KINDS: readonly BibliographyKind[] = Object.freeze(["book", "zine", "web", "other"]);

/** The fields a person can correct or enter. Absent = not given (for a correction: keep the Shelf's value). */
export interface BibliographyFields {
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly publisher?: string;
  readonly publishedDate?: string;
  readonly url?: string;
}

export interface ManualBibliographyEntry extends BibliographyFields {
  readonly id: string;
  readonly kind: BibliographyKind;
  /** Whether it is added to the reference list of this Project's exports. */
  readonly include: boolean;
}

export interface BibliographyFile {
  readonly version: typeof BIBLIOGRAPHY_FILE_VERSION;
  readonly overrides: Readonly<Record<string, BibliographyFields>>;
  readonly manual: readonly ManualBibliographyEntry[];
}

export const EMPTY_BIBLIOGRAPHY_FILE: BibliographyFile = Object.freeze({ version: 1, overrides: Object.freeze({}), manual: Object.freeze([]) });

const MANUAL_ID = /^manual:[0-9a-f]{32}$/u;
const SOURCE_ID = /^[^\s\u0000-\u001f]{1,300}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim();
  return clean.length > 0 && clean.length <= MAX_FIELD ? clean : undefined;
}

function url(value: unknown): string | undefined {
  const candidate = text(value);
  if (candidate === undefined) return undefined;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/** Cleaned fields; empty strings and invalid values are dropped. Exported for the dialogs. */
export function cleanFields(raw: unknown): BibliographyFields {
  if (!isRecord(raw)) return {};
  const out: { title?: string; authors?: readonly string[]; publisher?: string; publishedDate?: string; url?: string } = {};
  const title = text(raw.title);
  if (title !== undefined) out.title = title;
  if (Array.isArray(raw.authors)) {
    const authors = raw.authors.map(text).filter((author): author is string => author !== undefined).slice(0, MAX_AUTHORS);
    if (authors.length > 0) out.authors = Object.freeze(authors);
  }
  const publisher = text(raw.publisher);
  if (publisher !== undefined) out.publisher = publisher;
  const date = text(raw.publishedDate);
  if (date !== undefined) out.publishedDate = date;
  const link = url(raw.url);
  if (link !== undefined) out.url = link;
  return Object.freeze(out);
}

export function hasFields(fields: BibliographyFields): boolean {
  return Object.keys(fields).length > 0;
}

export function isManualId(value: unknown): value is string {
  return typeof value === "string" && MANUAL_ID.test(value);
}

function parseManual(raw: unknown): ManualBibliographyEntry | null {
  if (!isRecord(raw) || !isManualId(raw.id) || !BIBLIOGRAPHY_KINDS.includes(raw.kind as BibliographyKind)) return null;
  const fields = cleanFields(raw);
  if (fields.title === undefined && fields.url === undefined) return null;
  return Object.freeze({ id: raw.id, kind: raw.kind as BibliographyKind, include: raw.include !== false, ...fields });
}

export type ParsedBibliographyFile =
  | { readonly kind: "ok"; readonly value: BibliographyFile; readonly dropped: number }
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "corrupt" };

export function parseBibliographyFile(textValue: string): ParsedBibliographyFile {
  let raw: unknown;
  try {
    raw = JSON.parse(textValue.replace(/^﻿/u, ""));
  } catch {
    return { kind: "corrupt" };
  }
  if (!isRecord(raw) || typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) return { kind: "corrupt" };
  if (raw.version > BIBLIOGRAPHY_FILE_VERSION) return { kind: "unsupported-version", version: raw.version };
  if (!isRecord(raw.overrides) || !Array.isArray(raw.manual)) return { kind: "corrupt" };
  let dropped = 0;
  const overrides: Record<string, BibliographyFields> = {};
  for (const [id, value] of Object.entries(raw.overrides)) {
    const fields = cleanFields(value);
    if (!SOURCE_ID.test(id) || isManualId(id) || !hasFields(fields) || Object.keys(overrides).length >= MAX_BIBLIOGRAPHY_ENTRIES) { dropped += 1; continue; }
    overrides[id] = fields;
  }
  const manual: ManualBibliographyEntry[] = [];
  const seen = new Set<string>();
  for (const entry of raw.manual) {
    const parsed = parseManual(entry);
    if (parsed === null || seen.has(parsed.id) || manual.length >= MAX_BIBLIOGRAPHY_ENTRIES) { dropped += 1; continue; }
    seen.add(parsed.id);
    manual.push(parsed);
  }
  return { kind: "ok", value: Object.freeze({ version: 1, overrides: Object.freeze(overrides), manual: Object.freeze(manual) }), dropped };
}

/** The value a save may carry: re-parsed, so a renderer cannot write anything the reader would not accept. */
export function validateBibliographyFile(value: unknown): BibliographyFile | null {
  if (!isRecord(value)) return null;
  const parsed = parseBibliographyFile(JSON.stringify(value));
  return parsed.kind === "ok" && parsed.dropped === 0 ? parsed.value : null;
}

export function serializeBibliographyFile(file: BibliographyFile): string {
  return `${JSON.stringify({ version: file.version, overrides: file.overrides, manual: file.manual }, null, 2)}\n`;
}
