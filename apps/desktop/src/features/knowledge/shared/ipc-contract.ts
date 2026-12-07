/**
 * IPC channels of the knowledge importer (0.2.4, #48). Requests carry a projectId (and a query or a document id);
 * main resolves the Project root and opens the file dialog itself. Results never contain a machine path.
 */
import type { NormalizedDocument, SourceFormat, Unknown } from "./normalized-document";

export const KNOWLEDGE_IMPORT_CHANNEL = "maginalia:knowledge:import";
export const KNOWLEDGE_LIST_CHANNEL = "maginalia:knowledge:list";
export const KNOWLEDGE_SEARCH_CHANNEL = "maginalia:knowledge:search";
export const KNOWLEDGE_GET_CHANNEL = "maginalia:knowledge:get";
/** 0.2.11 (#49): run OCR again for documents whose image pages wait for it. */
export const KNOWLEDGE_OCR_CHANNEL = "maginalia:knowledge:ocr";

export interface KnowledgeDocumentSummary {
  readonly id: string;
  readonly title: string | Unknown;
  readonly format: SourceFormat;
  readonly fileName: string;
  readonly status: "complete" | "partial";
  readonly pageCount: number | Unknown;
  readonly segmentCount: number;
  readonly figureCount: number;
  readonly tableCount: number;
  readonly issues: readonly string[];
  readonly importedAt: string;
}

export type KnowledgeImportOutcome =
  | { readonly fileName: string; readonly kind: "imported" | "already-imported"; readonly id: string; readonly status: "complete" | "partial"; readonly issueCount: number; readonly title: string | Unknown }
  | { readonly fileName: string; readonly kind: "failed"; readonly message: string };

export type KnowledgeImportResult =
  | { readonly kind: "done"; readonly outcomes: readonly KnowledgeImportOutcome[] }
  | { readonly kind: "cancelled" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export type KnowledgeListResult =
  | { readonly kind: "ok"; readonly documents: readonly KnowledgeDocumentSummary[]; readonly damaged: number }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export interface KnowledgeSearchHit {
  readonly documentId: string;
  readonly title: string | Unknown;
  readonly fileName: string;
  readonly segmentId: string;
  readonly kind: string;
  readonly page: number | Unknown;
  readonly excerpt: string;
}

export type KnowledgeSearchResult =
  | { readonly kind: "ok"; readonly hits: readonly KnowledgeSearchHit[]; readonly total: number }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export type KnowledgeGetResult =
  | { readonly kind: "ok"; readonly document: NormalizedDocument }
  | { readonly kind: "missing" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export type KnowledgeOcrRunOutcome =
  | { readonly id: string; readonly fileName: string; readonly kind: "recognised"; readonly status: "complete" | "partial"; readonly remaining: number }
  | { readonly id: string; readonly fileName: string; readonly kind: "unchanged" | "failed"; readonly message: string };

export type KnowledgeOcrResult =
  | { readonly kind: "done"; readonly outcomes: readonly KnowledgeOcrRunOutcome[] }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };
