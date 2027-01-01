import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { numberExportHeadings } from "./features/chapter-outline/shared/export-numbering";
import { startsWithNoIndent, stripNoIndent } from "./features/paragraph-indent/shared/no-indent";
import { findMediaReferences, splitAltSize, splitWikiMedia, type MediaSize } from "./features/image-size/shared/media-size";
import { imageAlignFor, imageOnlyTargets, NO_IMAGE_ALIGNMENT, readImageAlignment, type ImageAlign, type ImageAlignment } from "./features/image-size/shared/image-align";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Metadata } from "sharp";
import { sharp } from "./lazy-modules";

import { commitStagedArtifact } from "./export-artifact-transaction";
import type { ExportPresentationSettings, ExportPaperSize } from "./export-presentation-settings";
import { CELL_BREAK_NOTATION, parseMarkdownInlines, safeExternalHref, type MarkdownInline } from "./renderer/markdown-inline";
import { parseMarkdownHeading, parseMarkdownListItem, quoteParagraphs } from "./renderer/markdown-structure";
import { collectNotes, fillNoteCalls } from "./features/special-syntax/shared/note-section";
import { prepareSpecialSyntaxForPandoc } from "./features/special-syntax/shared/special-syntax";
import type { ExportDocumentBlock, ExportDocumentModel } from "./renderer/export-document-model";
import { serializeExportDocumentModel } from "./renderer/export-document-model";
import {
  assertExportImagesResolved,
  collectExportImageReferences,
  type ExportImageAsset,
  type ExportImageAssets
} from "./export-project-images";

const PAGE_DIMENSIONS_MM: Readonly<Record<ExportPaperSize, readonly [number, number]>> = Object.freeze({
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  // These are JIS B-series dimensions, not ISO B-series dimensions.
  B3: [364, 515],
  B4: [257, 364],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
});

const MAIN_DOCUMENT_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const MAX_DOCX_BYTES = 256 * 1024 * 1024;
const HTML_MEDIA_RESOURCE_TAG = /<\s*\/?\s*(?:img|video|audio|source|track|object|embed|iframe|svg|image|picture|link)\b/iu;
const CSS_RESOURCE_URL = /\burl\s*\(/iu;
const HTML_RESOURCE_ATTRIBUTE = /<[^>]+\b(?:href|src|srcset|poster|data|background|action|formaction)\s*=/iu;
const MARKDOWN_REFERENCE_LINK = /(?<!!)\[[^\]]+\]\s*\[[^\]]*\]/u;

function xml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&apos;");
}

function xmlText(value: string): string {
  const normalized = value.replace(/[\r\n\t]+/gu, " ");
  for (const character of normalized) {
    const codePoint = character.codePointAt(0)!;
    if (!(codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff))) {
      throw new Error("DOCX header text contains a character that OOXML cannot represent.");
    }
  }
  return xml(normalized);
}

function twips(mm: number): number {
  return Math.round(mm * 1440 / 25.4);
}

function sectionPageSettings(settings: ExportPresentationSettings): { readonly width: number; readonly height: number } {
  const [short, long] = PAGE_DIMENSIONS_MM[settings.paperSize];
  const [widthMm, heightMm] = settings.orientation === "portrait" ? [short, long] : [long, short];
  return { width: twips(widthMm), height: twips(heightMm) };
}

function styleWithIndent(styleXml: string, styleId: string, firstLineChars: string | null): string {
  const stylePattern = new RegExp(`<w:style\\b(?=[^>]*\\bw:styleId="${styleId}")[^>]*>[\\s\\S]*?<\\/w:style>`, "u");
  const match = stylePattern.exec(styleXml);
  if (match === null) throw new Error(`Pandoc reference template is missing the ${styleId} paragraph style.`);
  const indent = firstLineChars === null ? null : `<w:ind w:firstLineChars="${firstLineChars}"/>`;
  let updatedStyle = match[0].replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u, (pPr) => {
    const existing = /<w:ind\b[^>]*\/>/u.exec(pPr)?.[0];
    if (existing === undefined) return indent === null ? pPr : pPr.replace("</w:pPr>", `${indent}</w:pPr>`);
    const otherAttributes = existing
      .replace(/\s+w:(?:firstLine|firstLineChars|hanging|hangingChars)="[^"]*"/gu, "")
      .replace(/^<w:ind\b/u, "")
      .replace(/\s*\/>$/u, "");
    const replacement = indent !== null
      ? `<w:ind${otherAttributes} w:firstLineChars="${firstLineChars}"/>`
      : otherAttributes.trim().length === 0 ? "" : `<w:ind${otherAttributes}/>`;
    return pPr.replace(existing, replacement);
  });
  if (indent !== null && !/<w:pPr\b/u.test(updatedStyle)) {
    const pPr = `<w:pPr>${indent}</w:pPr>`;
    updatedStyle = updatedStyle.replace(/<w:rPr\b/u, `${pPr}<w:rPr`);
    if (!/<w:pPr\b/u.test(updatedStyle)) updatedStyle = updatedStyle.replace("</w:style>", `${pPr}</w:style>`);
  }
  return styleXml.replace(match[0], updatedStyle);
}

