/** Pure validation of a quotation correction, used by the dialog and again by main. No DOM, no Node. */
import type { QuoteCorrectionRequest, QuoteCorrectionText } from "./ipc-contract";

export const QUOTE_CORRECTION_MAX_QUOTE_CHARS = 20_000;
export const QUOTE_CORRECTION_MAX_MEMO_CHARS = 20_000;

export interface QuoteCorrectionForm {
  readonly quote: string;
  readonly page: string;
  readonly memo: string;
}

export type QuoteCorrectionValidation =
  | { readonly kind: "valid"; readonly text: QuoteCorrectionText }
  | { readonly kind: "invalid"; readonly field: keyof QuoteCorrectionForm; readonly message: string };

export function validateCorrection(form: QuoteCorrectionForm): QuoteCorrectionValidation {
  const quote = form.quote.replace(/\r\n?/gu, "\n");
  if (quote.trim().length === 0) return { kind: "invalid", field: "quote", message: "引用文を空にはできません。" };
  if (Array.from(quote).length > QUOTE_CORRECTION_MAX_QUOTE_CHARS) return { kind: "invalid", field: "quote", message: `引用文が長すぎます（${QUOTE_CORRECTION_MAX_QUOTE_CHARS}字まで）。` };
  const memo = form.memo.replace(/\r\n?/gu, "\n");
  if (Array.from(memo).length > QUOTE_CORRECTION_MAX_MEMO_CHARS) return { kind: "invalid", field: "memo", message: "メモが長すぎます。" };
  if (quote.includes("\u0000") || memo.includes("\u0000")) return { kind: "invalid", field: quote.includes("\u0000") ? "quote" : "memo", message: "使えない文字が含まれています。" };
  const digits = form.page.trim().normalize("NFKC");
  if (digits.length === 0) return { kind: "valid", text: { quote, memo } };
  const page = Number(digits);
  if (!/^[1-9][0-9]*$/u.test(digits) || !Number.isSafeInteger(page)) return { kind: "invalid", field: "page", message: "ページは 1 以上の数字で入れてください。ページが無ければ空にします。" };
  return { kind: "valid", text: { quote, page, memo } };
}

function hasOnly(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A quote-ref ID: a Shelf annotation ID or a Reviewer annotation ID. */
export function isQuoteId(value: unknown): value is string {
  return typeof value === "string"
    && /^(?:ann:[0-7][0-9A-HJKMNP-TV-Z]{25}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/iu.test(value);
}

/** Main-side re-validation of an untrusted IPC payload. */
export function parseCorrectionRequest(value: unknown): QuoteCorrectionRequest | null {
  if (!isRecord(value) || !hasOnly(value, ["annotationId", "revision", "text"])) return null;
  const { annotationId, revision, text } = value;
  if (!isQuoteId(annotationId) || typeof revision !== "string" || !/^[0-9a-f]{64}$/u.test(revision)) return null;
  if (!isRecord(text) || !hasOnly(text, ["quote", "page", "memo"])) return null;
  if (typeof text.quote !== "string" || typeof text.memo !== "string") return null;
  if (text.page !== undefined && typeof text.page !== "number") return null;
  const result = validateCorrection({ quote: text.quote, memo: text.memo, page: text.page === undefined ? "" : String(text.page) });
  return result.kind === "valid" ? { annotationId, revision, text: result.text } : null;
}
