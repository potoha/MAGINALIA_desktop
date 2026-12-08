/**
 * Pure validation for 「選んだ文を Shelf に追加」 (0.2.10, #71 A). Used by the dialog (to explain what is missing)
 * and by main (which never trusts the renderer). No DOM, no Node.
 *
 * The existing Shelf writer for a quotation that does not come through the Reviewer is the Collector's web-quote
 * writer, whose source is a Web page (an http/https URL is required). A book source (ISBN, page) would need a
 * change to that shared writer; it is left for a design decision (D-SHC-02) instead of inventing fields.
 */
import {
  SHELF_CAPTURE_MAX_AUTHORS,
  SHELF_CAPTURE_MAX_FIELD_CHARS,
  SHELF_CAPTURE_MAX_QUOTE_CHARS,
  type ShelfCaptureRequest
} from "./ipc-contract";

export interface ShelfCaptureForm {
  readonly url: string;
  readonly title: string;
  /** Separated by 、 , ， or a new line. */
  readonly authors: string;
  readonly comment: string;
}

export type CaptureValidation =
  | { readonly kind: "valid"; readonly request: ShelfCaptureRequest }
  | { readonly kind: "invalid"; readonly field: "quote" | "url" | "title" | "authors" | "comment"; readonly message: string };

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;

export function splitAuthors(value: string): readonly string[] {
  return value.split(/[、,，\n]/u).map((author) => author.trim()).filter((author) => author.length > 0);
}

/** Strip a trailing CR of each line so the stored quotation does not depend on the editor's line ending. */
export function normaliseQuote(selection: string): string {
  return selection.replace(/\r\n?/gu, "\n");
}

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function validateCapture(selection: string, form: ShelfCaptureForm): CaptureValidation {
  const quote = normaliseQuote(selection);
  if (quote.trim().length === 0) return { kind: "invalid", field: "quote", message: "文を選んでから実行してください（空白だけの選択は追加できません）。" };
  if (Array.from(quote).length > SHELF_CAPTURE_MAX_QUOTE_CHARS) return { kind: "invalid", field: "quote", message: `選んだ文が長すぎます（${SHELF_CAPTURE_MAX_QUOTE_CHARS}字まで）。` };
  if (quote.includes("\u0000")) return { kind: "invalid", field: "quote", message: "選んだ文に使えない文字が含まれています。" };
  const url = form.url.trim();
  if (!isHttpUrl(url)) return { kind: "invalid", field: "url", message: "出典の URL（http:// か https:// で始まるもの）を入れてください。" };
  const title = form.title.trim();
  const authors = splitAuthors(form.authors);
  const comment = form.comment.trim();
  for (const [field, value] of [["url", url], ["title", title], ["comment", comment], ...authors.map((author) => ["authors", author] as const)] as const) {
    if (Array.from(value).length > SHELF_CAPTURE_MAX_FIELD_CHARS) return { kind: "invalid", field, message: "入力が長すぎます。" };
    if (CONTROL.test(value) && field !== "comment") return { kind: "invalid", field, message: "使えない文字が含まれています。" };
  }
  if (authors.length > SHELF_CAPTURE_MAX_AUTHORS) return { kind: "invalid", field: "authors", message: `著者は ${SHELF_CAPTURE_MAX_AUTHORS} 人までです。` };
  return {
    kind: "valid",
    request: Object.freeze({
      quote,
      url,
      ...(title.length === 0 ? {} : { title }),
      ...(authors.length === 0 ? {} : { authors: Object.freeze([...authors]) }),
      ...(comment.length === 0 ? {} : { comment })
    })
  };
}

/** Main-side re-validation of an untrusted IPC payload. */
export function parseCaptureRequest(value: unknown): ShelfCaptureRequest | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const allowed = new Set(["quote", "url", "title", "authors", "comment"]);
  if (Object.keys(record).some((key) => !allowed.has(key))) return null;
  if (typeof record.quote !== "string" || typeof record.url !== "string") return null;
  if (record.title !== undefined && typeof record.title !== "string") return null;
  if (record.comment !== undefined && typeof record.comment !== "string") return null;
  if (record.authors !== undefined && (!Array.isArray(record.authors) || record.authors.some((author) => typeof author !== "string"))) return null;
  const result = validateCapture(record.quote, {
    url: record.url,
    title: (record.title as string | undefined) ?? "",
    authors: ((record.authors as string[] | undefined) ?? []).join("\n"),
    comment: (record.comment as string | undefined) ?? ""
  });
  return result.kind === "valid" ? result.request : null;
}

/** Shelf `get.date` (YYYYMMDDHHMM) in local time, the same form the Collector writes. */
export function captureGetDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`;
}