function styleWithJustification(styleXml: string, styleId: string, jc: string): string {
  const stylePattern = new RegExp(`<w:style\\b(?=[^>]*\\bw:styleId="${styleId}")[^>]*>[\\s\\S]*?<\\/w:style>`, "u");
  const match = stylePattern.exec(styleXml);
  if (match === null) return styleXml;
  const updated = match[0].replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u, (pPr) => {
    const withoutJc = pPr.replace(/<w:jc\b[^>]*\/>/gu, "");
    return withoutJc.replace("</w:pPr>", `<w:jc w:val="${jc}"/></w:pPr>`);
  });
  return styleXml.replace(match[0], updated);
}

/** A custom paragraph style based on Body Text, unless the template already has it. */
function withParagraphStyle(stylesXml: string, styleId: string, name: string): string {
  if (stylesXml.includes(`w:styleId="${styleId}"`)) return stylesXml;
  return stylesXml.replace("</w:styles>", `<w:style w:type="paragraph" w:customStyle="1" w:styleId="${styleId}"><w:name w:val="${name}"/><w:basedOn w:val="BodyText"/><w:qFormat/></w:style></w:styles>`);
}

function setParagraphIndent(stylesXml: string, enabled: boolean): string {
  // Pandoc emits ordinary Markdown prose as BodyText/FirstParagraph. Compact
  // is used for list and table content and must not inherit body indentation.
  let result = styleWithIndent(stylesXml, "BodyText", enabled ? "100" : null);
  result = styleWithIndent(result, "FirstParagraph", enabled ? "100" : null);
  result = styleWithIndent(result, "Compact", "0");
  // EDT-15: Pandoc adds "No Indent" only to its output, too late for this tweak; it reuses a style of that name.
  result = styleWithIndent(withParagraphStyle(result, "NoIndent", "No Indent"), "NoIndent", "0");
  // EDT-16: likewise the image alignment styles: no first-line indent, and the paragraph aligned.
  for (const style of Object.values(DOCX_IMAGE_ALIGN_STYLES)) {
    result = styleWithJustification(styleWithIndent(withParagraphStyle(result, style.id, style.name), style.id, "0"), style.id, style.jc);
  }
  return result;
}

/** Word character styles that Pandoc finds by name: 傍点 as Word's own 傍点 (#174), the 注1 of a collected note (SYN-12) and the caption of an aligned image (EDT-16). */
function withCharacterStyles(stylesXml: string): string {
  const style = (id: string, name: string, format: string): string => stylesXml.includes(`w:styleId="${id}"`) ? ""
    : `<w:style w:type="character" w:customStyle="1" w:styleId="${id}"><w:name w:val="${name}"/><w:rPr>${format}</w:rPr></w:style>`;
  return stylesXml.replace("</w:styles>", `${style("Bouten", "Bouten", '<w:em w:val="dot"/>')}${style("NoteCall", "Note Call", '<w:vertAlign w:val="superscript"/>')}${style("ImageCaptionText", "Image Caption Text", "<w:i/>")}</w:styles>`);
}

function headerParagraph(settings: ExportPresentationSettings): string | null {
  const { left, center, right } = settings.header;
  if (left.length === 0 && center.length === 0 && right.length === 0) return null;
  const { width } = sectionPageSettings(settings);
  const usableWidth = width - twips(16) * 2;
  const runs: string[] = [];
  if (left.length > 0) runs.push(`<w:r><w:t xml:space="preserve">${xmlText(left)}</w:t></w:r>`);
  if (center.length > 0 || right.length > 0) {
    runs.push('<w:r><w:tab/></w:r>');
    if (center.length > 0) runs.push(`<w:r><w:t xml:space="preserve">${xmlText(center)}</w:t></w:r>`);
  }
  if (right.length > 0) {
    runs.push('<w:r><w:tab/></w:r>');
    runs.push(`<w:r><w:t xml:space="preserve">${xmlText(right)}</w:t></w:r>`);
  }
  const tabs = `<w:tabs><w:tab w:val="center" w:pos="${Math.round(usableWidth / 2)}"/><w:tab w:val="right" w:pos="${usableWidth}"/></w:tabs>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr>${tabs}</w:pPr>${runs.join("")}</w:p></w:hdr>`;
}

function footerXml(): string {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
}

