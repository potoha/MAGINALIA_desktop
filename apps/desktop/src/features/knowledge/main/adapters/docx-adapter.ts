/**
 * DOCX adapter (0.2.4, #48, KNW-04). Reads the package with fflate and the parts with a small XML reader:
 * headings (by style name or outline level), paragraphs, list items, tables and embedded images (copied as assets
 * with their alt text). Deleted revisions are skipped; inserted revisions are kept. Footnotes, comments, headers
 * and text boxes are not imported yet and are reported as an issue when present.
 */
import { unzipSync } from "fflate";
import { UNKNOWN, type AdapterOutput } from "../../shared/normalized-document";
import { DocumentBuilder, cleanText } from "./builder";
import { XmlParseError, childElements, descendants, firstDescendant, parseXml, type XmlElement } from "./xml-lite";

const MAX_DOCX_ENTRY_BYTES = 200 * 1024 * 1024;
const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff"
};

export class DocxReadError extends Error {}

function text(bytes: Uint8Array | undefined): string | undefined {
  return bytes === undefined ? undefined : new TextDecoder("utf-8").decode(bytes);
}

interface DocxContext {
  readonly styleNames: ReadonlyMap<string, { name: string; outline: number | null }>;
  readonly relationships: ReadonlyMap<string, string>;
  readonly files: Readonly<Record<string, Uint8Array>>;
  readonly builder: DocumentBuilder;
  readonly assetNames: Map<string, string>;
}

/** Visible text of a run container, in order. `w:del` content is skipped. */
function runText(element: XmlElement): string {
  let out = "";
  for (const child of element.children) {
    if (typeof child === "string") continue;
    switch (child.name) {
      case "w:t": out += child.children.filter((part): part is string => typeof part === "string").join(""); break;
      case "w:tab": out += "\t"; break;
      case "w:br": case "w:cr": out += "\n"; break;
      case "w:noBreakHyphen": out += "-"; break;
      case "w:del": case "w:delText": case "w:instrText": case "w:fldData": break;
      case "w:drawing": case "w:pict": case "w:object": break;
      default: out += runText(child);
    }
  }
  return out;
}

function headingLevel(paragraph: XmlElement, context: DocxContext): number | null {
  const properties = childElements(paragraph, "w:pPr")[0];
  if (properties !== undefined) {
    const outline = childElements(properties, "w:outlineLvl")[0]?.attributes["w:val"];
    if (outline !== undefined && /^[0-8]$/u.test(outline)) return Math.min(6, Number(outline) + 1);
    const styleId = childElements(properties, "w:pStyle")[0]?.attributes["w:val"];
    if (styleId !== undefined) {
      const style = context.styleNames.get(styleId);
      const name = (style?.name ?? styleId).toLowerCase();
      if (name === "title") return 1;
      const match = /^(?:heading|見出し)\s*(\d)$/u.exec(name);
      if (match !== null) return Math.min(6, Number(match[1]));
      if (style?.outline !== null && style?.outline !== undefined) return Math.min(6, style.outline + 1);
    }
  }
  return null;
}

function isListItem(paragraph: XmlElement): boolean {
  const properties = childElements(paragraph, "w:pPr")[0];
  return properties !== undefined && childElements(properties, "w:numPr").length > 0;
}

function images(paragraph: XmlElement, context: DocxContext): void {
  for (const drawing of [...descendants(paragraph, "w:drawing"), ...descendants(paragraph, "w:pict")]) {
    const blip = firstDescendant(drawing, "a:blip") ?? firstDescendant(drawing, "v:imagedata");
    const relationId = blip?.attributes["r:embed"] ?? blip?.attributes["r:id"];
    const docPr = firstDescendant(drawing, "wp:docPr");
    const caption = cleanText(docPr?.attributes.descr ?? docPr?.attributes.title ?? "");
    const target = relationId === undefined ? undefined : context.relationships.get(relationId);
    const path = target === undefined ? undefined : `word/${target.replace(/^\.\//u, "").replace(/^\/word\//u, "")}`;
    const bytes = path === undefined ? undefined : context.files[path];
    const extension = path?.split(".").at(-1)?.toLowerCase() ?? "";
    const mediaType = IMAGE_TYPES[extension];
    if (bytes === undefined || mediaType === undefined) {
      const figure = context.builder.figure(UNKNOWN, caption.length > 0 ? caption : UNKNOWN);
      context.builder.issue({ code: "image-not-imported", message: "読み取れない形式または外部リンクの画像があったため、位置だけを記録しました。", locator: figure.locator });
      continue;
    }
    let name = context.assetNames.get(path!);
    if (name === undefined) {
      name = `image-${context.assetNames.size + 1}.${extension === "jpeg" ? "jpg" : extension}`;
      context.assetNames.set(path!, name);
      context.builder.assets.push({ name, mediaType, bytes });
    }
    context.builder.figure(`assets/${name}`, caption.length > 0 ? caption : UNKNOWN);
  }
}

