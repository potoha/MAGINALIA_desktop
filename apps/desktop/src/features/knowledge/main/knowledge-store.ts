/**
 * Project knowledge store (0.2.4, #47 / #48, KNW-02 / KNW-06 / KNW-07).
 *
 * `<project>/.maginalia/knowledge/<doc-id>/` holds `document.json` (Normalized Document v1), `original.<ext>` (a
 * byte-identical copy of the imported file, so the Project is self-contained) and `assets/`. The source file the
 * user picked is only read, never written.
 *
 * - An import is staged in `.staging-<uuid>/` and published with one rename, so a failure or crash never leaves a
 *   half-written document. Only this importer's own staging folder is ever removed.
 * - The id comes from the source SHA-256: importing the same bytes again reuses the existing document.
 *   A damaged existing folder is set aside as `<id>.corrupt-<stamp>` (not deleted) and replaced.
 * - Search state is derived from the stored documents in memory and rebuilt whenever they change (no database).
 */
import { createHash, randomUUID } from "node:crypto";
import { KeyedSerialQueue, fileQueueKey, renameWithRetry } from "../../../atomic-file";
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  KNOWLEDGE_RELATIVE_ROOT,
  MAX_DOCUMENT_JSON_BYTES,
  MAX_IMPORT_FILE_BYTES,
  NORMALIZED_DOCUMENT_FORMAT,
  NORMALIZED_DOCUMENT_VERSION,
  SOURCE_MEDIA_TYPES,
  detectSourceFormat,
  documentIdForSha256,
  validateNormalizedDocument,
  type AdapterOutput,
  type NormalizedDocument,
  type SourceFormat
} from "../shared/normalized-document";
import type { KnowledgeDocumentSummary, KnowledgeImportOutcome, KnowledgeSearchHit, KnowledgeListResult } from "../shared/ipc-contract";
import { adaptDocx } from "./adapters/docx-adapter";
import { adaptMarkdown } from "./adapters/markdown-adapter";
import { adaptPdf } from "./adapters/pdf-adapter";
import { adaptImage } from "./adapters/image-adapter";
import { imageInfo, NO_OCR_ENGINE, type OcrEngine } from "./ocr/ocr-engine";

export const IMPORTER_ID = "maginalia-desktop-knowledge-importer/0.2.11";

export interface AdapterContext { readonly ocr: OcrEngine }
export type Adapters = Readonly<Record<SourceFormat, (bytes: Uint8Array, context: AdapterContext) => AdapterOutput | Promise<AdapterOutput>>>;

export const DEFAULT_ADAPTERS: Adapters = Object.freeze({ markdown: adaptMarkdown, docx: adaptDocx, pdf: adaptPdf, image: adaptImage });
const ADAPTER_NAMES: Readonly<Record<SourceFormat, string>> = Object.freeze({ markdown: "markdown@1", docx: "docx@1", pdf: "pdf-text@1+page-image@1", image: "image@1" });
const ORIGINAL_EXTENSIONS: Readonly<Record<Exclude<SourceFormat, "image">, string>> = Object.freeze({ markdown: "md", docx: "docx", pdf: "pdf" });
/** Issues that a later OCR run can resolve (「資料の文字認識をやり直す」). */
export const OCR_PENDING_CODES: readonly string[] = Object.freeze(["ocr-unavailable", "ocr-failed"]);

function originalExtension(format: SourceFormat, bytes: Uint8Array): string {
  if (format !== "image") return ORIGINAL_EXTENSIONS[format];
  return imageInfo(bytes)?.mediaType === "image/jpeg" ? "jpg" : "png";
}

function sourceMediaType(format: SourceFormat, bytes: Uint8Array): string {
  return format === "image" ? imageInfo(bytes)?.mediaType ?? SOURCE_MEDIA_TYPES.image : SOURCE_MEDIA_TYPES[format];
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

function codeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/u.test(code) ? `（${code}）` : "";
}

function magicMatches(format: SourceFormat, bytes: Uint8Array): boolean {
  if (format === "pdf") return bytes.length >= 5 && new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
  if (format === "docx") return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (format === "image") return imageInfo(bytes) !== null;
  return true;
}

