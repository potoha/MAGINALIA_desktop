/**
 * Composition root of the quotation insertion commands (0.2.7, #126). The renderer entry calls it once.
 * Every surface (palette, Shelf row buttons, context menu) dispatches these command ids; insertion goes
 * through ShelfController -> WritingController (captured target, stale protection, one undo step).
 */
import type { CommandArgs, CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import type { ShelfInsertShape } from "../../../renderer/shelf-controller";
import { QUOTE_INSERTION_CATEGORY, QUOTE_INSERTION_COMMANDS, QUOTE_INSERTION_MENU } from "../manifest";
import { INLINE_QUOTE_LIMIT, displayedQuoteLength, excerptedQuoteRef, findQuoteRefAt, initialRanges, isTooLongForInline, planReplaceQuoteRef, planToggleDisplay } from "../shared/plan";
import { openPartDialog, type PartDialogQuotation } from "./part-dialog";
import "./quote-insertion.css";

export interface QuoteInsertionShelfPort {
  /** Select the given result first when an id is passed (Shelf row buttons), then return the selection. */
  selected(annotationId?: string): PartDialogQuotation | null;
  insert(annotationId: string, shape: ShelfInsertShape): Promise<void>;
}

export interface QuoteInsertionWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  focus?(): void;
}

export interface RegisterQuoteInsertionDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly shelf: () => QuoteInsertionShelfPort | null;
  readonly writing: QuoteInsertionWritingPort;
  /**
   * 0.2.15: the whole Shelf quotation behind a QuoteRef id (through the same resolver as Preview and export),
   * "unavailable" when the resolver cannot run, or null when the quotation is not found.
   */
  readonly resolveQuote?: (quoteId: string) => Promise<PartDialogQuotation | null | "unavailable">;
}

const NO_SELECTION = "本棚で引用を選んでから実行してください。";

/** A short-lived polite status line; the full notification surface comes with the UI renewal. */
export function showQuoteInsertionNotice(doc: Document, message: string): HTMLElement {
  let notice = doc.querySelector<HTMLElement>(".quote-insertion-notice");
  if (notice === null) {
    notice = doc.createElement("div");
    notice.className = "quote-insertion-notice";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    doc.body.append(notice);
  }
  notice.textContent = message;
  notice.hidden = false;
  const view = doc.defaultView;
  const shown = notice;
  const timer = Number(shown.dataset.timer ?? "0");
  if (timer > 0) view?.clearTimeout(timer);
  shown.dataset.timer = String(view?.setTimeout(() => { shown.hidden = true; delete shown.dataset.timer; }, 6000) ?? 0);
  return shown;
}

export function registerQuoteInsertion(deps: RegisterQuoteInsertionDeps): () => void {
  const selected = (args?: CommandArgs): { port: QuoteInsertionShelfPort; quotation: PartDialogQuotation } => {
    const port = deps.shelf();
    const annotationId = typeof args?.annotationId === "string" ? args.annotationId : undefined;
    const quotation = port?.selected(annotationId) ?? null;
    if (port === null || quotation === null) throw new Error(NO_SELECTION);
    return { port, quotation };
  };
  const assertNotComposing = (): void => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
  };
  const handlers: Record<string, (args?: CommandArgs) => void | Promise<void>> = {
    "maginalia.quote.insertSelectedInline": async (args) => {
      assertNotComposing();
      const { port, quotation } = selected(args);
      // D-QIN-06: a quotation too long to run in the sentence goes in its own paragraph instead.
      const plain = { quoteId: quotation.annotationId, mode: "normal" as const };
      if (isTooLongForInline(quotation.quote, plain)) {
        await port.insert(quotation.annotationId, {});
        deps.writing.focus?.();
        showQuoteInsertionNotice(deps.document, `引用が長い（${displayedQuoteLength(quotation.quote, plain)}字、文中は${INLINE_QUOTE_LIMIT}字まで）ため、段落として挿入しました。文中にするには「引用を文中／段落で切り替え」を使います。`);
        return;
      }
      await port.insert(quotation.annotationId, { display: "inline" });
      deps.writing.focus?.();
    },
    "maginalia.quote.insertSelectedPart": async (args) => {
      assertNotComposing();
      const { port, quotation } = selected(args);
      const result = await openPartDialog(deps.document, quotation);
      deps.writing.focus?.();
      if (result === null) return;
      assertNotComposing();
      await port.insert(quotation.annotationId, { display: result.display, ...(result.excerpt === undefined ? {} : { excerpt: result.excerpt }) });
    },
    "maginalia.quote.excerptAtCursor": async () => {
      assertNotComposing();
      const state = deps.writing.getDocumentState();
      const target = deps.writing.captureInsertionTarget();
      if (state === null || target === null) throw new Error("原稿を開いてから実行してください。");
      const found = findQuoteRefAt(state.currentText, target.range.start);
      if (found === null) throw new Error("カーソルの位置に引用がありません。原稿の引用の行にカーソルを置いてから実行してください。");
      const resolved = deps.resolveQuote === undefined ? "unavailable" : await deps.resolveQuote(found.quoteRef.quoteId);
      if (resolved === "unavailable") throw new Error("引用文を読めませんでした（本棚の場所が設定されていないか、Reviewer を使えません）。");
      if (resolved === null) throw new Error("本棚にこの引用が見つかりません。");
      const ranges = initialRanges(resolved.quote, found.quoteRef);
      const stale = found.quoteRef.excerpt !== undefined && ranges.length === 0;
      const result = await openPartDialog(deps.document, resolved, {
        heading: "引用から一部を切り出す",
        confirmLabel: "切り出す",
        allowWhole: true,
        initialRanges: ranges,
        initialLead: found.quoteRef.excerpt?.lead ?? false,
        initialTail: found.quoteRef.excerpt?.tail ?? false,
        initialDisplay: found.quoteRef.display === "inline" ? "inline" : "block",
        ...(stale ? { note: "本棚の引用文が変わったため、前に選んだ範囲は使えません。選び直してください。" } : {})
      });
      deps.writing.focus?.();
      if (result === null) return;
      assertNotComposing();
      const latest = deps.writing.getDocumentState();
      if (latest === null || latest.currentText !== state.currentText) throw new Error("切り出している間に原稿が変わったため、書き換えませんでした。もう一度実行してください。");
      const plan = planReplaceQuoteRef(state.currentText, found, excerptedQuoteRef(found.quoteRef.quoteId, result.display, result.excerpt));
      if (plan === null) throw new Error("引用を書き換えられませんでした。");
      const applied = deps.writing.applyCommandEdit({ ...target, range: plan.range, replacement: plan.replacement }, plan.selection);
      if (applied.kind !== "applied") throw new Error(applied.message);
    },
    "maginalia.quote.toggleDisplay": () => {
      assertNotComposing();
      const state = deps.writing.getDocumentState();
      const target = deps.writing.captureInsertionTarget();
      if (state === null || target === null) return;
      const plan = planToggleDisplay(state.currentText, target.range.start);
      if (plan === null) throw new Error("カーソルの位置に引用がありません。");
      deps.writing.applyCommandEdit({ ...target, range: plan.range, replacement: plan.replacement }, plan.selection);
    }
  };
  const disposers = [
    ...QUOTE_INSERTION_COMMANDS.map((command) => deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: QUOTE_INSERTION_CATEGORY,
      keywords: command.keywords,
      when: command.when
    }, (args?: CommandArgs) => handlers[command.id]!(args))),
    ...QUOTE_INSERTION_MENU.map((entry) => deps.contextMenuRegistry.register(entry))
  ];
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