function addContentTypeOverride(contentTypes: string, partName: string, contentType: string): string {
  if (contentTypes.includes(`PartName="${partName}"`)) return contentTypes;
  return contentTypes.replace("</Types>", `<Override PartName="${partName}" ContentType="${contentType}"/></Types>`);
}

function addRelationship(rels: string, id: string, type: string, target: string): string {
  if (rels.includes(`Id="${id}"`)) return rels;
  return rels.replace("</Relationships>", `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`);
}

function setSectionProperties(documentXml: string, settings: ExportPresentationSettings): string {
  // Older Pandoc reference templates (3.1.x) carry an empty `<w:sectPr />`.
  const section = /<w:sectPr\b[^>]*\/>|<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/u.exec(documentXml);
  if (section === null) throw new Error("Pandoc reference template has no document section properties.");
  const { width, height } = sectionPageSettings(settings);
  const margins = {
    top: twips(18), right: twips(16), bottom: twips(20), left: twips(16), header: twips(10), footer: twips(10), gutter: 0
  };
  let sectionXml = section[0]
    .replace(/^<w:sectPr\b([^>]*?)\s*\/>$/u, "<w:sectPr$1></w:sectPr>")
    .replace(/<w:headerReference\b[^>]*\/>/gu, "")
    .replace(/<w:footerReference\b[^>]*\/>/gu, "")
    .replace(/<w:pgSz\b[^>]*\/>/gu, "")
    .replace(/<w:pgMar\b[^>]*\/>/gu, "");
  const refs = [
    headerParagraph(settings) === null ? "" : '<w:headerReference w:type="default" r:id="rIdMaginaliaHeader"/>',
    settings.pageNumber ? '<w:footerReference w:type="default" r:id="rIdMaginaliaFooter"/>' : ""
  ].join("");
  const pageSize = `<w:pgSz w:w="${width}" w:h="${height}"${settings.orientation === "landscape" ? ' w:orient="landscape"' : ""}/>`;
  const pageMargins = `<w:pgMar w:top="${margins.top}" w:right="${margins.right}" w:bottom="${margins.bottom}" w:left="${margins.left}" w:header="${margins.header}" w:footer="${margins.footer}" w:gutter="${margins.gutter}"/>`;
  // SectPr schema order places header/footer references before page geometry.
  sectionXml = sectionXml.replace(/(<w:sectPr\b[^>]*>)/u, `$1${refs}${pageSize}${pageMargins}`);
  return documentXml.replace(section[0], sectionXml);
}

function withPresentationSettings(referenceDocx: Uint8Array, settings: ExportPresentationSettings): Uint8Array {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(referenceDocx); }
  catch { throw new Error("Pandoc produced an invalid reference DOCX template."); }
  const getXml = (name: string): string => {
    const entry = files[name];
    if (entry === undefined) throw new Error(`Pandoc reference template is missing ${name}.`);
    return strFromU8(entry);
  };

  files["word/styles.xml"] = strToU8(withCharacterStyles(setParagraphIndent(getXml("word/styles.xml"), settings.paragraphIndent)));
  files["word/document.xml"] = strToU8(setSectionProperties(getXml("word/document.xml"), settings));

  let contentTypes = getXml("[Content_Types].xml");
  let documentRels = getXml("word/_rels/document.xml.rels");
  const header = headerParagraph(settings);
  if (header !== null) {
    files["word/header1.xml"] = strToU8(header);
    contentTypes = addContentTypeOverride(contentTypes, "/word/header1.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml");
    documentRels = addRelationship(documentRels, "rIdMaginaliaHeader", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header", "header1.xml");
  }
  if (settings.pageNumber) {
    files["word/footer1.xml"] = strToU8(footerXml());
    contentTypes = addContentTypeOverride(contentTypes, "/word/footer1.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml");
    documentRels = addRelationship(documentRels, "rIdMaginaliaFooter", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer", "footer1.xml");
  }
  files["[Content_Types].xml"] = strToU8(contentTypes);
  files["word/_rels/document.xml.rels"] = strToU8(documentRels);
  return zipSync(files, { level: 6 });
}

function assertTextHasNoUnresolvedResources(value: string): void {
  if (/!\[/u.test(value)
    || HTML_MEDIA_RESOURCE_TAG.test(value)
    || HTML_RESOURCE_ATTRIBUTE.test(value)
    || CSS_RESOURCE_URL.test(value)
    || MARKDOWN_REFERENCE_LINK.test(value)) {
    throw new Error("DOCX export cannot resolve Markdown/HTML media/resources or unsupported reference links.");
  }
  if (/\[\[[^\]]*\]\]/u.test(value)) throw new Error("DOCX export contains an unresolved internal link.");
  for (const match of value.matchAll(/(?<!!)(\[[^\]]+\])\(([^)\s]+)\)/gu)) {
    if (safeExternalHref(match[2] ?? "") === null) throw new Error("DOCX export contains an unresolved or unsafe link.");
  }
}