/** Excerpt around the first match, on one line. */
export function excerptAround(text: string, index: number, length: number, radius = 40): string {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/gu, " ")}${end < text.length ? "…" : ""}`;
}

export function normalizeForSearch(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase();
}

export function summarize(document: NormalizedDocument): KnowledgeDocumentSummary {
  return {
    id: document.id,
    title: document.title,
    format: document.source.format,
    fileName: document.source.fileName,
    status: document.status,
    pageCount: document.source.pageCount,
    segmentCount: document.segments.length,
    figureCount: document.figures.length,
    tableCount: document.tables.length,
    issues: document.issues.map((issue) => issue.message),
    importedAt: document.provenance.importedAt
  };
}

export interface KnowledgeStoreOptions {
  readonly adapters?: Adapters;
  readonly now?: () => Date;
  /** 0.2.11 (#49): the OCR engine for page images; absent means every image page waits for OCR. */
  readonly ocr?: OcrEngine;
}

export type KnowledgeOcrOutcome =
  | { readonly id: string; readonly fileName: string; readonly kind: "recognised"; readonly status: "complete" | "partial"; readonly remaining: number }
  | { readonly id: string; readonly fileName: string; readonly kind: "unchanged"; readonly message: string }
  | { readonly id: string; readonly fileName: string; readonly kind: "failed"; readonly message: string };

export interface KnowledgeStore {
  importFile(filePath: string): Promise<KnowledgeImportOutcome>;
  list(): Promise<KnowledgeListResult>;
  get(id: string): Promise<NormalizedDocument | null>;
  search(query: string, limit?: number): Promise<{ readonly hits: readonly KnowledgeSearchHit[]; readonly total: number }>;
  /** 0.2.11 (#49): run OCR again for documents whose image pages wait for it (or one of them). */
  runOcr(id?: string): Promise<readonly KnowledgeOcrOutcome[]>;
}

const KNOWLEDGE_PUBLISH = new KeyedSerialQueue();

export function createKnowledgeStore(projectRoot: string, options: KnowledgeStoreOptions = {}): KnowledgeStore {
  const root = path.join(projectRoot, ...KNOWLEDGE_RELATIVE_ROOT.split("/"));
  const adapters = options.adapters ?? DEFAULT_ADAPTERS;
  const now = options.now ?? (() => new Date());
  const context: AdapterContext = { ocr: options.ocr ?? NO_OCR_ENGINE };

  async function readDocument(id: string): Promise<{ kind: "ok"; document: NormalizedDocument } | { kind: "missing" } | { kind: "broken"; reason: string }> {
    const file = path.join(root, id, "document.json");
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size > MAX_DOCUMENT_JSON_BYTES) return { kind: "broken", reason: "size" };
      const parsed = validateNormalizedDocument(JSON.parse(await readFile(file, "utf8")));
      return parsed.ok ? { kind: "ok", document: parsed.document } : { kind: "broken", reason: parsed.reason };
    } catch (error) {
      if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT") return { kind: "missing" };
      return { kind: "broken", reason: "unreadable" };
    }
  }

  async function documentIds(): Promise<string[]> {
    try {
      return (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && /^doc-[0-9a-f]{16}$/u.test(entry.name))
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  async function writeExclusive(file: string, bytes: Uint8Array | string): Promise<void> {
    const handle = await open(file, "wx");
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  let index: { readonly docs: readonly NormalizedDocument[] } | null = null;
  async function buildDocument(format: SourceFormat, fileName: string, bytes: Uint8Array, digest: string, id: string): Promise<
    { readonly kind: "ok"; readonly document: NormalizedDocument; readonly output: AdapterOutput; readonly original: string } | { readonly kind: "failed"; readonly message: string }
  > {
    let output: AdapterOutput;
    try {
      output = await adapters[format](bytes, context);
    } catch (error) {
      const message = error instanceof Error && error.message.length > 0 && error.message.length < 200 ? error.message : "内容を読み取れませんでした。";
      return { kind: "failed", message };
    }
    const issues = [...output.issues];
    if (output.segments.length === 0 && !issues.some((issue) => issue.code === "no-text-layer")) {
      issues.push({ code: "empty-document", message: "取り込める本文がありませんでした。" });
    }
    if (output.title === "unknown") issues.push({ code: "title-unknown", message: "題名を判定できませんでした。" });
    const assets = output.assets.map((asset) => ({
      path: `assets/${asset.name}`,
      mediaType: asset.mediaType,
      sha256: sha256(asset.bytes),
      byteLength: asset.bytes.byteLength
    }));
    const original = `original.${originalExtension(format, bytes)}`;
    const blocking = issues.filter((issue) => issue.code !== "title-unknown");
    const document: NormalizedDocument = {
      format: NORMALIZED_DOCUMENT_FORMAT,
      version: NORMALIZED_DOCUMENT_VERSION,
      id,
      title: output.title,
      status: blocking.length === 0 ? "complete" : "partial",
      source: { format, fileName, mediaType: sourceMediaType(format, bytes), sha256: digest, byteLength: bytes.byteLength, original, pageCount: output.pageCount },
      provenance: { adapter: ADAPTER_NAMES[format], importer: IMPORTER_ID, importedAt: now().toISOString(), ...(output.ocr === undefined ? {} : { ocr: output.ocr }) },
      segments: output.segments,
      figures: output.figures,
      tables: output.tables,
      assets,
      issues
    };
    const checked = validateNormalizedDocument(JSON.parse(JSON.stringify(document)));
    if (!checked.ok) return { kind: "failed", message: `取り込み結果が契約に合いませんでした（${checked.reason}）。` };
    return { kind: "ok", document, output, original };
  }

  /**
   * Stage the whole document folder and publish it with renames. `replace-valid` (an OCR re-run) moves the current
   * folder aside first and removes that aside copy only after the new folder is in place, so a failure at any point
   * leaves either the old or the new document, never a half-written one, and never touches the original file.
   */
  // Review M-7: an import and an OCR re-run of the same document publish one at a time.
  function publish(id: string, document: NormalizedDocument, output: AdapterOutput, original: string, bytes: Uint8Array, mode: "new" | "set-aside-broken" | "replace-valid"): Promise<boolean> {
    return KNOWLEDGE_PUBLISH.run(fileQueueKey(path.join(root, id)), () => publishNow(id, document, output, original, bytes, mode));
  }

  async function publishNow(id: string, document: NormalizedDocument, output: AdapterOutput, original: string, bytes: Uint8Array, mode: "new" | "set-aside-broken" | "replace-valid"): Promise<boolean> {
    const staging = path.join(root, `.staging-${randomUUID()}`);
    const target = path.join(root, id);
    let aside: string | null = null;
    try {
      await mkdir(path.join(staging, "assets"), { recursive: true });
      await writeExclusive(path.join(staging, original), bytes);
      for (const asset of output.assets) await writeExclusive(path.join(staging, "assets", asset.name), asset.bytes);
      await writeExclusive(path.join(staging, "document.json"), `${JSON.stringify(document, null, 2)}\n`);
      if (mode === "set-aside-broken") await renameWithRetry(target, `${target}.corrupt-${stamp(now())}-${randomUUID().slice(0, 8)}`);
      if (mode === "replace-valid") {
        aside = path.join(root, `.previous-${id}-${randomUUID().slice(0, 8)}`);
        await renameWithRetry(target, aside);
      }
      try {
        await renameWithRetry(staging, target);
      } catch (error) {
        if (aside !== null) await renameWithRetry(aside, target).catch(() => undefined);
        aside = null;
        throw error;
      }
    } catch {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      return false;
    }
    // The replaced document folder is this importer's own copy (its original is in the new folder too).
    if (aside !== null) await rm(aside, { recursive: true, force: true }).catch(() => undefined);
    index = null;
    return true;
  }

  async function loadIndex(): Promise<readonly NormalizedDocument[]> {
    if (index !== null) return index.docs;
    const docs: NormalizedDocument[] = [];
    for (const id of await documentIds()) {
      const read = await readDocument(id);
      if (read.kind === "ok") docs.push(read.document);
    }
    index = { docs };
    return docs;
  }

  return {
    async importFile(filePath) {
      const fileName = path.basename(filePath);
      const format = detectSourceFormat(fileName);
      if (format === null) return { fileName, kind: "failed", message: "対応していない形式です（Markdown・DOCX・PDF・PNG・JPEG を取り込めます）。" };
      let bytes: Uint8Array;
      try {
        const info = await stat(filePath);
        if (!info.isFile()) return { fileName, kind: "failed", message: "ファイルではありません。" };
        if (info.size > MAX_IMPORT_FILE_BYTES) return { fileName, kind: "failed", message: `ファイルが大きすぎます（${Math.floor(MAX_IMPORT_FILE_BYTES / 1024 / 1024)}MB まで）。` };
        bytes = new Uint8Array(await readFile(filePath));
      } catch (error) {
        return { fileName, kind: "failed", message: `ファイルを読めませんでした${codeOf(error)}。` };
      }
      if (!magicMatches(format, bytes)) {
        const label = format === "image" ? "PNG・JPEG の画像" : format.toUpperCase();
        return { fileName, kind: "failed", message: `拡張子は ${label} ですが、中身が ${label} ではありません。` };
      }
      const digest = sha256(bytes);
      const id = documentIdForSha256(digest);
      const existing = await readDocument(id);
      if (existing.kind === "ok") return { fileName, kind: "already-imported", id, status: existing.document.status, issueCount: existing.document.issues.length, title: existing.document.title };

      const built = await buildDocument(format, fileName, bytes, digest, id);
      if (built.kind === "failed") return { fileName, kind: "failed", message: built.message };
      const { document, output, original } = built;
      const published = await publish(id, document, output, original, bytes, existing.kind === "broken" ? "set-aside-broken" : "new");
      if (!published) return { fileName, kind: "failed", message: "取り込んだ内容を保存できませんでした。元のファイルは変わっていません。" };
      const issues = document.issues;
      index = null;
      return { fileName, kind: "imported", id, status: document.status, issueCount: issues.length, title: document.title };
    },
    async runOcr(only) {
      const outcomes: KnowledgeOcrOutcome[] = [];
      const ids = only === undefined ? await documentIds() : (/^doc-[0-9a-f]{16}$/u.test(only) ? [only] : []);
      for (const id of ids) {
        const read = await readDocument(id);
        if (read.kind !== "ok") continue;
        const current = read.document;
        const pending = current.issues.filter((issue) => OCR_PENDING_CODES.includes(issue.code)).length;
        if (pending === 0) {
          if (only !== undefined) outcomes.push({ id, fileName: current.source.fileName, kind: "unchanged", message: "文字認識を待っているページはありません。" });
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(await readFile(path.join(root, id, current.source.original)));
        } catch {
          outcomes.push({ id, fileName: current.source.fileName, kind: "failed", message: "保存してある元のファイルを読めませんでした。" });
          continue;
        }
        if (sha256(bytes) !== current.source.sha256) {
          outcomes.push({ id, fileName: current.source.fileName, kind: "failed", message: "保存してある元のファイルが取り込んだときと違うため、やり直しませんでした。" });
          continue;
        }
        const built = await buildDocument(current.source.format, current.source.fileName, bytes, current.source.sha256, id);
        if (built.kind === "failed") {
          outcomes.push({ id, fileName: current.source.fileName, kind: "failed", message: built.message });
          continue;
        }
        const remaining = built.document.issues.filter((issue) => OCR_PENDING_CODES.includes(issue.code)).length;
        const recognisedBefore = current.segments.filter((segment) => segment.origin === "ocr").length;
        const recognisedAfter = built.document.segments.filter((segment) => segment.origin === "ocr").length;
        if (remaining >= pending && recognisedAfter <= recognisedBefore) {
          // Nothing new was recognised (engine still absent or failing): keep the stored document as it is.
          const reason = built.document.issues.find((issue) => OCR_PENDING_CODES.includes(issue.code))?.message ?? "";
          outcomes.push({ id, fileName: current.source.fileName, kind: "unchanged", message: reason });
          continue;
        }
        const published = await publish(id, built.document, built.output, built.original, bytes, "replace-valid");
        outcomes.push(published
          ? { id, fileName: current.source.fileName, kind: "recognised", status: built.document.status, remaining }
          : { id, fileName: current.source.fileName, kind: "failed", message: "文字認識の結果を保存できませんでした。前の内容はそのままです。" });
      }
      return outcomes;
    },
    async list() {
      const documents: KnowledgeDocumentSummary[] = [];
      let damaged = 0;
      for (const id of await documentIds()) {
        const read = await readDocument(id);
        if (read.kind === "ok") documents.push(summarize(read.document));
        else if (read.kind === "broken") damaged += 1;
      }
      documents.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
      return { kind: "ok", documents, damaged };
    },
    async get(id) {
      if (!/^doc-[0-9a-f]{16}$/u.test(id)) return null;
      const read = await readDocument(id);
      return read.kind === "ok" ? read.document : null;
    },
    async search(query, limit = 100) {
      const needle = normalizeForSearch(query.trim());
      if (needle.length === 0) return { hits: [], total: 0 };
      const hits: KnowledgeSearchHit[] = [];
      let total = 0;
      for (const document of await loadIndex()) {
        for (const segment of document.segments) {
          const haystack = normalizeForSearch(segment.text);
          const at = haystack.indexOf(needle);
          if (at === -1) continue;
          total += 1;
          if (hits.length < limit) {
            hits.push({
              documentId: document.id,
              title: document.title,
              fileName: document.source.fileName,
              segmentId: segment.id,
              kind: segment.kind,
              page: segment.locator.page,
              excerpt: excerptAround(segment.text.normalize("NFKC"), at, needle.length)
            });
          }
        }
      }
      return { hits, total };
    }
  };
}

/** Test seam: write a raw document.json (used to simulate damage). */
export async function writeRawDocumentForTest(projectRoot: string, id: string, text: string): Promise<void> {
  const directory = path.join(projectRoot, ...KNOWLEDGE_RELATIVE_ROOT.split("/"), id);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "document.json"), text, "utf8");
}
