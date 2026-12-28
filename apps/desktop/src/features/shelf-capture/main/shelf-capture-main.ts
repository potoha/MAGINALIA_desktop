/**
 * Main side of 「選んだ文を Shelf に追加」 (0.2.10, #71 A). Fail-closed: the sender must be the live main window,
 * the payload is re-validated, and the write goes through the injected Collector quote writer under the
 * Shelf's native mutex (the same function the Collector host uses). A failed write is never reported as added.
 */
import { createHash } from "node:crypto";
import { SHELF_CAPTURE_ADD_CHANNEL, type ShelfCaptureErrorCode, type ShelfCaptureRequest, type ShelfCaptureResult } from "../shared/ipc-contract";
import { captureGetDate, parseCaptureRequest } from "../shared/capture";

export interface ShelfCaptureTarget {
  readonly shelfRoot: string;
  readonly expectedShelfId: string;
  readonly coordinationRoot: string;
}

export interface ShelfCaptureWriteRequest extends ShelfCaptureTarget {
  readonly requestId: string;
  readonly quote: string;
  readonly url?: string;
  /** Only the Collector's quotations must have a URL (D-SHC-02). */
  readonly allowMissingUrl: true;
  readonly getDate: string;
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly comment?: string;
  readonly processLabel: string;
  /** The memo is the writer's private note, as Reviewer approval stores it (not the legacy `comment`). */
  readonly commentField: "privateMemo";
}

export interface ShelfCaptureReceipt {
  readonly state: "committed" | "already-committed";
  readonly requestId: string;
  readonly shelfId: string;
  readonly annotationId: string;
  readonly bookReused: boolean;
}

export class ShelfCaptureTargetError extends Error {
  public constructor(public readonly code: "shelf-unconfigured" | "shelf-unavailable", message: string) {
    super(message);
  }
}

export interface ShelfCaptureMainOptions {
  /** Resolves the configured Private Shelf and its write coordination; throws ShelfCaptureTargetError. */
  readonly resolveTarget: () => Promise<ShelfCaptureTarget>;
  readonly writeQuote: (request: ShelfCaptureWriteRequest) => Promise<ShelfCaptureReceipt>;
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly now?: () => Date;
  /** Called after a committed write so the Shelf list can be refreshed. */
  readonly onAdded?: () => void;
}

export interface ShelfCaptureIpcMainLike {
  handle(channel: string, listener: (event: { readonly sender: object }, request: unknown) => Promise<unknown>): void;
  removeHandler(channel: string): void;
}

export const SHELF_CAPTURE_PROCESS_LABEL = "desktop-main-shelf-capture";

const MESSAGES: Readonly<Record<ShelfCaptureErrorCode, string>> = Object.freeze({
  "invalid-request": "追加する内容が正しくありません。選んだ文と出典を確かめてください。",
  "shelf-unconfigured": "Private Shelf が設定されていません。設定で Shelf の場所を選んでから、もう一度実行してください。",
  "shelf-unavailable": "Private Shelf を確かめられないため、追加しませんでした。Shelf の場所と接続を確かめてください。",
  "shelf-busy": "ほかのアプリが Shelf に書き込み中です。少し待ってから、もう一度実行してください。",
  "write-failed": "Shelf に書き込めませんでした。Shelf のデータは変えていません。",
  "untrusted-sender": "この窓からは追加できません。"
});

function failure(code: ShelfCaptureErrorCode): ShelfCaptureResult {
  return Object.freeze({ kind: "error", code, message: MESSAGES[code] });
}

/** Same content in the same minute is one request (a double click is a retry, not a second record). */
export function captureRequestId(request: ShelfCaptureRequest, getDate: string): string {
  const digest = createHash("sha256").update(JSON.stringify([request.quote, request.url ?? null, request.title ?? null, request.authors ?? [], request.comment ?? null, getDate]), "utf8").digest("hex");
  return `desktop-capture-${digest.slice(0, 48)}`;
}

function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : undefined;
}

export function createShelfCaptureHandler(options: ShelfCaptureMainOptions) {
  let inFlight = false;
  return async (event: { readonly sender: object }, payload: unknown): Promise<ShelfCaptureResult> => {
    if (options.isTrustedSender?.(event.sender) !== true) return failure("untrusted-sender");
    const request = parseCaptureRequest(payload);
    if (request === null) return failure("invalid-request");
    if (inFlight) return failure("shelf-busy");
    inFlight = true;
    try {
      let target: ShelfCaptureTarget;
      try {
        target = await options.resolveTarget();
      } catch (error: unknown) {
        return failure(error instanceof ShelfCaptureTargetError ? error.code : "shelf-unavailable");
      }
      const getDate = captureGetDate(options.now?.() ?? new Date());
      const requestId = captureRequestId(request, getDate);
      let receipt: ShelfCaptureReceipt;
      try {
        receipt = await options.writeQuote({
          ...target,
          requestId,
          quote: request.quote,
          ...(request.url === undefined ? {} : { url: request.url }),
          allowMissingUrl: true,
          getDate,
          ...(request.title === undefined ? {} : { title: request.title }),
          ...(request.authors === undefined ? {} : { authors: request.authors }),
          ...(request.comment === undefined ? {} : { comment: request.comment }),
          processLabel: SHELF_CAPTURE_PROCESS_LABEL,
          commentField: "privateMemo"
        });
      } catch (error: unknown) {
        const code = errorCode(error);
        if (code === "shelf-write-busy") return failure("shelf-busy");
        if (code === "shelf-write-invalid-request" || code === "shelf-write-request-mismatch") return failure("invalid-request");
        if (code !== undefined && (code.startsWith("native-mutex-") || code.startsWith("shelf-write-identity-") || code === "shelf-write-layout-invalid" || code === "shelf-write-shelf-unavailable")) return failure("shelf-unavailable");
        return failure("write-failed");
      }
      if (receipt === null || typeof receipt !== "object" || receipt.requestId !== requestId
        || (receipt.state !== "committed" && receipt.state !== "already-committed")
        || receipt.shelfId.toLowerCase() !== target.expectedShelfId.toLowerCase()) {
        return failure("write-failed");
      }
      try { options.onAdded?.(); } catch { /* a refresh hint never turns a committed write into a failure */ }
      return Object.freeze({
        kind: receipt.state === "committed" ? "added" : "already-added",
        annotationId: receipt.annotationId,
        bookReused: receipt.bookReused
      });
    } finally {
      inFlight = false;
    }
  };
}

export function registerShelfCaptureMain(options: ShelfCaptureMainOptions & { readonly ipcMain: ShelfCaptureIpcMainLike }): void {
  const handler = createShelfCaptureHandler(options);
  options.ipcMain.removeHandler(SHELF_CAPTURE_ADD_CHANNEL);
  options.ipcMain.handle(SHELF_CAPTURE_ADD_CHANNEL, (event, request) => handler(event, request));
}
