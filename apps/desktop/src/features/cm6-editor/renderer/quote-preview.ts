/**
 * Resolves QuoteRef markers for the CodeMirror live preview (0.2.5 gate "引用挿入のプレビュー"). It uses the
 * same Reviewer resolution as the Preview pane. The generic debounce / retry logic lives in `marker-resolver.ts`.
 */
import type { QuotePreview, QuotePreviewMap } from "./live-preview";
import { MarkerPreviewResolver } from "./marker-resolver";

export interface QuotePreviewDeps {
  readonly getText: () => string | null;
  /** Rejects when the Reviewer cannot answer; a marker the answer leaves out is shown as unresolved. */
  readonly resolve: ((text: string) => Promise<QuotePreviewMap>) | null;
  readonly apply: (map: QuotePreviewMap) => void;
  readonly delayMs?: number;
  readonly retryDelaysMs?: readonly number[];
}

const UNAVAILABLE: QuotePreview = Object.freeze({ state: "unresolved", reason: "Reviewer に接続できないため、引用を確認できません。" });
const NOT_FOUND: QuotePreview = Object.freeze({ state: "unresolved", reason: "Quotation unresolved." });

export class QuotePreviewResolver extends MarkerPreviewResolver<QuotePreview> {
  public constructor(deps: QuotePreviewDeps) {
    super({ ...deps, kind: "quote-ref", unavailable: UNAVAILABLE, notFound: NOT_FOUND });
  }
}
