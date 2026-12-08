/**
 * Text-layer PDF adapter (0.2.4, #48, KNW-05). Reads the embedded text with pdf.js (through `unpdf`, MIT, no
 * native code, no network). One paragraph segment per block of lines, with its page number. Pages without a text
 * layer are reported (`page-without-text`); a PDF with no text at all is kept as a partial import (`no-text-layer`)
 * so that OCR (#49) can fill it in later without importing it again.
 */
import { UNKNOWN, type AdapterOutput } from "../../shared/normalized-document";
import { DocumentBuilder, cleanText } from "./builder";

export class PdfReadError extends Error {}

/** The part of unpdf / pdf.js this adapter uses (unpdf is ESM-only; main is CommonJS, so it is loaded with import()). */
interface PdfPageLike {
  getTextContent(): Promise<{ readonly items: readonly unknown[] }>;
  cleanup(): unknown;
}
interface PdfDocumentLike {
  readonly numPages: number;
  readonly loadingTask: { destroy(): Promise<void> };
  getMetadata(): Promise<{ readonly info: unknown }>;
  getPage(pageNumber: number): Promise<PdfPageLike>;
}
interface UnpdfLike {
  getDocumentProxy(data: Uint8Array, options?: Record<string, unknown>): Promise<PdfDocumentLike>;
}

interface TextItemLike {
  readonly str?: unknown;
  readonly hasEOL?: unknown;
}

/** Lines of one page; an empty string marks a gap between blocks. Exported for tests. */
export function pageLines(items: readonly TextItemLike[]): string[] {
  const lines: string[] = [];
  let current = "";
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    current += item.str;
    if (item.hasEOL === true) {
      lines.push(current);
      current = "";
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/** Join lines into paragraphs. A blank line ends a paragraph; Japanese lines are joined without a space. */
export function linesToParagraphs(lines: readonly string[]): string[] {
  const paragraphs: string[] = [];
  let buffer: string[] = [];
  const flush = (): void => {
    if (buffer.length === 0) return;
    const joined = buffer.reduce((text, line) => {
      if (text.length === 0) return line;
      const asciiJoin = /[A-Za-z0-9,.;:)]$/u.test(text) && /^[A-Za-z0-9(]/u.test(line);
      return text.replace(/-$/u, "") + (asciiJoin && !text.endsWith("-") ? " " : "") + line;
    }, "");
    const value = cleanText(joined);
    if (value.length > 0) paragraphs.push(value);
    buffer = [];
  };
  for (const line of lines) {
    if (line.trim().length === 0) flush();
    else buffer.push(line.trim());
  }
  flush();
  return paragraphs;
}

export async function adaptPdf(bytes: Uint8Array): Promise<AdapterOutput> {
  let unpdf: UnpdfLike;
  try {
    unpdf = (await import("unpdf")) as unknown as UnpdfLike;
  } catch {
    throw new PdfReadError("PDF を読む部品を読み込めませんでした。");
  }
  let pdf: PdfDocumentLike;
  try {
    // pdf.js may detach the buffer it is given; never hand it the caller's bytes.
    pdf = await unpdf.getDocumentProxy(new Uint8Array(bytes), { disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
    throw new PdfReadError(name === "PasswordException"
      ? "パスワードで保護された PDF は取り込めません。"
      : "PDF として開けませんでした（壊れているか、PDF ではありません）。");
  }
  const builder = new DocumentBuilder();
  let title: string | typeof UNKNOWN = UNKNOWN;
  try {
    const metadata = await pdf.getMetadata();
    const info = metadata.info as { Title?: unknown } | undefined;
    if (typeof info?.Title === "string" && cleanText(info.Title).length > 0) title = cleanText(info.Title);
  } catch { /* title stays unknown */ }
  const pageCount = pdf.numPages;
  const emptyPages: number[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const paragraphs = linesToParagraphs(pageLines(content.items as TextItemLike[]));
      if (paragraphs.length === 0) emptyPages.push(pageNumber);
      for (const paragraph of paragraphs) builder.segment("paragraph", paragraph, { page: pageNumber });
      page.cleanup();
    }
  } finally {
    // pdf.js 5: the document is released through its loading task.
    try {
      await pdf.loadingTask.destroy();
    } catch { /* already released */ }
  }
  if (emptyPages.length === pageCount && pageCount > 0) {
    builder.issue({ code: "no-text-layer", message: "この PDF には文字の情報がありません（スキャン画像の PDF と思われます）。文字認識（OCR）は後の版で対応します。" });
  } else if (emptyPages.length > 0) {
    for (const page of emptyPages) {
      builder.issue({ code: "page-without-text", message: `${page} ページには文字の情報がありません（画像だけのページと思われます）。`, locator: { page, order: 0 } });
    }
  }
  if (title === UNKNOWN) {
    const first = builder.segments[0]?.text;
    if (first !== undefined && first.length <= 80) title = first;
  }
  return { title, pageCount, segments: builder.segments, figures: builder.figures, tables: builder.tables, assets: builder.assets, issues: builder.issues };
}