function assertInlineExportable(value: string, images: ExportImageAssets): void {
  const visit = (nodes: readonly MarkdownInline[]): void => {
    let textRun = "";
    const flushTextRun = (): void => {
      if (textRun.length === 0) return;
      assertTextHasNoUnresolvedResources(textRun);
      textRun = "";
    };
    for (const node of nodes) {
      if (node.kind === "text") {
        textRun += node.escaped === true ? `\\${node.text}` : node.text;
        if (node.text.includes("maginalia:synced-block") || node.text.includes("maginalia:quote-ref")) {
          throw new Error("DOCX export contains an unresolved MAGINALIA marker.");
        }
        continue;
      }
      flushTextRun();
      if (node.kind === "local-media") {
        if (!images.has(node.target)) throw new Error(`Project内の画像「${node.target}」を確認できないため、書き出せませんでした。`);
        continue;
      }
      if (node.kind === "internal-link") throw new Error("DOCX export contains an unresolved internal link.");
      if (node.kind === "quote-ref") throw new Error("DOCX export contains an unresolved quotation marker.");
      if (node.kind === "link" || node.kind === "strong" || node.kind === "emphasis") {
        visit(node.kind === "link" ? node.label : node.children);
      }
    }
    flushTextRun();
  };
  visit(parseMarkdownInlines(value));
}

function assertBlockExportable(block: ExportDocumentBlock, images: ExportImageAssets): void {
  if (block.kind === "metadata" || block.kind === "raw" || block.kind === "code" || block.kind === "rule") return;
  if (block.kind === "table") {
    if (block.table === undefined) throw new Error("DOCX export received a table block without its Export Document Model projection.");
    for (const cell of block.table.header) assertInlineExportable(cell, images);
    for (const row of block.table.rows) for (const cell of row) assertInlineExportable(cell, images);
    return;
  }
  let text = block.markdown.replace(/\r?\n$/u, "");
  if (block.kind === "heading") {
    text = parseMarkdownHeading(text)?.content ?? text;
  } else if (block.kind === "blockquote") {
    for (const paragraph of quoteParagraphs(text.split(/\r?\n/gu))) assertInlineExportable(paragraph, images);
    return;
  } else if (block.kind === "list") {
    for (const line of text.split(/\r?\n/gu)) assertInlineExportable(parseMarkdownListItem(line)?.content ?? line, images);
    return;
  }
  assertInlineExportable(text, images);
}

function validateModel(model: ExportDocumentModel, images: ExportImageAssets): string {
  if (model.kind !== "export-document" || model.version !== 1 || !Array.isArray(model.blocks)) {
    throw new Error("DOCX export received an invalid Export Document Model.");
  }
  assertExportImagesResolved(model, images);
  for (const block of model.blocks) assertBlockExportable(block, images);
  return serializeExportDocumentModel(model);
}

export interface DocxImageResource {
  readonly relativePath: string;
  readonly widthInches: number;
  /** Line length (the text width) and the largest width that still fits the page height, for sized images (EDT-14). */
  readonly lineWidthInches: number;
  readonly fitWidthInches: number;
}

/** Width of one occurrence: a percentage is of the line length, px are 96 per inch; never wider than the page allows. */
export function docxImageWidth(resource: DocxImageResource, size: MediaSize | null): number {
  if (size === null) return resource.widthInches;
  const wanted = size.kind === "percent" ? resource.lineWidthInches * size.value / 100 : size.width / 96;
  return Math.max(0.05, Math.min(wanted, resource.fitWidthInches));
}

function dataUrlBytes(image: ExportImageAsset): Buffer {
  const prefix = `data:${image.mimeType};base64,`;
  if (!image.dataUrl.startsWith(prefix)) throw new Error("Project画像を安全に読み取れませんでした。画像ファイルを確認してください。");
  const encoded = image.dataUrl.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new Error("Project画像を安全に読み取れませんでした。画像ファイルを確認してください。");
  return Buffer.from(encoded, "base64");
}

function effectiveImageDimensions(width: number, height: number, orientation: number | undefined): { readonly width: number; readonly height: number } {
  return orientation !== undefined && orientation >= 5 && orientation <= 8
    ? { width: height, height: width }
    : { width, height };
}