function paragraph(element: XmlElement, context: DocxContext): void {
  images(element, context);
  const value = cleanText(runText(element));
  if (value.length === 0) return;
  const level = headingLevel(element, context);
  if (level !== null) context.builder.segment("heading", value, { level });
  else context.builder.segment(isListItem(element) ? "list-item" : "paragraph", value);
}

function table(element: XmlElement, context: DocxContext): void {
  const rows: string[][] = [];
  for (const row of childElements(element, "w:tr")) {
    const cells: string[] = [];
    for (const cell of childElements(row, "w:tc")) {
      const parts = descendants(cell, "w:p").map((p) => cleanText(runText(p))).filter((part) => part.length > 0);
      cells.push(parts.join("\n"));
      for (const p of descendants(cell, "w:p")) images(p, context);
    }
    rows.push(cells);
  }
  if (rows.length > 0) context.builder.table(rows);
}

function body(element: XmlElement, context: DocxContext): void {
  for (const child of childElements(element)) {
    if (child.name === "w:p") paragraph(child, context);
    else if (child.name === "w:tbl") table(child, context);
    else if (child.name === "w:sdt") {
      const content = childElements(child, "w:sdtContent")[0];
      if (content !== undefined) body(content, context);
    } else if (child.name === "w:customXml" || child.name === "w:ins" || child.name === "w:smartTag") body(child, context);
  }
}

export function adaptDocx(bytes: Uint8Array): AdapterOutput {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (file) => file.originalSize <= MAX_DOCX_ENTRY_BYTES });
  } catch {
    throw new DocxReadError("DOCX として開けませんでした（ZIP が壊れているか、DOCX ではありません）。");
  }
  const documentXml = text(files["word/document.xml"]);
  if (documentXml === undefined) throw new DocxReadError("DOCX の本文（word/document.xml）が見つかりませんでした。");
  const builder = new DocumentBuilder();
  const styleNames = new Map<string, { name: string; outline: number | null }>();
  const relationships = new Map<string, string>();
  try {
    const styles = text(files["word/styles.xml"]);
    if (styles !== undefined) {
      for (const style of descendants(parseXml(styles), "w:style")) {
        const id = style.attributes["w:styleId"];
        const name = childElements(style, "w:name")[0]?.attributes["w:val"];
        const outlineValue = firstDescendant(style, "w:outlineLvl")?.attributes["w:val"];
        if (id !== undefined && name !== undefined) styleNames.set(id, { name, outline: outlineValue !== undefined && /^[0-8]$/u.test(outlineValue) ? Number(outlineValue) : null });
      }
    }
    const rels = text(files["word/_rels/document.xml.rels"]);
    if (rels !== undefined) {
      for (const relation of descendants(parseXml(rels), "Relationship")) {
        if (relation.attributes.TargetMode === "External") continue;
        const id = relation.attributes.Id;
        const target = relation.attributes.Target;
        if (id !== undefined && target !== undefined) relationships.set(id, target);
      }
    }
  } catch {
    builder.issue({ code: "malformed-content", message: "DOCX のスタイルまたは関連付けの情報が読めなかったため、見出しや画像の一部を判定できませんでした。" });
  }
  let root: XmlElement;
  try {
    root = parseXml(documentXml);
  } catch (error) {
    throw new DocxReadError(`DOCX の本文を読めませんでした${error instanceof XmlParseError ? `（${error.message}）` : ""}。`);
  }
  const bodyElement = childElements(root, "w:body")[0];
  if (bodyElement === undefined) throw new DocxReadError("DOCX の本文（w:body）が見つかりませんでした。");
  body(bodyElement, { styleNames, relationships, files, builder, assetNames: new Map() });
  const skipped = ["word/footnotes.xml", "word/endnotes.xml", "word/comments.xml"].filter((part) => {
    const xml = text(files[part]);
    return xml !== undefined && /<w:(?:footnote|endnote|comment)\b(?![^>]*w:type="(?:separator|continuationSeparator)")/u.test(xml);
  });
  if (skipped.length > 0) builder.issue({ code: "unsupported-content", message: "脚注・文末脚注・コメントは、まだ取り込んでいません。" });
  if (descendants(bodyElement, "w:txbxContent").length > 0) builder.issue({ code: "unsupported-content", message: "テキストボックスの中の文字は、まだ取り込んでいません。" });
  let title: string | typeof UNKNOWN = UNKNOWN;
  const core = text(files["docProps/core.xml"]);
  if (core !== undefined) {
    try {
      const value = cleanText(firstDescendant(parseXml(core), "dc:title")?.children.filter((part): part is string => typeof part === "string").join("") ?? "");
      if (value.length > 0) title = value;
    } catch { /* title stays unknown */ }
  }
  if (title === UNKNOWN) {
    const firstHeading = builder.segments.find((segment) => segment.kind === "heading");
    if (firstHeading !== undefined) title = firstHeading.text;
  }
  return { title, pageCount: UNKNOWN, segments: builder.segments, figures: builder.figures, tables: builder.tables, assets: builder.assets, issues: builder.issues };
}
