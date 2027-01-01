import { CELL_BREAK, inlineSourceOfCell, parseMarkdownInlines, type MarkdownInline } from "../../../renderer/markdown-inline";
import { assertExportImagesResolved, type ExportImageAssets } from "../../../export-project-images";
import { findMediaReferences, type MediaSize } from "../../image-size/shared/media-size";
import { imageAlignFor, imageOnlyTargets, NO_IMAGE_ALIGNMENT, readImageAlignment, type ImageAlignment } from "../../image-size/shared/image-align";
import { startsWithNoIndent, stripNoIndent } from "../../paragraph-indent/shared/no-indent";
import { isMarkdownFenceClosing, openingMarkdownFence, parseMarkdownHeading } from "../../../renderer/markdown-fence";
import { parseMarkdownListItem, parseTaskItem, quoteParagraphs } from "../../../renderer/markdown-structure";
import { numberExportHeadings } from "../../chapter-outline/shared/export-numbering";
import { collectNotes, fillNoteCalls } from "../../special-syntax/shared/note-section";
import { parseSpecialSyntax, rewrite } from "../../special-syntax/shared/special-syntax";
import type { ExportDocumentBlock, ExportDocumentModel, ExportDocumentTable } from "../../../renderer/export-document-model";
import { effectiveNoteFormat, EXPORT_FONT_STACKS, type ExportPresentationSettings, type ExportPaperSize } from "../../../export-presentation-settings";
import { bandNoteMark, renderBandNotes, type NoteBandSpec } from "./note-bands";

/**
 * Pure (no Node, no Electron) HTML generation shared by the PDF writer (main process) and the export preview
 * (renderer). 0.2.x: the preview must show what the PDF is made from, so both call this one function.
 */
export const PAGE_DIMENSIONS: Readonly<Record<ExportPaperSize, readonly [number, number]>> = Object.freeze({
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B3: [364, 515],
  B4: [257, 364],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
});

