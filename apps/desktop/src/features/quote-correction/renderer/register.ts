/**
 * Composition root of the quotation correction commands (#174). The renderer entry calls it once. The
 * manuscript is never edited: a quote-ref follows its record, so correcting the record is enough.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { findQuoteRefAt } from "../../quote-insertion/shared/plan";
import { showShelfCaptureNotice } from "../../shelf-capture/renderer/register";
import { QUOTE_CORRECTION_CATEGORY, QUOTE_CORRECTION_COMMANDS, QUOTE_CORRECTION_MENU } from "../manifest";
import type { QuoteCorrectionPreloadApi } from "../shared/preload-api";
import { openCorrectionDialog } from "./correction-dialog";

export interface RegisterQuoteCorrectionDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: {
    getDocumentState(): { readonly currentText: string } | null;
    getSelection(): { readonly start: number; readonly end: number };
    focus?(): void;
  };
  readonly selectedShelfQuote: () => string | null;
  readonly api: () => QuoteCorrectionPreloadApi | null;
  /** Open the Reviewer at this quotation. */
  readonly openReviewer: (reviewerAnnotationId: string) => Promise<void>;
  /** Refresh the Shelf list and every view that shows quotations. */
  readonly refreshShelf: () => void;
}

export function registerQuoteCorrection(deps: RegisterQuoteCorrectionDeps): () => void {
  let running = false;
  const correct = async (quoteId: string): Promise<void> => {
    if (running) return;
    const api = deps.api();
    if (api === null) throw new Error("この環境では引用を直せません。");
    running = true;
    try {
      const found = await api.read(quoteId);
      if (found.kind === "error") { showShelfCaptureNotice(deps.document, found.message, "error"); return; }
      if (found.kind === "reviewer") { await deps.openReviewer(found.reviewerAnnotationId); return; }
      const text = await openCorrectionDialog(deps.document, found.text);
      deps.writing.focus?.();
      if (text === null) return;
      const result = await api.write({ annotationId: found.annotationId, revision: found.revision, text });
      if (result.kind === "error") { showShelfCaptureNotice(deps.document, result.message, "error"); return; }
      showShelfCaptureNotice(deps.document, result.kind === "corrected" ? "引用を直しました。" : "変わった所がないため、書き込みませんでした。", "ok");
      if (result.kind === "corrected") deps.refreshShelf();
    } finally {
      running = false;
    }
  };
  const handlers: Record<(typeof QUOTE_CORRECTION_COMMANDS)[number]["id"], () => Promise<void>> = {
    "maginalia.quote.correctAtCursor": async () => {
      const state = deps.writing.getDocumentState();
      const found = state === null ? null : findQuoteRefAt(state.currentText, deps.writing.getSelection().start);
      if (found === null) throw new Error("カーソルの位置に引用がありません。原稿の引用の行にカーソルを置いてから実行してください。");
      await correct(found.quoteRef.quoteId);
    },
    "maginalia.shelf.correctSelected": async () => {
      const quoteId = deps.selectedShelfQuote();
      if (quoteId === null) throw new Error("本棚で引用を選んでから実行してください。");
      await correct(quoteId);
    }
  };
  const disposers = [
    ...QUOTE_CORRECTION_COMMANDS.map((command) => deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: QUOTE_CORRECTION_CATEGORY,
      keywords: command.keywords,
      when: command.when
    }, handlers[command.id])),
    ...QUOTE_CORRECTION_MENU.map((entry) => deps.contextMenuRegistry.register(entry))
  ];
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
