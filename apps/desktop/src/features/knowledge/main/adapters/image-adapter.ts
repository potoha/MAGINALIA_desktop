/**
 * Image adapter (0.2.11, #49): a scanned page or photo (PNG / JPEG). The image is kept as the document's figure
 * and asset; its text comes from the optional OCR engine (see page-image.ts).
 */
import { UNKNOWN, type AdapterOutput } from "../../shared/normalized-document";
import { imageInfo, NO_OCR_ENGINE, type OcrEngine } from "../ocr/ocr-engine";
import { DocumentBuilder } from "./builder";
import { addPageImage } from "./page-image";

export class ImageReadError extends Error {}

export async function adaptImage(bytes: Uint8Array, context: { readonly ocr?: OcrEngine } = {}): Promise<AdapterOutput> {
  const info = imageInfo(bytes);
  if (info === null) throw new ImageReadError("PNG か JPEG の画像として読めませんでした。");
  const builder = new DocumentBuilder();
  const outcome = await addPageImage(builder, context.ocr ?? NO_OCR_ENGINE, { bytes: new Uint8Array(bytes), ...info }, 1, info.mediaType === "image/png" ? "page-1.png" : "page-1.jpg");
  const first = builder.segments.find((segment) => segment.origin === "ocr")?.text;
  return {
    title: first !== undefined && Array.from(first).length <= 40 ? first : UNKNOWN,
    pageCount: 1,
    segments: builder.segments,
    figures: builder.figures,
    tables: builder.tables,
    assets: builder.assets,
    issues: builder.issues,
    ...(outcome.ocr === undefined ? {} : { ocr: outcome.ocr })
  };
}
