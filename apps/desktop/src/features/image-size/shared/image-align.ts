/**
 * Image alignment (EDT-16, 2026-12-21). Where an image sits on its line — left, center or right — is not written in the
 * body. Like the running header it is a property of the document: the front matter key `image-align` holds it, and the
 * typesetting (PDF, the export preview, DOCX) and the editor read it from there.
 *
 *   image-align: center                 # every image of this document
 *
 *   image-align:                        # a default and single images (set from the image's right-click menu)
 *     default: center
 *     assets/図版.png: right
 *
 * Left and right are the start and the end of the line, so on vertical pages they are the top and the bottom.
 * Without the key nothing changes: an image stays where the paragraph puts it.
 */
import { isMap, isScalar, parseDocument, type Document } from "yaml";

import { scanFrontMatter } from "../../../renderer/document-properties";

export type ImageAlign = "left" | "center" | "right";

export const IMAGE_ALIGN_KEY = "image-align";
export const IMAGE_ALIGN_VALUES: readonly ImageAlign[] = Object.freeze(["left", "center", "right"]);
const DEFAULT_KEY = "default";

export const IMAGE_ALIGN_LABELS: Readonly<Record<ImageAlign, string>> = Object.freeze({ left: "左揃え", center: "中央揃え", right: "右揃え" });

export interface ImageAlignment {
  /** The document's default; null when the document does not say. */
  readonly fallback: ImageAlign | null;
  /** Single images, by the path written in the reference. */
  readonly images: ReadonlyMap<string, ImageAlign>;
}

export const NO_IMAGE_ALIGNMENT: ImageAlignment = Object.freeze({ fallback: null, images: new Map() });

export function isImageAlign(value: unknown): value is ImageAlign {
  return value === "left" || value === "center" || value === "right";
}

/** Reads the parsed value of `image-align`. Anything that is not a known alignment is ignored. */
export function imageAlignmentFromValue(value: unknown): ImageAlignment {
  if (isImageAlign(value)) return { fallback: value, images: new Map() };
  if (value === null || typeof value !== "object" || Array.isArray(value)) return NO_IMAGE_ALIGNMENT;
  const images = new Map<string, ImageAlign>();
  let fallback: ImageAlign | null = null;
  for (const [key, align] of Object.entries(value as Record<string, unknown>)) {
    if (!isImageAlign(align)) continue;
    if (key === DEFAULT_KEY) fallback = align;
    else images.set(key, align);
  }
  return { fallback, images };
}

const cache = { yaml: "", alignment: NO_IMAGE_ALIGNMENT };

/** The alignment the front matter of `source` declares. A document without (valid) front matter has none. */
export function readImageAlignment(source: string): ImageAlignment {
  const scan = scanFrontMatter(source);
  if (scan.kind !== "bounded") return NO_IMAGE_ALIGNMENT;
  const yaml = source.slice(scan.boundary.yamlStart, scan.boundary.yamlEnd);
  if (yaml === cache.yaml) return cache.alignment;
  let alignment = NO_IMAGE_ALIGNMENT;
  try {
    const document = parseDocument(yaml, { prettyErrors: false });
    if (document.errors.length === 0) {
      const data: unknown = document.toJS();
      if (data !== null && typeof data === "object" && !Array.isArray(data)) alignment = imageAlignmentFromValue((data as Record<string, unknown>)[IMAGE_ALIGN_KEY]);
    }
  } catch {
    alignment = NO_IMAGE_ALIGNMENT;
  }
  cache.yaml = yaml;
  cache.alignment = alignment;
  return alignment;
}

/** The alignment of one image: its own, else the document's default, else null (not aligned). */
export function imageAlignFor(alignment: ImageAlignment, target: string): ImageAlign | null {
  return alignment.images.get(target) ?? alignment.fallback;
}

/** Writes `alignment` into a parsed front matter document (the key disappears when nothing is set). */
export function writeImageAlignment(document: Document, alignment: ImageAlignment): void {
  if (alignment.images.size === 0) {
    if (alignment.fallback === null) document.delete(IMAGE_ALIGN_KEY);
    else document.set(IMAGE_ALIGN_KEY, alignment.fallback);
    return;
  }
  const value: Record<string, ImageAlign> = {};
  if (alignment.fallback !== null) value[DEFAULT_KEY] = alignment.fallback;
  for (const [target, align] of alignment.images) value[target] = align;
  document.set(IMAGE_ALIGN_KEY, value);
}

