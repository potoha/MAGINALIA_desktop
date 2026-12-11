/**
 * Notion link IPC contract (0.2.x, Notion / コトバコ). A generic layer: the writer registers a Notion
 * internal-integration secret once, picks one of the databases (data sources) shared with it, matches its columns
 * to the quotation fields, and imports new rows into the Private Shelf. The secret never crosses back to the
 * renderer; the renderer only learns whether one is stored. Kotobako (コトバコ) is one preset of the column guess.
 */
export const NOTION_STATUS_CHANNEL = "maginalia:notion:status";
export const NOTION_SET_TOKEN_CHANNEL = "maginalia:notion:set-token";
export const NOTION_CLEAR_TOKEN_CHANNEL = "maginalia:notion:clear-token";
export const NOTION_LIST_SOURCES_CHANNEL = "maginalia:notion:list-sources";
export const NOTION_PREVIEW_CHANNEL = "maginalia:notion:preview";
export const NOTION_IMPORT_CHANNEL = "maginalia:notion:import";

/** Quotation fields a column can feed. `quote` is required; the rest are optional. */
export const NOTION_TARGET_FIELDS = ["quote", "title", "authors", "url", "memo", "location"] as const;
export type NotionTargetField = (typeof NOTION_TARGET_FIELDS)[number];

/** A column choice: a property name, the page body, or nothing. */
export type NotionColumnChoice =
  | { readonly kind: "property"; readonly name: string }
  | { readonly kind: "page-body" }
  | { readonly kind: "none" };

export type NotionColumnMapping = Readonly<Record<NotionTargetField, NotionColumnChoice>>;

export interface NotionSourceSummary {
  readonly id: string;
  readonly title: string;
  /** True when the title or columns look like the Kotobako database. */
  readonly looksLikeKotobako: boolean;
}

export interface NotionPropertySummary {
  readonly name: string;
  readonly type: string;
}

export interface NotionPreviewRow {
  readonly quote: string;
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly memo?: string;
  readonly location?: string;
  readonly alreadyImported: boolean;
}

export interface NotionPreview {
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly properties: readonly NotionPropertySummary[];
  readonly mapping: NotionColumnMapping;
  /** The first few rows under the given mapping, so the writer can see what will be imported. */
  readonly rows: readonly NotionPreviewRow[];
}

export interface NotionImportReport {
  readonly added: number;
  readonly alreadyImported: number;
  /** Rows that changed in Notion after an earlier import; they are not written twice. */
  readonly changedSinceImport: number;
  readonly skippedEmpty: number;
  readonly failed: number;
  /** True when the Notion result cap was hit; running again continues from where it stopped. */
  readonly incomplete: boolean;
}

export type NotionErrorCode =
  | "no-token"
  | "token-invalid"
  | "secure-storage-unavailable"
  | "notion-unreachable"
  | "notion-rate-limited"
  | "notion-not-shared"
  | "notion-error"
  | "invalid-request"
  | "shelf-unconfigured"
  | "shelf-unavailable"
  | "shelf-busy"
  | "untrusted-sender";

export interface NotionError {
  readonly kind: "error";
  readonly code: NotionErrorCode;
  readonly message: string;
}

export type NotionStatusResult = { readonly kind: "status"; readonly hasToken: boolean; readonly secureStorage: boolean };
export type NotionSetTokenResult = { readonly kind: "saved"; readonly workspaceName?: string } | NotionError;
export type NotionClearTokenResult = { readonly kind: "cleared" } | NotionError;
export type NotionListSourcesResult = { readonly kind: "sources"; readonly sources: readonly NotionSourceSummary[] } | NotionError;
export type NotionPreviewResult = { readonly kind: "preview"; readonly preview: NotionPreview } | NotionError;
export type NotionImportResult = { readonly kind: "imported"; readonly report: NotionImportReport } | NotionError;

export const NOTION_MAX_TOKEN_CHARS = 512;
export const NOTION_MAX_NAME_CHARS = 200;
