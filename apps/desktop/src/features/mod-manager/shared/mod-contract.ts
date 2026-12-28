/**
 * The MOD contract additions of 0.2.17 (MOD loader and manager). Pure data and pure validation: shared by the
 * Mod host (main), the bootstrap (utility process) and the renderer. No DOM, no Node.
 *
 * Permissions (declared in maginalia.mod.json `permissions`):
 * - "editor.read"       read the active document's text and selection
 * - "editor.write"      replace the selection in the active document (one undo step)
 * - "export.transform"  register formatting hooks that run when exporting
 *
 * Formatting hooks (`api.registerTransform({ id, stage }, handler)`):
 * - "export.quote"     every resolved quotation of one export, after 表記の自動補完 picked its citation text.
 *                      The hook may change the quotation text (as shown, before blockquote/「」 formatting)
 *                      and/or the citation text. Used later by 詩歌 (line breaks ↔ 「/」) and 孫引き.
 * - "export.document"  the whole exported Markdown just before it is written (Markdown, PDF and DOCX).
 */

export const MOD_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/u;
export const MAX_MOD_ID_LENGTH = 128;

export function isValidModId(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_MOD_ID_LENGTH && MOD_ID_PATTERN.test(value);
}

export const MOD_PERMISSIONS = Object.freeze(["editor.read", "editor.write", "export.transform"] as const);
export type ModPermission = (typeof MOD_PERMISSIONS)[number];

export function isModPermission(value: unknown): value is ModPermission {
  return typeof value === "string" && (MOD_PERMISSIONS as readonly string[]).includes(value);
}

/** Japanese labels for the install confirmation and the MOD list. */
export const MOD_PERMISSION_LABELS: Readonly<Record<ModPermission, string>> = Object.freeze({
  "editor.read": "開いている文書の本文と選択範囲を読む",
  "editor.write": "開いている文書の選択範囲を書き換える",
  "export.transform": "書き出すときに引用や本文の形を整える"
});

export type ModCapabilityKind =
  | "open-document-view"
  | "close-view"
  | "get-active-document"
  // 0.2.17
  | "get-selection"
  | "get-document-text"
  | "replace-selection"
  | "ui-pick"
  | "ui-input"
  | "ui-notify"
  | "storage-get"
  | "storage-set";

export const MOD_CAPABILITY_KINDS: readonly ModCapabilityKind[] = Object.freeze([
  "open-document-view", "close-view", "get-active-document",
  "get-selection", "get-document-text", "replace-selection",
  "ui-pick", "ui-input", "ui-notify", "storage-get", "storage-set"
]);

export function isModCapabilityKind(value: unknown): value is ModCapabilityKind {
  return typeof value === "string" && (MOD_CAPABILITY_KINDS as readonly string[]).includes(value);
}

/** Which capability needs which permission. Capabilities not listed need none. */
export const CAPABILITY_PERMISSION: Readonly<Partial<Record<string, ModPermission>>> = Object.freeze({
  "get-selection": "editor.read",
  "get-document-text": "editor.read",
  "replace-selection": "editor.write"
});

export const MOD_TRANSFORM_STAGES = Object.freeze(["export.quote", "export.document"] as const);
export type ModTransformStage = (typeof MOD_TRANSFORM_STAGES)[number];

export function isModTransformStage(value: unknown): value is ModTransformStage {
  return typeof value === "string" && (MOD_TRANSFORM_STAGES as readonly string[]).includes(value);
}

export type ModExportFormat = "markdown" | "pdf" | "docx";

export interface ExportQuoteCitation {
  readonly authors: readonly string[];
  readonly title: string;
  readonly publisher: string;
  readonly publishedDate: string;
  readonly pageLabel: string;
}

/** One quotation as the export.quote hook sees it. `index` is its order in the document (0-based). */
export interface ExportQuoteHookItem {
  readonly index: number;
  readonly display: "block" | "inline";
  /** The quotation text as shown (whole text or excerpt joined with （中略）), before Markdown escaping. */
  readonly text: string;
  /** The citation text chosen by 表記の自動補完, e.g. 「（著者『書名』、p.12）」. May be empty. */
  readonly provenance: string;
  readonly citation: ExportQuoteCitation;
}

export interface ExportQuoteHookInput {
  readonly format: ModExportFormat;
  readonly quotes: readonly ExportQuoteHookItem[];
}

export interface ExportDocumentHookInput {
  readonly format: ModExportFormat;
  readonly text: string;
}

export type ModTransformInput<S extends ModTransformStage> = S extends "export.quote" ? ExportQuoteHookInput : ExportDocumentHookInput;

const MAX_QUOTE_TEXT = 100_000;
const MAX_DOCUMENT_TEXT = 8 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export type TransformValidation =
  | { readonly kind: "valid"; readonly value: unknown }
  | { readonly kind: "invalid"; readonly message: string };

/**
 * Check what a hook returned and merge it into the stage's input shape, so the next hook gets the same
 * shape. export.quote: `{ quotes: [{ index, text?, provenance? }] }` (only changed quotations need to be
 * listed). export.document: `{ text }`.
 */
export function validateTransformOutput(stage: ModTransformStage, input: unknown, output: unknown): TransformValidation {
  if (!isRecord(input) || !isRecord(output)) return { kind: "invalid", message: "The hook must return an object." };
  if (stage === "export.document") {
    if (Object.keys(output).some((key) => key !== "text") || typeof output.text !== "string") {
      return { kind: "invalid", message: "export.document must return { text }." };
    }
    if (output.text.length > MAX_DOCUMENT_TEXT) return { kind: "invalid", message: "The returned text is too long." };
    return { kind: "valid", value: Object.freeze({ ...input, text: output.text }) };
  }
  const quotes = input.quotes;
  if (!Array.isArray(quotes)) return { kind: "invalid", message: "The hook input is invalid." };
  if (Object.keys(output).some((key) => key !== "quotes") || !Array.isArray(output.quotes) || output.quotes.length > quotes.length) {
    return { kind: "invalid", message: "export.quote must return { quotes: [{ index, text?, provenance? }] }." };
  }
  const next: Array<{ -readonly [K in keyof ExportQuoteHookItem]: ExportQuoteHookItem[K] }> = quotes.map((quote) => ({ ...(quote as ExportQuoteHookItem) }));
  const seen = new Set<number>();
  for (const change of output.quotes as unknown[]) {
    if (!isRecord(change)
      || Object.keys(change).some((key) => key !== "index" && key !== "text" && key !== "provenance")
      || typeof change.index !== "number" || !Number.isInteger(change.index)
      || change.index < 0 || change.index >= next.length || seen.has(change.index)
      || (change.text !== undefined && (typeof change.text !== "string" || change.text.length > MAX_QUOTE_TEXT))
      || (change.provenance !== undefined && (typeof change.provenance !== "string" || change.provenance.length > MAX_QUOTE_TEXT))) {
      return { kind: "invalid", message: "export.quote returned an invalid quotation change." };
    }
    seen.add(change.index);
    const target = next[change.index]!;
    if (change.text !== undefined) target.text = change.text;
    if (change.provenance !== undefined) target.provenance = change.provenance;
  }
  return { kind: "valid", value: Object.freeze({ ...input, quotes: Object.freeze(next.map((quote) => Object.freeze(quote))) }) };
}
