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
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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

export const IMPORTER_ID = "maginalia-desktop-knowledge-importer/0.2.4";

export type Adapters = Readonly<Record<SourceFormat, (bytes: Uint8Array) => AdapterOutput | Promise<AdapterOutput>>>;

export const DEFAULT_ADAPTERS: Adapters = Object.freeze({ markdown: adaptMarkdown, docx: adaptDocx, pdf: adaptPdf });
const ADAPTER_NAMES: Readonly<Record<SourceFormat, string>> = Object.freeze({ markdown: "markdown@1", docx: "docx@1", pdf: "pdf-text@1" });
const ORIGINAL_EXTENSIONS: Readonly<Record<SourceFormat, string>> = Object.freeze({ markdown: "md", docx: "docx", pdf: "pdf" });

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
}

export interface KnowledgeStore {
  importFile(filePath: string): Promise<KnowledgeImportOutcome>;
  list(): Promise<KnowledgeListResult>;
  get(id: string): Promise<NormalizedDocument | null>;
  search(query: string, limit?: number): Promise<{ readonly hits: readonly KnowledgeSearchHit[]; readonly total: number }>;
}

export function createKnowledgeStore(projectRoot: string, options: KnowledgeStoreOptions = {}): KnowledgeStore {
  const root = path.join(projectRoot, ...KNOWLEDGE_RELATIVE_ROOT.split("/"));
  const adapters = options.adapters ?? DEFAULT_ADAPTERS;
  const now = options.now ?? (() => new Date());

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
      if (format === null) return { fileName, kind: "failed", message: "対応していない形式です（Markdown・DOCX・PDF を取り込めます）。" };
      let bytes: Uint8Array;
      try {
        const info = await stat(filePath);
        if (!info.isFile()) return { fileName, kind: "failed", message: "ファイルではありません。" };
        if (info.size > MAX_IMPORT_FILE_BYTES) return { fileName, kind: "failed", message: `ファイルが大きすぎます（${Math.floor(MAX_IMPORT_FILE_BYTES / 1024 / 1024)}MB まで）。` };
        bytes = new Uint8Array(await readFile(filePath));
      } catch (error) {
        return { fileName, kind: "failed", message: `ファイルを読めませんでした${codeOf(error)}。` };
      }
      if (!magicMatches(format, bytes)) return { fileName, kind: "failed", message: `拡張子は ${format.toUpperCase()} ですが、中身が ${format.toUpperCase()} ではありません。` };
      const digest = sha256(bytes);
      const id = documentIdForSha256(digest);
      const existing = await readDocument(id);
      if (existing.kind === "ok") return { fileName, kind: "already-imported", id, status: existing.document.status, issueCount: existing.document.issues.length, title: existing.document.title };

      let output: AdapterOutput;
      try {
        output = await adapters[format](bytes);
      } catch (error) {
        const message = error instanceof Error && error.message.length > 0 && error.message.length < 200 ? error.message : "内容を読み取れませんでした。";
        return { fileName, kind: "failed", message };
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
      const original = `original.${ORIGINAL_EXTENSIONS[format]}`;
      const blocking = issues.filter((issue) => issue.code !== "title-unknown");
      const document: NormalizedDocument = {
        format: NORMALIZED_DOCUMENT_FORMAT,
        version: NORMALIZED_DOCUMENT_VERSION,
        id,
        title: output.title,
        status: blocking.length === 0 ? "complete" : "partial",
        source: { format, fileName, mediaType: SOURCE_MEDIA_TYPES[format], sha256: digest, byteLength: bytes.byteLength, original, pageCount: output.pageCount },
        provenance: { adapter: ADAPTER_NAMES[format], importer: IMPORTER_ID, importedAt: now().toISOString() },
        segments: output.segments,
        figures: output.figures,
        tables: output.tables,
        assets,
        issues
      };
      const checked = validateNormalizedDocument(JSON.parse(JSON.stringify(document)));
      if (!checked.ok) return { fileName, kind: "failed", message: `取り込み結果が契約に合いませんでした（${checked.reason}）。` };

      const staging = path.join(root, `.staging-${randomUUID()}`);
      try {
        await mkdir(path.join(staging, "assets"), { recursive: true });
        await writeExclusive(path.join(staging, original), bytes);
        for (const asset of output.assets) await writeExclusive(path.join(staging, "assets", asset.name), asset.bytes);
        await writeExclusive(path.join(staging, "document.json"), `${JSON.stringify(document, null, 2)}\n`);
        const target = path.join(root, id);
        if (existing.kind === "broken") await rename(target, `${target}.corrupt-${stamp(now())}-${randomUUID().slice(0, 8)}`);
        await rename(staging, target);
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined);
        return { fileName, kind: "failed", message: `取り込んだ内容を保存できませんでした${codeOf(error)}。元のファイルは変わっていません。` };
      }
      index = null;
      return { fileName, kind: "imported", id, status: document.status, issueCount: issues.length, title: document.title };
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
