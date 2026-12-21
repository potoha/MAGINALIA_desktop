/**
 * Image size (EDT-14, 2026-12-21): the command 「画像の大きさを変える…」 on the image menu and in the palette. It rewrites
 * the size of the image on the caret's line (`![[path|50%]]`) as one edit, so one undo restores it.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import type { CapturedInsertionTarget, WritingSourceEditResult, WritingSourceEditTarget, WritingTextRange } from "../../../renderer/controller";
import { IMAGE_SIZE_CATEGORY, IMAGE_SIZE_COMMAND, IMAGE_SIZE_MENU } from "../manifest";
import { mediaReferenceAt, withMediaSize } from "../shared/media-size";
import { openImageSizeDialog } from "./size-dialog";

export interface ImageSizeWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent?(target: CapturedInsertionTarget | null): boolean;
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
  const run = async (): Promise<void> => {
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const found = mediaReferenceAt(state.currentText, target.range.start);
    if (found === null) throw new Error("この行に画像がありません。画像の行にカーソルを置いてから実行してください。");
    const { lineStart, reference } = found;
    const result = await openImageSizeDialog(deps.document, reference.alt, reference.size);
    deps.writing.focus?.();
    if (result === null) return;
    if (deps.writing.isInsertionTargetCurrent !== undefined && !deps.writing.isInsertionTargetCurrent(target)) throw new Error(STALE);
    const line = state.currentText.slice(lineStart);
    const replacement = withMediaSize(line, reference, result.size);
    const range = { start: lineStart + reference.from, end: lineStart + reference.to };
    if (state.currentText.slice(range.start, range.end) === replacement) return;
    const edit = deps.writing.applyCommandEdit({ ...target, range, replacement }, { start: range.start + replacement.length, end: range.start + replacement.length });
    if (edit.kind !== "applied") throw new Error(edit.code === "stale-target" ? STALE : edit.message);
  };
  const disposers: (() => void)[] = [];
  disposers.push(deps.commandRegistry.register({
    id: IMAGE_SIZE_COMMAND.id, title: IMAGE_SIZE_COMMAND.title, description: IMAGE_SIZE_COMMAND.description,
    category: IMAGE_SIZE_CATEGORY, keywords: IMAGE_SIZE_COMMAND.keywords, when: IMAGE_SIZE_COMMAND.when
  }, run));
  for (const entry of IMAGE_SIZE_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
