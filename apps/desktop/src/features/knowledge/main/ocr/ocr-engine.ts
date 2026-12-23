/**
 * OCR boundary of the knowledge importer (0.2.11, #49). Adapters ask an `OcrEngine` to read one page image; the
 * engine is optional and may be absent or fail. Neither ever throws into the importer: they answer
 * `unavailable` / `failed`, and the page is kept as an image (a retrievable figure) with an issue, so OCR can be
 * run again later without importing the file again. No Electron here.
 */
export interface OcrLine {
  readonly text: string;
  /** Normalised box (0..1) on the page image. */
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface OcrEngineInfo {
  readonly engine: string;
  readonly version: string;
  readonly commit: string | "unknown";
}

export type OcrPageResult =
  | { readonly kind: "ok"; readonly lines: readonly OcrLine[]; readonly info: OcrEngineInfo; readonly executedAt: string }
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export interface OcrPageImage {
  readonly bytes: Uint8Array;
  readonly mediaType: "image/png" | "image/jpeg";
  readonly width: number;
  readonly height: number;
}

export interface OcrEngine {
  recognize(image: OcrPageImage): Promise<OcrPageResult>;
}

/** The engine used when none is configured: every page waits for OCR. */
export const NO_OCR_ENGINE: OcrEngine = Object.freeze({
  recognize: async (): Promise<OcrPageResult> => ({ kind: "unavailable", message: "文字認識（OCR）の部品が設定されていません。" })
});

/** Width and height from a PNG (IHDR) or baseline/progressive JPEG (SOFn) header; null when not one of them. */
export function imageInfo(bytes: Uint8Array): { readonly mediaType: "image/png" | "image/jpeg"; readonly width: number; readonly height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { mediaType: "image/png", width, height } : null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const marker = bytes[offset + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { offset += marker === 0xff ? 1 : 2; continue; }
      const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (length < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
        return width > 0 && height > 0 ? { mediaType: "image/jpeg", width, height } : null;
      }
      if (marker === 0xda || marker === 0xd9) return null;
      offset += 2 + length;
    }
  }
  return null;
}

/**
 * Lines (in the engine's reading order) to paragraphs. Japanese typesetting ends a paragraph with a line that is
 * clearly shorter than the full measure; a line that ends with 。 」 』 ） and is shorter than 70% of the longest
 * line of the page closes the paragraph. Lines are joined without a space, except between ASCII words.
 */
export function ocrLinesToParagraphs(lines: readonly OcrLine[]): string[] {
  const texts = lines.map((line) => line.text.replace(/\s+/gu, " ").trim()).filter((text) => text.length > 0);
  if (texts.length === 0) return [];
  const measure = Math.max(...texts.map((text) => Array.from(text).length));
  const paragraphs: string[] = [];
  let buffer = "";
  for (const text of texts) {
    const asciiJoin = /[A-Za-z0-9,.;:)]$/u.test(buffer) && /^[A-Za-z0-9(]/u.test(text);
    buffer = buffer.length === 0 ? text : `${buffer.replace(/-$/u, "")}${asciiJoin && !buffer.endsWith("-") ? " " : ""}${text}`;
    const short = Array.from(text).length < measure * 0.7;
    if (short && /[。」』）)!?！？.]$/u.test(text)) {
      paragraphs.push(buffer);
      buffer = "";
    }
  }
  if (buffer.length > 0) paragraphs.push(buffer);
  return paragraphs;
}
