/**
 * Image size (EDT-14, 2026-12-21): the command 「画像の大きさを変える…」 on the image menu and in the palette. It rewrites
 * the size of the image on the caret's line (`![[path|50%]]`) as one edit, so one undo restores it.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import { IMAGE_ALIGN_COMMANDS, IMAGE_SIZE_CATEGORY, IMAGE_SIZE_COMMAND, IMAGE_SIZE_MENU } from "../manifest";
import { imageAlignEdit, type ImageAlign } from "../shared/image-align";
import { mediaReferenceAt, withMediaSize } from "../shared/media-size";
import { openImageSizeDialog } from "./size-dialog";

export interface ImageSizeWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent?(target: CapturedInsertionTarget | null): boolean;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  focus?(): void;
}

export interface RegisterImageSizeDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: ImageSizeWritingPort;
}

const STALE = "書いている文書が変わったため、大きさを変えませんでした。もう一度実行してください。";

export function registerImageSize(deps: RegisterImageSizeDeps): () => void {
  const assertNotComposing = (): void => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
  };
  const run = async (): Promise<void> => {
    assertNotComposing();
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const found = mediaReferenceAt(state.currentText, target.range.start);
    if (found === null) throw new Error("この行に画像がありません。画像の行にカーソルを置いてから実行してください。");
    const { lineStart, reference } = found;
    const result = await openImageSizeDialog(deps.document, reference.alt, reference.size);
    deps.writing.focus?.();
    if (result === null) return;
    assertNotComposing();
    if (deps.writing.isInsertionTargetCurrent !== undefined && !deps.writing.isInsertionTargetCurrent(target)) throw new Error(STALE);
    const line = state.currentText.slice(lineStart);
    const replacement = withMediaSize(line, reference, result.size);
    const range = { start: lineStart + reference.from, end: lineStart + reference.to };
    if (state.currentText.slice(range.start, range.end) === replacement) return;
    const edit = deps.writing.applyCommandEdit({ ...target, range, replacement }, { start: range.start + replacement.length, end: range.start + replacement.length });
    if (edit.kind !== "applied") throw new Error(edit.code === "stale-target" ? STALE : edit.message);
  };
  // EDT-16: the alignment of the image on the caret's line, written to the front matter as one edit (one undo).
  const align = (value: ImageAlign | null): void => {
    assertNotComposing();
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const found = mediaReferenceAt(state.currentText, target.range.start);
    if (found === null) throw new Error("この行に画像がありません。画像の行にカーソルを置いてから実行してください。");
    const edit = imageAlignEdit(state.currentText, found.reference.target, value);
    if (edit === null) return;
    // The front matter is above the image, so the caret moves by the change in length.
    const shift = edit.start <= target.range.start ? edit.replacement.length - (edit.end - edit.start) : 0;
    const caret = { start: target.range.start + shift, end: target.range.end + shift };
    const applied = deps.writing.applyCommandEdit({ ...target, range: { start: edit.start, end: edit.end }, replacement: edit.replacement }, caret);
    if (applied.kind !== "applied") throw new Error(applied.code === "stale-target" ? STALE : applied.message);
  };
  const disposers: (() => void)[] = [];
  for (const command of IMAGE_ALIGN_COMMANDS) {
    disposers.push(deps.commandRegistry.register({
      id: command.id, title: command.title, description: command.description,
      category: IMAGE_SIZE_CATEGORY, keywords: command.keywords, when: IMAGE_SIZE_COMMAND.when
    }, () => align(command.align)));
  }
  disposers.push(deps.commandRegistry.register({
    id: IMAGE_SIZE_COMMAND.id, title: IMAGE_SIZE_COMMAND.title, description: IMAGE_SIZE_COMMAND.description,
    category: IMAGE_SIZE_CATEGORY, keywords: IMAGE_SIZE_COMMAND.keywords, when: IMAGE_SIZE_COMMAND.when
  }, run));
  for (const entry of IMAGE_SIZE_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
