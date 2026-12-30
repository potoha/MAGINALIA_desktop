/** The chapter numbers in the printed document (PDF, preview, print view, DOCX): the heading blocks are rewritten. */
import type { ExportDocumentModel } from "../../../renderer/export-document-model";
import { parseMarkdownHeading } from "../../../renderer/markdown-fence";
import { headingNumbers, parseHeadingMark, type HeadingNumberOptions } from "./numbering";

export function numberExportHeadings(model: ExportDocumentModel, options: HeadingNumberOptions): ExportDocumentModel {
  const headings = model.blocks.flatMap((block, index) => {
    if (block.kind !== "heading") return [];
    const line = block.markdown.replace(/^\uFEFF/u, "").replace(/\r?\n$/u, "");
    const heading = parseMarkdownHeading(line);
    return heading === null ? [] : [{ index, level: heading.level, content: heading.content, ending: /\r?\n$/u.exec(block.markdown)?.[0] ?? "" }];
  });
  const numbers = headingNumbers(headings, options);
  const blocks = [...model.blocks];
  headings.forEach(({ index, level, content, ending }, at) => {
    const { escaped, title } = parseHeadingMark(content);
    const number = numbers[at];
    if (!escaped && number === null) return;
    // An ideographic space between the number and the title, as Japanese typesetting sets it.
    const printed = number === null ? title : `${number}\u3000${title}`;
    blocks[index] = { ...blocks[index]!, markdown: `${"#".repeat(level)} ${printed}${ending}` };
  });
  return { ...model, blocks };
}