export function html(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function htmlText(value: string): string {
  return html(value);
}

function cssString(value: string): string {
  // CSS strings are not JSON strings. In particular, authored header text
  // must not terminate the HTML style element.
  return `"${value.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"').replace(/[\r\n]/gu, " ").replace(/</gu, "\\3c ")}"`;
}

/**
 * EDT-14 image size. A percentage is of the line length: `inline-size` resolves against the paragraph's (or column's)
 * inline size, which is the text width on horizontal pages and the column height on vertical ones. A px width stays a
 * width. The stylesheet's max-width / max-height still keep every image inside the printable area.
 */
function imageSizeStyle(size: MediaSize | undefined): string {
  if (size === undefined) return "";
  return size.kind === "percent"
    ? ` class="sized" style="inline-size: ${size.value}%; block-size: auto"`
    : ` class="sized" style="width: ${size.width}px; height: auto"`;
}

function renderInlines(nodes: readonly MarkdownInline[], images: ExportImageAssets): string {
  return nodes.map((node): string => {
    if (node.kind === "text") {
      if (/!\[\[|!\[[^\]]*\]\(/u.test(node.text)) throw new Error("PDF export cannot resolve Project media in this document.");
      if (node.text.includes("maginalia:synced-block") || node.text.includes("maginalia:quote-ref")) {
        throw new Error("PDF export contains an unresolved MAGINALIA marker.");
      }
      return html(node.text);
    }
    if (node.kind === "code") return `<code>${html(node.text)}</code>`;
    if (node.kind === "strong") return `<strong>${renderInlines(node.children, images)}</strong>`;
    if (node.kind === "emphasis") return `<em>${renderInlines(node.children, images)}</em>`;
    if (node.kind === "link") return `<a href="${html(node.href)}">${renderInlines(node.label, images)}</a>`;
    if (node.kind === "internal-link") return renderInlines(node.label, images);
    if (node.kind === "local-media") {
      const image = images.get(node.target);
      if (image === undefined) throw new Error(`Project内の画像「${node.target}」を確認できないため、書き出せませんでした。`);
      return `<img src="${html(image.dataUrl)}" alt="${html(node.alt)}"${imageSizeStyle(node.size)}>`;
    }
    throw new Error("PDF export contains an unresolved quotation marker.");
  }).join("");
}

function plainInline(value: string, images: ExportImageAssets): string {
  return renderInlines(parseMarkdownInlines(value), images);
}

const PLACEHOLDER_BASE = 0xe000;
const MARK_TAGS = { strike: "del", underline: "u", highlight: "mark" } as const;

/**
 * Inline Markdown with the special syntax (#120): ruby becomes `<ruby>` (mono ruby one `<rt>` per character),
 * notes are marked for the page typesetting (note-bands.ts). Each construct is swapped for a private-use placeholder before the
 * ordinary inline parse, so emphasis around it still pairs, and is rendered back into the escaped output.
 */
function inline(value: string, images: ExportImageAssets): string {
  const spans = parseSpecialSyntax(value).filter((span) => span.kind === "ruby" || span.kind === "note" || span.kind === "bouten" || span.kind === "mark");
  if (spans.length === 0 || /[\uE000-\uF8FF]/u.test(value)) return plainInline(value, images);
  const rendered: string[] = [];
  const source = rewrite(value, spans, (span) => {
    if (span.kind === "ruby") {
      const base = Array.from(span.base);
      const html = span.mono
        ? base.map((char, index) => `${plainInline(char, images)}<rt>${htmlText(span.ruby[index] ?? "")}</rt>`).join("")
        : `${plainInline(span.base, images)}<rt>${htmlText(span.ruby.join(""))}</rt>`;
      rendered.push(`<ruby>${html}</ruby>`);
    } else if (span.kind === "bouten") {
      rendered.push(`<em class="bouten">${inline(value.slice(span.bodyFrom, span.bodyTo), images)}</em>`);
    } else if (span.kind === "mark") {
      const tag = MARK_TAGS[span.mark];
      rendered.push(`<${tag}>${inline(value.slice(span.bodyFrom, span.bodyTo), images)}</${tag}>`);
    } else if (span.kind === "note") {
      const body = inline(value.slice(span.bodyFrom, span.bodyTo), images);
      rendered.push(bandNoteMark(span.placement === "head" ? "head" : "foot", body));
    }
    return String.fromCharCode(PLACEHOLDER_BASE + rendered.length - 1);
  });
  return plainInline(source, images).replace(/[\uE000-\uF8FF]/gu, (char) => rendered[char.charCodeAt(0) - PLACEHOLDER_BASE] ?? "");
}

const noteLabel = (number: number | string): string => `注<span class="note-number">${number}</span>`;
/** Not a link: Chromium would name its target in the PDF after the temporary file, with this computer's path in it. */
const noteCallHtml = (number: string): string => `<sup class="note-call">${noteLabel(number)}</sup>`;

const SHORT_TABLE_CELL_LENGTH = 6;

/**
 * Tables (EXP-12): on vertical pages a table inherits vertical-rl, so the Markdown rows become columns read
 * right to left (the header row is the rightmost column) without any authoring change. In both directions the
 * table is limited to the line length, every cell wraps instead of overflowing, the header repeats on each page
 * and a long table continues on the next page, so no row, column or cell is cut off.
 */
function tableHtml(table: ExportDocumentTable | undefined, images: ExportImageAssets): string {
  // Tables are parsed once while constructing ExportDocumentModel. The PDF
  // adapter consumes that typed projection and must not parse table grammar.
  if (table === undefined) throw new Error("PDF export received a table block without its Export Document Model projection.");
  // Short cells (numbers, years, codes) stay on one line so a long neighbour cannot squeeze them into
  // fragments; every other cell may wrap anywhere, which keeps the table within the line length.
  const shortCell = (cell: string): boolean => Array.from(inlineSourceOfCell(cell).trim()).length <= SHORT_TABLE_CELL_LENGTH && !/!\[/u.test(cell);
  const row = (cells: readonly string[], tag: "th" | "td"): string =>
    `<tr>${cells.map((cell) => `<${tag}${shortCell(cell) ? ' class="cell-short"' : ""}>${inline(inlineSourceOfCell(cell), images).replaceAll(CELL_BREAK, "<br>")}</${tag}>`).join("")}</tr>`;
  return `<table><thead>${row(table.header, "th")}</thead><tbody>${table.rows.map((cells) => row(cells, "td")).join("")}</tbody></table>`;
}

/** EDT-16: the alignment class of a paragraph that is nothing but images, from the document's `image-align`. */
function imageAlignClass(text: string, alignment: ImageAlignment): string {
  const targets = imageOnlyTargets(text, findMediaReferences(text));
  if (targets === null) return "";
  const align = imageAlignFor(alignment, targets[0]!);
  return align === null ? "" : ` image-block align-${align}`;
}

function blockHtml(block: ExportDocumentBlock, images: ExportImageAssets, alignment: ImageAlignment = NO_IMAGE_ALIGNMENT): string {
  if (block.kind === "metadata" || block.kind === "raw") return "";
  if (block.kind === "rule") return "<hr>";
  if (block.kind === "note") {
    return `<p class="note-item"><span class="note-label">${noteLabel(block.noteNumber!)}</span>${inline(block.markdown.replace(/\r?\n$/u, ""), images)}</p>`;
  }
  if (block.kind === "heading") {
    const line = block.markdown.replace(/\r?\n$/u, "");
    const heading = parseMarkdownHeading(line);
    return heading === null ? `<p>${inline(line, images)}</p>` : `<h${heading.level}>${inline(heading.content, images)}</h${heading.level}>`;
  }
  if (block.kind === "paragraph") {
    // EDT-15: a paragraph that starts with the no-indent marker keeps its first line flush.
    const flush = startsWithNoIndent(block.markdown);
    const text = flush ? stripNoIndent(block.markdown) : block.markdown;
    return `<p class="body-paragraph${flush ? " no-indent" : ""}${imageAlignClass(text, alignment)}">${inline(text.replace(/\r?\n$/u, "").replace(/\r?\n/gu, "\n"), images)}</p>`;
  }
  if (block.kind === "blockquote") {
    const paragraphs = quoteParagraphs(block.markdown.split(/\r?\n/gu).filter((line) => line.length > 0));
    return `<blockquote>${paragraphs.map((paragraph) => inline(paragraph, images)).join("\n")}</blockquote>`;
  }
  if (block.kind === "code") {
    const lines = block.markdown.split(/\r?\n/gu);
    const opener = openingMarkdownFence(lines[0]!.replace(/^\uFEFF/u, ""));
    const content = lines.slice(1);
    if (content.at(-1) === "") content.pop();
    if (opener !== null && content.length > 0 && isMarkdownFenceClosing(content.at(-1)!, opener)) content.pop();
    return `<pre><code>${html(content.join("\n"))}</code></pre>`;
  }
  if (block.kind === "table") {
    return tableHtml(block.table, images);
  }
  const lines = block.markdown.split(/\r?\n/gu).filter((line) => line.length > 0);
  const grouped: string[] = [];
  for (const line of lines) {
    if (parseMarkdownListItem(line) !== null || grouped.length === 0) grouped.push(line);
    else grouped[grouped.length - 1] = `${grouped[grouped.length - 1]}\n${line}`;
  }
  const items = grouped.map((entry) => {
    const firstBreak = entry.indexOf("\n");
    const firstLine = firstBreak < 0 ? entry : entry.slice(0, firstBreak);
    const rest = firstBreak < 0 ? "" : entry.slice(firstBreak);
    const item = parseMarkdownListItem(firstLine);
    const content = item === null ? entry : `${item.content}${rest}`;
    const task = item === null ? null : parseTaskItem(content);
    if (task !== null) return `<li class="task">${task.checked ? "☑" : "☐"} ${inline(task.content, images)}</li>`;
    return `<li>${inline(content, images)}</li>`;
  }).join("");
  return `<${block.ordered ? "ol" : "ul"}>${items}</${block.ordered ? "ol" : "ul"}>`;
}

export function pageSize(settings: ExportPresentationSettings): string {
  const [short, long] = PAGE_DIMENSIONS[settings.paperSize];
  return settings.orientation === "portrait" ? `${short}mm ${long}mm` : `${long}mm ${short}mm`;
}

/** Convert the format-neutral model into Vivliostyle input HTML. */
export function renderExportDocumentHtml(
  source: ExportDocumentModel,
  settings: ExportPresentationSettings,
  images: ExportImageAssets = new Map()
): string {
  const model = numberExportHeadings(collectNotes(source, settings), { enabled: settings.headingNumbers, separator: settings.headingNumberSeparator });
  assertExportImagesResolved(model, images);
  const header = settings.header;
  const headerCss = [
    `@top-left { content: ${cssString(header.left)}; }`,
    `@top-center { content: ${cssString(header.center)}; }`,
    `@top-right { content: ${cssString(header.right)}; }`,
    settings.pageNumber ? `@bottom-center { content: counter(page); }` : ""
  ].join("\n");
  const metadata = model.blocks.find((block) => block.kind === "metadata");
  const alignment = metadata === undefined ? NO_IMAGE_ALIGNMENT : readImageAlignment(metadata.markdown);
  const blocks = fillNoteCalls(model.blocks.map((block) => blockHtml(block, images, alignment)).join("\n"), noteCallHtml);
  const [shortHeight, longHeight] = PAGE_DIMENSIONS[settings.paperSize];
  const pageHeight = settings.orientation === "portrait" ? longHeight : shortHeight;
  const { margins } = settings;
  const printableImageHeight = Math.max(50, pageHeight - margins.top - margins.bottom);
  const pageWidth = settings.orientation === "portrait" ? shortHeight : longHeight;
  const printableImageWidth = Math.max(50, pageWidth - margins.left - margins.right);
  const bodyFont = EXPORT_FONT_STACKS[settings.bodyFont];
  const headingFont = EXPORT_FONT_STACKS[settings.headingFont];
  const vertical = settings.writingMode === "vertical";
  const notes = effectiveNoteFormat(settings);
  const textHeight = pageHeight - margins.top - margins.bottom;
  const bands: NoteBandSpec = {
    vertical,
    columns: settings.columns,
    margins,
    width: pageWidth - margins.left - margins.right,
    height: textHeight,
    head: { max: textHeight * notes.headShare / 100, fontSize: notes.headFontSize },
    foot: { max: textHeight * notes.footShare / 100, fontSize: notes.footFontSize },
    rule: notes.rule
  };
  // Horizontal 脚注 are the engine's own footnotes; everything else at the edge of a page is set in a band.
  const { body, attributes, style: bandStyle } = renderBandNotes(blocks, bands, bodyFont);
  const footnoteArea = settings.noteFormat ? `max-height: ${bands.foot.max}mm;` : "";
  // Running headers and page numbers stay horizontal, also on vertical pages.
  const marginBox = `font-family: ${bodyFont}; font-size: 9pt; writing-mode: horizontal-tb;`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">${bandStyle}<style>
@page { size: ${pageSize(settings)}; margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; ${headerCss} }
@page { @top-left { ${marginBox} } @top-center { ${marginBox} } @top-right { ${marginBox} } @bottom-center { ${marginBox} } }
${footnoteArea === "" ? "" : `@page { @footnote { ${footnoteArea} } }\n`}${notes.rule ? "" : "@footnote ::before { border-block-start-width: 0; border-block-start-style: none; }\n"}html { font-family: ${bodyFont}; font-size: ${settings.fontSize}pt;${vertical ? " writing-mode: vertical-rl; text-orientation: mixed;" : ""} }
body { color: #111; line-height: ${settings.lineHeight}; margin: 0;${settings.columns > 1 ? ` column-count: ${settings.columns}; column-gap: 2em;` : ""} }
p { margin: 0 0 0.5em; }
.body-paragraph { white-space: pre-wrap; ${settings.paragraphIndent ? "text-indent: 1em;" : ""} }
.body-paragraph.no-indent { text-indent: 0; }
.image-block { text-indent: 0; }
.image-block.align-left { text-align: start; }
.image-block.align-center { text-align: center; }
.image-block.align-right { text-align: end; }
h1, h2, h3, h4, h5, h6 { font-family: ${headingFont}; line-height: 1.4; break-after: avoid; }
h1 { font-size: 1.6em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4, h5, h6 { font-size: 1em; }
blockquote { margin-block: 1em; margin-inline: 2em; border-inline-start: 0.2em solid #888; padding-inline-start: 1em; }
hr { border: 0; border-block-start: 1px solid #888; block-size: 0; margin-block: 1em; margin-inline: 0; }
.task { list-style: none; }
mark { background: #fff2a8; color: inherit; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
u { text-decoration: underline;${vertical ? " text-underline-position: right;" : ""} }
pre { white-space: pre-wrap; font-family: monospace; font-size: 0.9em; line-height: 1.5; background: #f5f5f5; padding: 0.7em; }
table { border-collapse: collapse; inline-size: 100%; max-inline-size: 100%; table-layout: auto; line-height: 1.5; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #888; padding: 0.25em 0.5em; vertical-align: top; overflow-wrap: anywhere; word-break: normal; line-break: strict; }
th { background: #eee; }
.cell-short { white-space: nowrap; overflow-wrap: normal; }
td img, th img { max-inline-size: 100%; }
.footnote { float: footnote; font-size: ${notes.footFontSize}pt; line-height: 1.5; text-indent: 0; }
.note-call { font-size: 0.65em; font-style: normal; font-weight: normal; line-height: 0; white-space: nowrap; text-emphasis: none; }
.note-item { font-size: 0.9em; margin-block: 0 0.3em; margin-inline: 0; padding-inline-start: 3em; text-indent: -3em; white-space: pre-wrap; }
.note-label { display: inline-block; min-inline-size: 3em; text-indent: 0; }
${vertical ? ".note-number { text-combine-upright: all; }\n" : ""}ruby rt { font-size: 0.5em; }
.bouten { font-style: normal; text-emphasis: filled ${vertical ? "sesame" : "dot"}; }
${vertical ? "pre { writing-mode: horizontal-tb; }\nem { font-style: normal; text-emphasis: filled sesame; }\n" : ""}img { max-width: 100%; max-height: ${printableImageHeight}mm; width: auto; height: auto; object-fit: contain; vertical-align: middle; break-inside: avoid; }
${vertical ? `img.sized { max-width: ${printableImageWidth}mm; }\n` : ""}
</style></head><body${attributes}>${body}</body></html>`;
}