/** The alignment already in a parsed front matter document. */
export function imageAlignmentInDocument(document: Document): ImageAlignment {
  const node = document.get(IMAGE_ALIGN_KEY, true);
  if (node === undefined) return NO_IMAGE_ALIGNMENT;
  if (isScalar(node) || isMap(node)) return imageAlignmentFromValue((node as { toJSON(): unknown }).toJSON());
  return NO_IMAGE_ALIGNMENT;
}

/**
 * The alignment with one change: `target` null changes the document's default, otherwise that one image. `align`
 * null removes the setting (the image then follows the default). An image set to the default is not kept separately.
 */
export function changeImageAlignment(alignment: ImageAlignment, target: string | null, align: ImageAlign | null): ImageAlignment {
  const images = new Map(alignment.images);
  let fallback = alignment.fallback;
  if (target === null) fallback = align;
  else if (align === null || align === fallback) images.delete(target);
  else images.set(target, align);
  if (target === null) for (const [key, value] of images) if (value === fallback) images.delete(key);
  return { fallback, images };
}

export interface ImageAlignEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

/**
 * The source edit that sets the alignment of `target` (or the default when null). It rewrites only the front matter,
 * keeping every other key; a document without front matter gets one. Throws when the front matter cannot be read.
 */
export function imageAlignEdit(source: string, target: string | null, align: ImageAlign | null): ImageAlignEdit | null {
  const scan = scanFrontMatter(source);
  if (scan.kind === "unterminated") throw new Error("文書の先頭のプロパティ（---）が閉じていないため、画像の揃えを変えられません。ソースコードモードで直してください。");
  const lineEnding = scan.kind === "bounded" ? scan.boundary.lineEnding : source.includes("\r\n") ? "\r\n" : "\n";
  const document = parseDocument(scan.kind === "bounded" ? source.slice(scan.boundary.yamlStart, scan.boundary.yamlEnd) : "", { prettyErrors: false, keepSourceTokens: true });
  if (document.errors.length > 0) throw new Error("文書の先頭のプロパティが読めないため、画像の揃えを変えられません。ソースコードモードで直してください。");
  const contents: unknown = document.contents;
  if (contents !== null && !isMap(contents)) throw new Error("文書の先頭のプロパティが「名前: 値」の形でないため、画像の揃えを変えられません。");
  const before = imageAlignmentInDocument(document);
  const after = changeImageAlignment(before, target, align);
  writeImageAlignment(document, after);
  const yaml = isMap(document.contents) && document.contents.items.length === 0 ? "" : document.toString({ lineWidth: 0 }).replace(/\n+$/u, "").replace(/\n/gu, lineEnding);
  if (scan.kind === "none") {
    if (yaml.length === 0) return null;
    const start = source.startsWith("\uFEFF") ? 1 : 0;
    return { start, end: start, replacement: `---${lineEnding}${yaml}${lineEnding}---${lineEnding}${lineEnding}` };
  }
  const { yamlStart, yamlEnd } = scan.boundary;
  const replacement = yaml.length === 0 ? "" : `${yaml}${lineEnding}`;
  if (source.slice(yamlStart, yamlEnd) === replacement) return null;
  return { start: yamlStart, end: yamlEnd, replacement };
}

/** Whether a paragraph is nothing but images (and spaces): only such a paragraph is placed by the alignment. */
export function imageOnlyTargets(paragraph: string, references: readonly { readonly from: number; readonly to: number; readonly target: string }[]): readonly string[] | null {
  if (references.length === 0) return null;
  let rest = "";
  let cursor = 0;
  for (const reference of references) {
    rest += paragraph.slice(cursor, reference.from);
    cursor = reference.to;
  }
  rest += paragraph.slice(cursor);
  return rest.trim().length === 0 ? references.map((reference) => reference.target) : null;
}

/** One edit that turns `before` into `after` (common prefix and suffix kept), or null when they are equal. */
export function singleSourceEdit(before: string, after: string): ImageAlignEdit | null {
  if (before === after) return null;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) { beforeEnd -= 1; afterEnd -= 1; }
  return { start, end: beforeEnd, replacement: after.slice(start, afterEnd) };
}