async function materializeDocxImages(
  workspace: string,
  model: ExportDocumentModel,
  settings: ExportPresentationSettings,
  images: ExportImageAssets
): Promise<Map<string, DocxImageResource>> {
  const targets = [...new Set(collectExportImageReferences(model))];
  if (targets.length === 0) return new Map();
  const assetsDirectory = path.join(workspace, "assets");
  await mkdir(assetsDirectory, { recursive: true });
  const [shortWidth, longWidth] = PAGE_DIMENSIONS_MM[settings.paperSize];
  const [pageWidthMm, pageHeightMm] = settings.orientation === "portrait"
    ? [shortWidth, longWidth]
    : [longWidth, shortWidth];
  const maximumWidthInches = (pageWidthMm - 32) / 25.4;
  const maximumHeightInches = (pageHeightMm - 38) / 25.4;
  const resources = new Map<string, DocxImageResource>();

  for (const [index, target] of targets.entries()) {
    const image = images.get(target);
    if (image === undefined) throw new Error(`Project内の画像「${target}」を確認できないため、書き出せませんでした。`);
    const bytes = dataUrlBytes(image);
    let metadata: Metadata;
    try { metadata = await sharp()(bytes, { failOn: "error" }).metadata(); }
    catch { throw new Error(`画像「${target}」を読み取れませんでした。画像ファイルを確認してください。`); }
    if (!metadata.width || !metadata.height || metadata.width < 1 || metadata.height < 1) {
      throw new Error(`画像「${target}」の大きさを確認できませんでした。`);
    }
    const dimensions = effectiveImageDimensions(metadata.width, metadata.height, metadata.orientation);
    const nativeWidth = dimensions.width / 96;
    const nativeHeight = dimensions.height / 96;
    const widthInches = Math.max(0.05, Math.min(nativeWidth, maximumWidthInches, maximumHeightInches * dimensions.width / dimensions.height));
    let outputBytes = bytes;
    let extension = image.mimeType === "image/jpeg" ? "jpg" : image.mimeType === "image/png" ? "png" : "png";
    if (image.mimeType === "image/webp") {
      try { outputBytes = await sharp()(bytes, { failOn: "error" }).png().toBuffer(); }
      catch { throw new Error(`画像「${target}」をDOCX用に変換できませんでした。WebP画像を確認してください。`); }
    }
    const fileName = `image-${index + 1}.${extension}`;
    await writeFile(path.join(assetsDirectory, fileName), outputBytes, { flag: "wx" });
    resources.set(target, {
      relativePath: `assets/${fileName}`,
      widthInches,
      lineWidthInches: maximumWidthInches,
      fitWidthInches: Math.max(0.05, Math.min(maximumWidthInches, maximumHeightInches * dimensions.width / dimensions.height))
    });
  }
  return resources;
}

/**
 * EDT-16: an empty span after an image. Pandoc then makes no figure, so a `![[…]]` embed prints no file name.
 * It is closed in itself: a backtick run or a `<!-- -->` would pair with an unpaired one in the paragraph and swallow the image.
 */
const NO_FIGURE = "[]{.no-figure}";

function escapeMarkdownImageAlt(value: string): string {
  // A file name is plain text: a backtick, `$` or bracket in it must not pair with anything around it.
  return value.replace(/[\\`$[\]]/gu, "\\$&");
}

const BLOCK_PREFIX = /^(?:[ \t]*>)*[ \t]?/u;
const LIST_ITEM_LINE = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]/u;
const FENCE_LINE = /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(?:(`{3,})[^`]*|(~{3,}).*)$/u;

function isBlankLine(line: string): boolean {
  return line.replace(BLOCK_PREFIX, "").trim().length === 0;
}

/** The line holding `at`: [start, end), without its line break. */
function lineAt(source: string, at: number): readonly [number, number] {
  const end = source.indexOf("\n", at);
  return [source.lastIndexOf("\n", at - 1) + 1, end < 0 ? source.length : end];
}

/**
 * Where inline code opened at `at` must close, as Pandoc reads it: within its paragraph (soft line breaks included),
 * its list item, or its table. Pandoc pairs across the cells and rows of a pipe table, so they are not blocks here.
 */
function inlineBlockEnd(source: string, at: number): number {
  let [start, end] = lineAt(source, at);
  let first = source.slice(start, end);
  while (start > 0) {
    const [previousStart, previousEnd] = lineAt(source, start - 1);
    const previous = source.slice(previousStart, previousEnd);
    if (isBlankLine(previous)) break;
    first = previous;
    start = previousStart;
  }
  const body = first.replace(BLOCK_PREFIX, "");
  const inList = LIST_ITEM_LINE.test(body) || /^[ \t]/u.test(body);
  while (end < source.length) {
    const [nextStart, nextEnd] = lineAt(source, end + 1);
    const next = source.slice(nextStart, nextEnd);
    if (isBlankLine(next) || (inList && LIST_ITEM_LINE.test(next.replace(BLOCK_PREFIX, "")))) break;
    end = nextEnd;
  }
  return end;
}

/** The end of a closed fenced block starting at the line start `at`, or null. Its blank lines do not end it. */
function fencedBlockEnd(source: string, at: number): number | null {
  let [, end] = lineAt(source, at);
  const opening = FENCE_LINE.exec(source.slice(at, end).replace(/\r$/u, ""));
  if (opening === null) return null;
  const fence = opening[1] ?? opening[2]!;
  // Pandoc lets a backtick fence interrupt a paragraph, a quotation or a list item; a tilde fence needs a blank line.
  if (fence[0] === "~" && at > 0 && !isBlankLine(source.slice(...lineAt(source, at - 1)))) return null;
  const closing = new RegExp(`^(?:[ \\t]*>)*[ \\t]*${fence[0]}{${fence.length},}[ \\t\\r]*$`, "u");
  while (end < source.length) {
    const [nextStart, nextEnd] = lineAt(source, end + 1);
    end = nextEnd;
    if (closing.test(source.slice(nextStart, nextEnd))) return end;
  }
  return null;
}

/** The end of the inline code span opening at `at`: the next run of as many backticks in the same block, or null. */
function codeSpanEnd(source: string, at: number, length: number): number | null {
  const end = inlineBlockEnd(source, at);
  for (const run of source.slice(at + length, end).matchAll(/`+/gu)) {
    if (run[0].length === length) return at + length + run.index + length;
  }
  return null;
}

