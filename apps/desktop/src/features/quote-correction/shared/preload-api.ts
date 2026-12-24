/** Preload exposure: `window.maginalia.quoteCorrection`. Forwards only the contract's fields. */
import {
  QUOTE_CORRECTION_READ_CHANNEL,
  QUOTE_CORRECTION_WRITE_CHANNEL,
  type QuoteCorrectionReadResult,
  type QuoteCorrectionRequest,
  type QuoteCorrectionWriteResult
} from "./ipc-contract";

export interface QuoteCorrectionPreloadApi {
  read(quoteId: string): Promise<QuoteCorrectionReadResult>;
  write(request: QuoteCorrectionRequest): Promise<QuoteCorrectionWriteResult>;
}

export function createQuoteCorrectionPreloadApi(
  invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>
): QuoteCorrectionPreloadApi {
  return {
    read: (quoteId) => invoke(QUOTE_CORRECTION_READ_CHANNEL, quoteId) as Promise<QuoteCorrectionReadResult>,
    write: ({ annotationId, revision, text }) => invoke(QUOTE_CORRECTION_WRITE_CHANNEL, {
      annotationId,
      revision,
      text: { quote: text.quote, memo: text.memo, ...(text.page === undefined ? {} : { page: text.page }) }
    }) as Promise<QuoteCorrectionWriteResult>
  };
}
