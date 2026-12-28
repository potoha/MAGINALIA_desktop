/** 「この段落は字下げしない」(EDT-15): toggles the no-indent marker of the paragraph at the caret, as one undoable edit. */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import { NO_INDENT_COMMAND, NO_INDENT_MENU, PARAGRAPH_INDENT_CATEGORY } from "../manifest";
import { toggleNoIndentAt } from "../shared/no-indent";

export interface NoIndentWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
}

export interface RegisterParagraphIndentDeps {
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: NoIndentWritingPort;
}

export function registerParagraphIndent(deps: RegisterParagraphIndentDeps): () => void {
  const run = (): void => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const edit = toggleNoIndentAt(state.currentText, target.range.start);
    if (edit === null) throw new Error("段落の中にカーソルを置いてから実行してください。");
    // Keep the caret where it was (shifted by the marker when it was after it).
    const shift = edit.replacement.length - (edit.end - edit.start);
    const move = (position: number): number => position >= edit.end ? position + shift : Math.min(position, edit.start);
    const result = deps.writing.applyCommandEdit(
      { ...target, range: { start: edit.start, end: edit.end }, replacement: edit.replacement },
      { start: move(target.range.start), end: move(target.range.end) }
    );
    if (result.kind !== "applied") throw new Error(result.code === "stale-target" ? "書いている文書が変わったため、変えませんでした。もう一度実行してください。" : result.message);
  };
  const disposers: (() => void)[] = [];
  disposers.push(deps.commandRegistry.register({
    id: NO_INDENT_COMMAND.id, title: NO_INDENT_COMMAND.title, description: NO_INDENT_COMMAND.description,
    category: PARAGRAPH_INDENT_CATEGORY, keywords: NO_INDENT_COMMAND.keywords, when: NO_INDENT_COMMAND.when
  }, run));
  for (const entry of NO_INDENT_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