function rewriteInlineImages(
  source: string,
  images: ExportImageAssets,
  resources: ReadonlyMap<string, DocxImageResource>
): string {
  let output = "";
  let cursor = 0;
  while (cursor < source.length) {
    if (cursor === 0 || source[cursor - 1] === "\n") {
      const end = fencedBlockEnd(source, cursor);
      if (end !== null) {
        output += source.slice(cursor, end);
        cursor = end;
        continue;
      }
    }
    if (source[cursor] === "\\" && (source[cursor + 1] === "`" || source[cursor + 1] === "\\")) {
      output += source.slice(cursor, cursor + 2);
      cursor += 2;
      continue;
    }
    if (source[cursor] === "`") {
      let length = 1;
      while (source[cursor + length] === "`") length += 1;
      // Without a closing run, Pandoc takes one backtick as text and tries again with the rest.
      const end = codeSpanEnd(source, cursor, length) ?? cursor + 1;
      output += source.slice(cursor, end);
      cursor = end;
      continue;
    }
    if (source.startsWith("![[", cursor)) {
      const close = source.indexOf("]]", cursor + 3);
      if (close >= 0) {
        const { target, size } = splitWikiMedia(source.slice(cursor + 3, close));
        const resource = resources.get(target);
        const resolved = images.get(target);
        if (resource !== undefined && resolved !== undefined) {
          const alt = target.split("/").at(-1) ?? "image";
          output += `![${escapeMarkdownImageAlt(alt)}](${resource.relativePath}){width=${docxImageWidth(resource, size).toFixed(2)}in}${NO_FIGURE}`;
          cursor = close + 2;
          continue;
        }
      }
    }
    const imageMarkdown = /^!\[([^\]]*)\]\(([^\s)]+)\)/u.exec(source.slice(cursor));
    if (imageMarkdown !== null) {
      const target = imageMarkdown[2]!;
      const resource = resources.get(target);
      if (resource !== undefined && images.has(target)) {
        const described = splitAltSize(imageMarkdown[1] ?? "");
        output += `![${described.alt}](${resource.relativePath}){width=${docxImageWidth(resource, described.size).toFixed(2)}in}`;
        cursor += imageMarkdown[0].length;
        continue;
      }
    }
    output += source[cursor]!;
    cursor += 1;
  }
  return output;
}

/** EDT-15: a Pandoc fenced div with the "No Indent" paragraph style (made flush in styles.xml after Pandoc). */
export function noIndentDocxParagraph(markdown: string): string {
  return styledDocxParagraph(markdown, "No Indent");
}

function styledDocxParagraph(markdown: string, style: string): string {
  const eol = /\r\n/u.test(markdown) ? "\r\n" : "\n";
  const body = markdown.replace(/(?:\r?\n)+$/u, "");
  const trailing = markdown.slice(body.length);
  return `::: {custom-style="${style}"}${eol}${body}${eol}:::${trailing.length > 0 ? trailing : eol}`;
}

/** EDT-16: the Pandoc paragraph styles of aligned image paragraphs, aligned in styles.xml after Pandoc. */
export const DOCX_IMAGE_ALIGN_STYLES: Readonly<Record<ImageAlign, { readonly name: string; readonly id: string; readonly jc: string }>> = Object.freeze({
  left: { name: "Image Left", id: "ImageLeft", jc: "left" },
  center: { name: "Image Center", id: "ImageCenter", jc: "center" },
  right: { name: "Image Right", id: "ImageRight", jc: "right" }
});

