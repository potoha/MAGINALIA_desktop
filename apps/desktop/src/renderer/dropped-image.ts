import type { ProjectAssetIpcResult } from "../project-assets-ipc";
import type { CapturedInsertionTarget } from "./controller";

/** What the image picker offers: exactly what the main process takes (IMAGE_TYPES in project-assets.ts). */
export const IMPORTABLE_IMAGE_TYPES = "image/png,image/jpeg,image/webp";
export const OPEN_DOCUMENT_BEFORE_IMAGE = "画像を入れるには、先に Project の文書を開いてください。";
const IMPORT_FAILED = "画像を取り込めませんでした。";

export interface DroppedImageWritingPort {
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent(target: CapturedInsertionTarget | null): boolean;
  insertMarkdownText(target: CapturedInsertionTarget, text: string): boolean;
}

export type DroppedImageInsertionResult =
  | { readonly kind: "inserted"; readonly relativePath: string }
  | { readonly kind: "error"; readonly message: string };

/**
 * Keeps DnD orchestration out of the DOM event handler.  The main process
 * imports first; only a successful result can enter the existing writing
 * insertion boundary (and therefore Autosave).  A failed import cannot edit
 * source text.
 */
export async function importDroppedImageIntoDocument(options: {
  readonly writing: DroppedImageWritingPort;
  readonly importImage: () => Promise<ProjectAssetIpcResult>;
}): Promise<DroppedImageInsertionResult> {
  const target = options.writing.captureInsertionTarget();
  if (target === null) return { kind: "error", message: OPEN_DOCUMENT_BEFORE_IMAGE };
  let result: ProjectAssetIpcResult;
  try {
    result = await options.importImage();
  } catch {
    return { kind: "error", message: IMPORT_FAILED };
  }
  if (result.kind !== "imported") {
    return { kind: "error", message: "message" in result ? result.message : IMPORT_FAILED };
  }
  if (!options.writing.isInsertionTargetCurrent(target)) {
    return { kind: "error", message: "画像は assets フォルダーに取り込みましたが、その間に原稿が変わったため、原稿には入れていません。" };
  }
  if (!options.writing.insertMarkdownText(target, `![[${result.relativePath}]]`)) {
    return { kind: "error", message: "画像は assets フォルダーに取り込みましたが、この原稿には入れられませんでした。" };
  }
  return { kind: "inserted", relativePath: result.relativePath };
}
