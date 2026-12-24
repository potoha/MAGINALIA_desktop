/**
 * Main side of 「この引用の誤りを直す」 (#174). Fail-closed: the sender must be the live main window, payloads
 * are re-validated, and a failed write is never reported as corrected. Reading and writing the Shelf are
 * injected (`shelf-quote-correction`), so the write uses the Shelf's native mutex like every other writer.
 */
import type { CorrectableShelfQuote, ShelfQuoteCorrectionState } from "../../../shelf-quote-correction";
import { ShelfCaptureTargetError, type ShelfCaptureTarget } from "../../shelf-capture/main/shelf-capture-main";
import {
  QUOTE_CORRECTION_READ_CHANNEL,
  QUOTE_CORRECTION_WRITE_CHANNEL,
  type QuoteCorrectionError,
  type QuoteCorrectionErrorCode,
  type QuoteCorrectionReadResult,
  type QuoteCorrectionRequest,
  type QuoteCorrectionWriteResult
} from "../shared/ipc-contract";
import { isQuoteId, parseCorrectionRequest } from "../shared/correction";

export interface QuoteCorrectionMainOptions {
  /** Reading only needs the Shelf itself, not its write coordination. */
  readonly resolveShelfRoot: () => Promise<string>;
  readonly resolveTarget: () => Promise<ShelfCaptureTarget>;
  readonly readQuote: (shelfRoot: string, quoteId: string) => Promise<CorrectableShelfQuote>;
  readonly correctQuote: (request: ShelfCaptureTarget & QuoteCorrectionRequest) => Promise<ShelfQuoteCorrectionState>;
  readonly isTrustedSender: (sender: object) => boolean;
}

const MESSAGES: Readonly<Record<QuoteCorrectionErrorCode, string>> = Object.freeze({
  "invalid-request": "直す内容が正しくありません。引用文とページを確かめてください。",
  "not-found": "本棚にこの引用が見つかりません。",
  "not-correctable": "この引用はここでは直せません（古い形式の記録か、同じ引用が本棚に重なっています）。",
  "changed-elsewhere": "開いている間に本棚の引用が変わったため、書き込みませんでした。もう一度開いて直してください。",
  "shelf-unconfigured": "Private Shelf が設定されていません。設定で Shelf の場所を選んでから、もう一度実行してください。",
  "shelf-unavailable": "Private Shelf を確かめられないため、直しませんでした。Shelf の場所と接続を確かめてください。",
  "shelf-busy": "ほかのアプリが Shelf に書き込み中です。少し待ってから、もう一度実行してください。",
  "write-failed": "Shelf に書き込めませんでした。もう一度開いて、引用の内容を確かめてください。",
  "untrusted-sender": "この窓からは直せません。"
});

function failure(code: QuoteCorrectionErrorCode): QuoteCorrectionError {
  return Object.freeze({ kind: "error", code, message: MESSAGES[code] });
}

function failureOf(error: unknown): QuoteCorrectionError {
  if (error instanceof ShelfCaptureTargetError) return failure(error.code);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "shelf-write-busy") return failure("shelf-busy");
  if (code === "shelf-write-invalid-request") return failure("invalid-request");
  if (typeof code === "string" && (code.startsWith("native-mutex-") || code.startsWith("shelf-write-identity-")
    || code === "shelf-write-layout-invalid" || code === "shelf-write-shelf-unavailable")) return failure("shelf-unavailable");
  return failure("write-failed");
}

type Event = { readonly sender: object };

export function createQuoteCorrectionHandlers(options: QuoteCorrectionMainOptions) {
  return {
    read: async (event: Event, quoteId: unknown): Promise<QuoteCorrectionReadResult> => {
      if (!options.isTrustedSender(event.sender)) return failure("untrusted-sender");
      if (!isQuoteId(quoteId)) return failure("invalid-request");
      try {
        const found = await options.readQuote(await options.resolveShelfRoot(), quoteId);
        if (found.kind === "shelf" || found.kind === "reviewer") return found;
        return failure(found.kind === "not-found" ? "not-found" : "not-correctable");
      } catch (error: unknown) {
        return error instanceof ShelfCaptureTargetError ? failure(error.code) : failure("shelf-unavailable");
      }
    },
    write: async (event: Event, payload: unknown): Promise<QuoteCorrectionWriteResult> => {
      if (!options.isTrustedSender(event.sender)) return failure("untrusted-sender");
      const request = parseCorrectionRequest(payload);
      if (request === null) return failure("invalid-request");
      try {
        const state = await options.correctQuote({ ...await options.resolveTarget(), ...request });
        return state === "corrected" || state === "unchanged" ? { kind: state } : failure(state);
      } catch (error: unknown) {
        return failureOf(error);
      }
    }
  };
}

export function registerQuoteCorrectionMain(options: QuoteCorrectionMainOptions & {
  readonly ipcMain: {
    handle(channel: string, listener: (event: Event, payload: unknown) => Promise<unknown>): void;
    removeHandler(channel: string): void;
  };
}): void {
  const handlers = createQuoteCorrectionHandlers(options);
  for (const [channel, handler] of [
    [QUOTE_CORRECTION_READ_CHANNEL, handlers.read],
    [QUOTE_CORRECTION_WRITE_CHANNEL, handlers.write]
  ] as const) {
    options.ipcMain.removeHandler(channel);
    options.ipcMain.handle(channel, handler);
  }
}