/** EDT-16: an image-only paragraph with the document's (or its own) alignment gets the matching paragraph style. */
export function imageAlignDocxParagraph(markdown: string, alignment: ImageAlignment): string | null {
  const targets = imageOnlyTargets(markdown, findMediaReferences(markdown));
  if (targets === null) return null;
  const align = imageAlignFor(alignment, targets[0]!);
  return align === null ? null : styledDocxParagraph(markdown, DOCX_IMAGE_ALIGN_STYLES[align].name);
}

/** A paragraph that is one `![[…]]` embed: Pandoc's "Figure" style keeps it free of the body text indent. */
function isLoneEmbed(markdown: string): boolean {
  const references = findMediaReferences(markdown);
  return references.length === 1 && references[0]!.form === "wiki" && imageOnlyTargets(markdown, references) !== null;
}

/**
 * EDT-16: the alt text is written twice in one paragraph, so an unpaired `` ` `` or `$` would pair with its own copy
 * and swallow the image; `[` and a leading `^` break the caption span. Escapes those; closed code and math stay.
 */
function escapeRepeatedAlt(alt: string): string {
  const escaped = alt.replace(
    /\\.|(`+)(?:[^`]|(?!\1)`+)*?\1(?!`)|\$(?![\s$])(?:\\.|[^\\$])*?(?<![\s\\])\$(?!\d)|[`$[]/gu,
    (token) => (token.length === 1 ? `\\${token}` : token)
  );
  return escaped.startsWith("^") ? `\\${escaped}` : escaped;
}

/**
 * EDT-16: Pandoc turns a lone image with alt text into a figure, which drops the paragraph's style. In an aligned
 * paragraph the caption therefore follows a line break inside the same paragraph.
 */
export function captionInImageParagraph(markdown: string): string {
  return markdown.replace(
    /^(:::[^\n]*\n\s*)!\[((?:\\.|[^\\\]])*)\](\([^\s)]+\)\{[^}\n]*\})[ \t]*(?=\r?\n:::)/u,
    (whole, open: string, alt: string, target: string) => {
      if (alt.trim().length === 0) return whole;
      const caption = escapeRepeatedAlt(alt);
      return `${open}![${caption}]${target}\`<w:r><w:br/></w:r>\`{=openxml}[${caption}]{custom-style="Image Caption Text"}`;
    }
  );
}

function markdownWithDocxImages(
  model: ExportDocumentModel,
  images: ExportImageAssets,
  resources: ReadonlyMap<string, DocxImageResource>
): string {
  const metadata = model.blocks.find((block) => block.kind === "metadata");
  const alignment = metadata === undefined ? NO_IMAGE_ALIGNMENT : readImageAlignment(metadata.markdown);
  return model.blocks.map((block) => {
    if (block.kind === "metadata" || block.kind === "raw" || block.kind === "code") return block.markdown;
    // Pandoc reads `---` under front matter or beside text as something else.
    if (block.kind === "rule") return "\n***\n\n";
    if (block.kind === "note") return noIndentDocxParagraph(`注${block.noteNumber}　${rewriteInlineImages(block.markdown, images, resources)}`);
    if (block.kind === "paragraph" && !startsWithNoIndent(block.markdown)) {
      const aligned = imageAlignDocxParagraph(block.markdown, alignment);
      if (aligned !== null) return captionInImageParagraph(rewriteInlineImages(aligned, images, resources));
      if (isLoneEmbed(block.markdown)) return styledDocxParagraph(rewriteInlineImages(block.markdown, images, resources), "Figure");
    }
    if (block.kind === "paragraph" && startsWithNoIndent(block.markdown)) return noIndentDocxParagraph(rewriteInlineImages(stripNoIndent(block.markdown), images, resources));
    const written = rewriteInlineImages(block.markdown, images, resources);
    // Pandoc drops `<br>` on the way to DOCX; Word's own line break stays.
    return block.kind === "table" ? written.replace(CELL_BREAK_NOTATION, (found) => (found.startsWith("`") ? found : "`<w:r><w:br/></w:r>`{=openxml}")) : written;
  }).join("");
}

function validateDocxBytes(bytes: Uint8Array): void {
  if (bytes.byteLength < 4 || bytes.byteLength > MAX_DOCX_BYTES
    || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("Pandoc did not create a valid DOCX package.");
  }
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); }
  catch { throw new Error("Pandoc did not create a valid DOCX ZIP package."); }
  const contentTypes = entries["[Content_Types].xml"];
  const packageRels = entries["_rels/.rels"];
  const document = entries["word/document.xml"];
  const styles = entries["word/styles.xml"];
  const documentRels = entries["word/_rels/document.xml.rels"];
  if (contentTypes === undefined || packageRels === undefined || document === undefined || styles === undefined || documentRels === undefined) {
    throw new Error("DOCX package is missing required OOXML parts.");
  }
  const contentTypesXml = strFromU8(contentTypes);
  const packageRelsXml = strFromU8(packageRels);
  const documentXml = strFromU8(document);
  if (!contentTypesXml.includes(MAIN_DOCUMENT_CONTENT_TYPE)
    || !/<w:document\b/u.test(documentXml)
    || !/<w:body\b/u.test(documentXml)
    || !packageRelsXml.includes("officeDocument")
    || !/<w:styles\b/u.test(strFromU8(styles))) {
    throw new Error("Pandoc output is not a valid WordprocessingML document.");
  }
}

