/**
 * Markdown adapter (0.2.4, #48, KNW-03). Reuses the Export Document Model's block parser, so Markdown is read the
 * same way it is exported. Images referenced by the Markdown are recorded as figures, but their files are not
 * copied (they are other files, possibly outside the Project): the figure's asset is `unknown` and an issue says so.
 * MAGINALIA markers (HTML comments) and raw HTML are not imported as text.
 */
import { createExportDocumentModel } from "../../../../renderer/export-document-model";
import { parseMarkdownHeading, parseMarkdownListItem } from "../../../../renderer/markdown-structure";
import { isMarkdownFenceClosing, openingMarkdownFence } from "../../../../renderer/markdown-fence";
import { UNKNOWN, type AdapterOutput } from "../../shared/normalized-document";
import { DocumentBuilder, cleanText } from "./builder";

const IMAGE_PATTERN = /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;

/** Markdown inline syntax to plain text (enough for search and excerpts; the original stays byte-identical). */
export function markdownInlineToText(value: string): string {
  return cleanText(value
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/<[^>]+>/gu, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/gu, "$2")
    .replace(/\[\[([^\]]+)\]\]/gu, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/`([^`]*)`/gu, "$1")
    .replace(/(\*\*|__)(.+?)\1/gu, "$2")
    .replace(/(\*|_)(.+?)\1/gu, "$2")
    .replace(/~~(.+?)~~/gu, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!>|])/gu, "$1"));
}

export function adaptMarkdown(bytes: Uint8Array): AdapterOutput {
  const builder = new DocumentBuilder();
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/u, "");
  } catch {
    builder.issue({ code: "malformed-content", message: "UTF-8 として読めない文字があったため、読める範囲で取り込みました。" });
    source = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/u, "");
  }
  let title: string | typeof UNKNOWN = UNKNOWN;
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(source);
  const frontTitle = front === null ? null : /^title:[ \t]*(.+)$/mu.exec(front[1]!);
  if (frontTitle !== null) {
    const value = cleanText(frontTitle[1]!.replace(/^["']|["']$/gu, ""));
    if (value.length > 0) title = value;
  }
  const model = createExportDocumentModel(source);
  let unsupported = false;
  for (const block of model.blocks) {
    const markdown = block.markdown.replace(/\r?\n$/u, "");
    if (block.kind === "metadata" || block.kind === "rule") continue;
    if (block.kind === "raw") {
      if (markdown.replace(/<!--[\s\S]*?-->/gu, "").trim().length > 0) unsupported = true;
      continue;
    }
    if (block.kind === "heading") {
      const heading = parseMarkdownHeading(markdown);
      const text = markdownInlineToText(heading?.content ?? markdown);
      if (heading !== null && heading.level === 1 && title === UNKNOWN && text.length > 0) title = text;
      builder.segment("heading", text, { level: heading?.level ?? 1 });
      continue;
    }
    if (block.kind === "code") {
      const lines = markdown.split(/\r?\n/gu);
      const opener = openingMarkdownFence(lines[0] ?? "");
      const content = lines.slice(1);
      if (opener !== null && content.length > 0 && isMarkdownFenceClosing(content.at(-1)!, opener)) content.pop();
      builder.segment("code", content.join("\n"));
      continue;
    }
    if (block.kind === "table" && block.table !== undefined) {
      builder.table([block.table.header, ...block.table.rows].map((row) => row.map(markdownInlineToText)));
      continue;
    }
    // Images become figures (in place), the rest of the block becomes text.
    for (const match of markdown.matchAll(IMAGE_PATTERN)) {
      const caption = cleanText(match[2] ?? match[3] ?? "") || cleanText((match[1] ?? match[4] ?? "").split("/").at(-1) ?? "");
      builder.figure(UNKNOWN, caption.length > 0 ? caption : UNKNOWN);
      builder.issue({
        code: "image-not-imported",
        message: `画像「${match[1] ?? match[4]}」は別のファイルのため、取り込んでいません（文書の中の位置だけを記録しました）。`,
        locator: builder.figures.at(-1)!.locator
      });
    }
    const withoutImages = markdown.replace(IMAGE_PATTERN, "");
    if (block.kind === "list") {
      for (const line of withoutImages.split(/\r?\n/gu)) {
        const item = parseMarkdownListItem(line);
        const text = markdownInlineToText(item?.content ?? line);
        if (text.length > 0) builder.segment("list-item", text);
      }
      continue;
    }
    if (block.kind === "blockquote") {
      const text = markdownInlineToText(withoutImages.split(/\r?\n/gu).map((line) => line.replace(/^\s*>\s?/u, "")).join("\n"));
      if (text.length > 0) builder.segment("quote", text);
      continue;
    }
    const text = markdownInlineToText(withoutImages);
    if (text.length > 0) builder.segment("paragraph", text);
  }
  if (unsupported) builder.issue({ code: "unsupported-content", message: "HTML の部分は本文として取り込んでいません。" });
  return {
    title,
    pageCount: UNKNOWN,
    segments: builder.segments,
    figures: builder.figures,
    tables: builder.tables,
    assets: builder.assets,
    issues: builder.issues
  };
}
