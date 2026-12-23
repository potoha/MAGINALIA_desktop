/**
 * One page image in a knowledge document (0.2.11, #49): the image itself is always kept as an asset and a
 * figure (so a figure, a table or a photo stays retrievable even when no text is recognised), and the engine's
 * text, when it has any, follows as `origin: "ocr"` paragraphs on the same page. An absent or failing engine
 * leaves an issue and never stops the import.
 */
import type { OcrProvenance } from "../../shared/normalized-document";
import type { OcrEngine, OcrPageImage } from "../ocr/ocr-engine";
import { ocrLinesToParagraphs } from "../ocr/ocr-engine";
import type { DocumentBuilder } from "./builder";

export interface PageImageOutcome {
  readonly ocr: OcrProvenance | undefined;
  readonly recognised: boolean;
}

export async function addPageImage(builder: DocumentBuilder, engine: OcrEngine, image: OcrPageImage, page: number, assetName: string): Promise<PageImageOutcome> {
  builder.assets.push({ name: assetName, mediaType: image.mediaType, bytes: image.bytes });
  builder.figure(`assets/${assetName}`, "unknown", page);
  let result;
  try {
    result = await engine.recognize(image);
  } catch {
    result = { kind: "failed" as const, message: "文字認識（OCR）で予期しないエラーが起きました。" };
  }
  if (result.kind === "unavailable") {
    builder.issue({ code: "ocr-unavailable", message: `${page} ページは画像のまま保存しました。${result.message}文字認識は部品を入れた後に「資料の文字認識をやり直す」で行えます。`, locator: { page, order: 0 } });
    return { ocr: undefined, recognised: false };
  }
  if (result.kind === "failed") {
    builder.issue({ code: "ocr-failed", message: `${page} ページの文字認識に失敗しました（画像は保存しました）。${result.message}`, locator: { page, order: 0 } });
    return { ocr: undefined, recognised: false };
  }
  const paragraphs = ocrLinesToParagraphs(result.lines);
  for (const paragraph of paragraphs) builder.segment("paragraph", paragraph, { page, origin: "ocr" });
  return { ocr: { engine: result.info.engine, version: result.info.version, commit: result.info.commit, executedAt: result.executedAt }, recognised: paragraphs.length > 0 };
}