/** Validate a generated DOCX ZIP/OOXML artifact; exported for Electron smoke. */
export async function validateDocxArtifactFile(filePath: string): Promise<void> {
  const output = await stat(filePath);
  if (!output.isFile() || output.size > MAX_DOCX_BYTES) throw new Error("DOCX output is not a valid artifact file.");
  validateDocxBytes(await readFile(filePath));
}

async function resolvePandocExecutable(executable: string): Promise<string> {
  if (path.isAbsolute(executable)) {
    await access(executable);
    return executable;
  }
  if (executable.includes("/") || executable.includes("\\")) {
    const resolved = path.resolve(executable);
    await access(resolved);
    return resolved;
  }
  const candidates = process.platform === "win32" && path.extname(executable).length === 0
    ? [executable, `${executable}.exe`]
    : [executable];
  for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!directory) continue;
    for (const candidateName of candidates) {
      const candidate = path.join(directory, candidateName);
      try { await access(candidate); return candidate; } catch { /* Try the next PATH entry. */ }
    }
  }
  throw new Error("Pandoc was not found. Install Pandoc or configure MAGINALIA_PANDOC_BIN.");
}

async function runPandoc(executable: string, args: readonly string[], cwd: string): Promise<void> {
  const javascriptEntry = /\.(?:mjs|cjs|js)$/iu.test(executable);
  const spawnExecutable = javascriptEntry ? process.execPath : executable;
  const spawnArgs = javascriptEntry ? [executable, ...args] : [...args];
  const env = javascriptEntry ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(spawnExecutable, spawnArgs, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env,
      shell: false,
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => { stdout = (stdout + chunk.toString()).slice(-16_384); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16_384); });
    child.once("error", reject);
    child.once("close", (code) => code === 0
      ? resolve()
      : reject(new Error((stderr || stdout).trim() || `Pandoc exited with ${code ?? "unknown"}.`)));
  });
}

/** Main-process DOCX adapter. Pandoc performs all Markdown content writing. */
export async function writeDocxWithPandoc(
  outputPath: string,
  source: ExportDocumentModel,
  settings: ExportPresentationSettings,
  executable = process.env.MAGINALIA_PANDOC_BIN ?? "pandoc",
  images: ExportImageAssets = new Map()
): Promise<void> {
  validateModel(source, images);
  const model = numberExportHeadings(collectNotes(source, settings), { enabled: settings.headingNumbers, separator: settings.headingNumberSeparator });
  const resolvedExecutable = await resolvePandocExecutable(executable);
  const workspace = await mkdtemp(path.join(tmpdir(), "maginalia-pandoc-docx-"));
  const sourcePath = path.join(workspace, "resolved.md");
  const referencePath = path.join(workspace, "reference.docx");
  const referencePatchedPath = path.join(workspace, "reference-maginalia.docx");
  const stagedDocxPath = path.join(workspace, "resolved.docx");
  try {
    const resources = await materializeDocxImages(workspace, model, settings, images);
    // Notes lose their placement prefix and ruby becomes 親（るび） (#120); retreat is already stripped.
    const pandocMarkdown = fillNoteCalls(
      prepareSpecialSyntaxForPandoc(markdownWithDocxImages(model, images, resources)),
      (number) => `[注${number}]{custom-style="Note Call"}`
    );
    await writeFile(sourcePath, pandocMarkdown, "utf8");
    // Pandoc's documented reference-doc workflow supplies the styles and
    // section defaults; it remains the only Markdown-to-DOCX content writer.
    await runPandoc(resolvedExecutable, ["-o", referencePath, "--print-default-data-file", "reference.docx"], workspace);
    const reference = withPresentationSettings(await readFile(referencePath), settings);
    await writeFile(referencePatchedPath, reference);
    await runPandoc(resolvedExecutable, [
      "--from=markdown",
      "--to=docx",
      "--reference-doc", referencePatchedPath,
      "--wrap=none",
      ...(resources.size === 0 ? [] : [`--resource-path=${workspace}`]),
      "--output", stagedDocxPath,
      sourcePath
    ], workspace);
    await validateDocxArtifactFile(stagedDocxPath);
    await commitStagedArtifact(stagedDocxPath, outputPath);
  } finally {
    // Once the destination commit succeeds, temp cleanup must not turn a
    // successful export into a reported failure with a changed destination.
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
  }
}
