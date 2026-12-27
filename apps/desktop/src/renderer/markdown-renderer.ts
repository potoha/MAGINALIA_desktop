import { quoteTextFor } from "@maginalia/writing-core";
import type { ResolvedQuoteRef, UnresolvedQuoteRef } from "../reviewer-resolution";
import type { WritingDirection } from "./renderer-preferences";
import {
  CELL_BREAK,
  inlineSourceOfCell,
  parseMarkdownInlines,
  quoteMarkerAt,
  QUOTE_MARKER_PREFIX,
  type MarkdownInline,
  type PreviewInternalLinkMap,
  type PreviewMediaMap,
  type PreviewQuote,
  type PreviewQuoteMap
} from "./markdown-inline";
import { isMarkdownTableTerminator } from "./markdown-table-commands";
import { projectMarkdownBody } from "./document-properties";
import { parseHeadingMark } from "../features/chapter-outline/shared/numbering";
import { isMarkdownFenceClosing, openingMarkdownFence } from "./markdown-fence";
import { isMarkdownBlockquoteLine, parseMarkdownHeading, parseMarkdownListItem } from "./markdown-structure";
import { isSyncedBlockStructuralLine, parseSyncedBlockMarker, type ComposedSyncedBlock } from "./synced-block";

export {
  parseMarkdownInlines,
  type MarkdownInline,
  type PreviewInternalLinkMap,
  type PreviewMedia,
  type PreviewMediaMap,
  type PreviewQuote,
  type PreviewQuoteMap
} from "./markdown-inline";

export type MarkdownBlock =
  | { readonly kind: "heading"; readonly depth: number; readonly content: readonly MarkdownInline[] }
  | { readonly kind: "paragraph"; readonly content: readonly MarkdownInline[]; readonly presentation: "prose" | "structural" }
  | { readonly kind: "blockquote"; readonly content: readonly MarkdownInline[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly (readonly MarkdownInline[])[] }
  | { readonly kind: "synced-block"; readonly marker: string; readonly valid: boolean }
  | {
    readonly kind: "table";
    readonly alignments: readonly MarkdownTableAlignment[];
    readonly header: readonly (readonly MarkdownInline[])[];
    readonly rows: readonly (readonly (readonly MarkdownInline[])[])[];
  };

export type MarkdownTableAlignment = "left" | "center" | "right" | "none";

function trimTableWhitespace(value: string): string {
  return value.replace(/^[\t ]+|[\t ]+$/gu, "");
}

function parseTableRow(line: string): readonly string[] | null {
  if (!line.includes("|")) return null;
  let source = trimTableWhitespace(line);
  if (source.startsWith("|")) source = source.slice(1);
  const hasTrailingPipe = source.endsWith("|") && (() => {
    let backslashes = 0;
    for (let index = source.length - 2; index >= 0 && source[index] === "\\"; index -= 1) backslashes += 1;
    return backslashes % 2 === 0;
  })();
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < source.length;) {
    const character = source[index];
    if (character === "\\") {
      let end = index + 1;
      while (source[end] === "\\") end += 1;
      const slashCount = end - index;
      if (source[end] === "|") {
        cell += "\\".repeat(Math.floor(slashCount / 2));
        if (slashCount % 2 === 1) cell += "|";
        else {
          cells.push(trimTableWhitespace(cell));
          cell = "";
        }
        index = end + 1;
      } else {
        cell += "\\".repeat(slashCount);
        index = end;
      }
    } else if (character === "|") {
      cells.push(trimTableWhitespace(cell));
      cell = "";
      index += 1;
    } else {
      cell += character;
      index += 1;
    }
  }
  cells.push(trimTableWhitespace(cell));
  if (hasTrailingPipe) cells.pop();
  return cells.length > 0 ? cells : null;
}

function tableAlignment(value: string): MarkdownTableAlignment | null {
  const trimmed = trimTableWhitespace(value);
  if (!/^:?-{3,}:?$/u.test(trimmed)) return null;
  if (trimmed.startsWith(":") && trimmed.endsWith(":")) return "center";
  if (trimmed.endsWith(":")) return "right";
  if (trimmed.startsWith(":")) return "left";
  return "none";
}

function tableStart(lines: readonly string[], index: number): {
  readonly header: readonly string[];
  readonly alignments: readonly MarkdownTableAlignment[];
} | null {
  const header = parseTableRow(lines[index] ?? "");
  const divider = parseTableRow(lines[index + 1] ?? "");
  if (header === null || divider === null || header.length === 0 || divider.length !== header.length) return null;
  const alignments = divider.map(tableAlignment);
  return alignments.some((alignment) => alignment === null)
    ? null
    : { header, alignments: alignments as readonly MarkdownTableAlignment[] };
}

function isStructuralInline(node: MarkdownInline): boolean {
  if (node.kind === "local-media") return true;
  if (node.kind === "quote-ref") return node.quote.display !== "inline";
  if (node.kind === "link") return node.embed !== undefined;
  if (node.kind === "strong" || node.kind === "emphasis") {
    return node.children.length > 0 && node.children.every(isStructuralInline);
  }
  return node.kind === "text" && /^\s*$/u.test(node.text);
}

function isStructuralParagraph(nodes: readonly MarkdownInline[]): boolean {
  return nodes.some((node) => isStructuralInline(node) && node.kind !== "text")
    && nodes.every(isStructuralInline);
}

export function parseMarkdownBlocks(
  text: string,
  quotes: PreviewQuoteMap = new Map(),
  internalLinks: PreviewInternalLinkMap = new Map(),
  media: PreviewMediaMap = new Map()
): readonly MarkdownBlock[] {
  const lines = text.replace(/^\uFEFF/u, "").replace(/\r\n|\r/gu, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim().length === 0) { index += 1; continue; }
    const fence = openingMarkdownFence(line);
    if (fence !== null) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !isMarkdownFenceClosing(lines[index], fence)) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const heading = parseMarkdownHeading(line);
    if (heading !== null) {
      blocks.push({ kind: "heading", depth: heading.level, content: parseMarkdownInlines(parseHeadingMark(heading.content).title, quotes, internalLinks, media) });
      index += 1;
      continue;
    }
    const synced = parseSyncedBlockMarker(line);
    if (synced !== null) {
      blocks.push({ kind: "synced-block", marker: line, valid: synced.kind === "valid" });
      index += 1;
      continue;
    }
    const table = tableStart(lines, index);
    if (table !== null) {
      const columnCount = table.header.length;
      const rows: (readonly (readonly MarkdownInline[])[])[] = [];
      index += 2;
      while (index < lines.length) {
        if (isMarkdownTableTerminator(lines[index])) break;
        const row = parseTableRow(lines[index]);
        if (row === null) break;
        const cells = row.slice(0, columnCount);
        while (cells.length < columnCount) cells.push("");
        rows.push(cells.map((cell) => parseMarkdownInlines(inlineSourceOfCell(cell), quotes, internalLinks, media)));
        index += 1;
      }
      blocks.push({
        kind: "table",
        alignments: table.alignments,
        header: table.header.map((cell) => parseMarkdownInlines(inlineSourceOfCell(cell), quotes, internalLinks, media)),
        rows
      });
      continue;
    }
    if (isMarkdownBlockquoteLine(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && isMarkdownBlockquoteLine(lines[index])) {
        quoteLines.push(lines[index].replace(/^>\s?/u, ""));
        index += 1;
      }
      blocks.push({ kind: "blockquote", content: parseMarkdownInlines(quoteLines.join("\n"), quotes, internalLinks, media) });
      continue;
    }
    const list = parseMarkdownListItem(line);
    if (list !== null) {
      const ordered = list.ordered;
      const items: (readonly MarkdownInline[])[] = [];
      while (index < lines.length) {
        const item = parseMarkdownListItem(lines[index]);
        if (item === null || item.ordered !== ordered) break;
        items.push(parseMarkdownInlines(item.content, quotes, internalLinks, media));
        index += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length && lines[index].trim().length > 0
      && openingMarkdownFence(lines[index]) === null
      && parseMarkdownHeading(lines[index]) === null
      && !isSyncedBlockStructuralLine(lines[index])
      && !isMarkdownBlockquoteLine(lines[index])
      && parseMarkdownListItem(lines[index]) === null
      && tableStart(lines, index) === null) {
      paragraph.push(lines[index++]);
    }
    const content = parseMarkdownInlines(paragraph.join("\n"), quotes, internalLinks, media);
    blocks.push({ kind: "paragraph", content, presentation: isStructuralParagraph(content) ? "structural" : "prose" });
  }
  return Object.freeze(blocks);
}

/** Collect only parsed Project media nodes; code spans/fences remain inert. */
export function scanLocalMediaTargets(text: string): readonly string[] {
  const targets = new Set<string>();
  const visit = (nodes: readonly MarkdownInline[]): void => {
    for (const node of nodes) {
      if (node.kind === "local-media") targets.add(node.target);
      else if (node.kind === "strong" || node.kind === "emphasis") visit(node.children);
    }
  };
  for (const block of parseMarkdownBlocks(text)) {
    if (block.kind === "code") continue;
    if (block.kind === "list") visit(block.items.flat());
    else if (block.kind === "table") {
      visit(block.header.flat());
      for (const row of block.rows) visit(row.flat());
    } else if (block.kind !== "synced-block") visit(block.content);
  }
  return Object.freeze([...targets]);
}

export interface MarkdownPreviewRenderOptions {
  /** Raw documents hide front matter; composed children have already projected it. */
  readonly sourceMode?: "document" | "already-projected";
  /** Bound by the host to main-process validated shell.openExternal only. */
  readonly onOpenExternal?: (url: string) => void;
  /**
   * Preview-only interaction seam for a main-process-approved internal link.
   * This carries an opaque file ID, never a Project path or DOM/editor handle.
   */
  readonly onOpenInternal?: (link: { readonly target: string; readonly fileId: string }) => void;
  /** Renderer-only composed child document models; never durable source text. */
  readonly syncedBlocks?: ReadonlyMap<string, PreviewSyncedBlock>;
  /** Opens a resolved child through the existing Project document/session path. */
  readonly onOpenSyncedBlock?: (block: { readonly fileId: string; readonly target: string }) => void;
}

export interface PreviewSyncedBlock extends ComposedSyncedBlock {
  readonly internalLinks?: PreviewInternalLinkMap;
  readonly media?: PreviewMediaMap;
  /** Child QuoteRefs resolve against child source, never parent offsets. */
  readonly quotes?: PreviewQuoteMap;
}

/** Apply front-matter projection once for raw documents, never for child bodies. */
export function projectMarkdownPreviewSource(
  text: string,
  sourceMode: "document" | "already-projected" = "document",
): { readonly body: string; readonly start: number } {
  return sourceMode === "document" ? projectMarkdownBody(text) : { body: text, start: 0 };
}

function appendInlines(
  parent: HTMLElement,
  nodes: readonly MarkdownInline[],
  options: MarkdownPreviewRenderOptions
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        for (const [index, line] of node.text.split(CELL_BREAK).entries()) {
          if (index > 0) parent.append(document.createElement("br"));
          if (line !== "") parent.append(document.createTextNode(line));
        }
        break;
      case "code": {
        const code = document.createElement("code"); code.textContent = node.text; parent.append(code); break;
      }
      case "strong": {
        const element = document.createElement("strong"); appendInlines(element, node.children, options); parent.append(element); break;
      }
      case "emphasis": {
        const element = document.createElement("em"); appendInlines(element, node.children, options); parent.append(element); break;
      }
      case "link": {
        if (node.embed !== undefined) {
          const card = document.createElement("span");
          card.className = `rendered-embed-card ${node.embed.kind}`;
          card.dataset.embedKind = node.embed.kind;
          const label = document.createElement("span");
          appendInlines(label, node.label, options);
          card.append(label);
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Open externally";
          button.addEventListener("click", () => options.onOpenExternal?.(node.href));
          card.append(button);
          parent.append(card);
        } else {
          const link = document.createElement("a");
          link.href = node.href; link.rel = "noreferrer noopener"; link.target = "_blank";
          appendInlines(link, node.label, options); parent.append(link);
        }
        break;
      }
      case "internal-link": {
        const link = document.createElement("span");
        link.className = `rendered-internal-link ${node.state}`;
        link.dataset.internalLinkState = node.state;
        if (node.state === "unresolved") link.title = "Linked document unavailable";
        if (node.state === "resolved" && node.fileId !== undefined) {
          link.dataset.internalLinkTarget = node.target;
          link.addEventListener("dblclick", (event) => {
            event.preventDefault();
            options.onOpenInternal?.({ target: node.target, fileId: node.fileId as string });
          });
        }
        appendInlines(link, node.label, options);
        parent.append(link);
        break;
      }
      case "local-media": {
        if (node.media.state !== "resolved" || node.media.dataUrl === undefined || node.media.assetKind === undefined) {
          const unavailable = document.createElement("span");
          unavailable.className = "rendered-local-media unresolved";
          unavailable.textContent = node.media.reason ?? `Media unavailable: ${node.target}`;
          parent.append(unavailable);
          break;
        }
        if (node.media.assetKind === "image") {
          const image = document.createElement("img");
          image.className = "rendered-local-media";
          image.src = node.media.dataUrl;
          image.alt = node.alt;
          image.loading = "lazy";
          image.decoding = "async";
          parent.append(image);
        } else {
          const video = document.createElement("video");
          video.className = "rendered-local-media";
          video.src = node.media.dataUrl;
          video.controls = true;
          video.preload = "metadata";
          video.setAttribute("playsinline", "");
          parent.append(video);
        }
        break;
      }
      case "quote-ref": {
        if (node.quote.display === "inline") {
          // 0.2.7 (QIN-04): an inline quotation stays inside the sentence as 「…」（出典）.
          const inline = document.createElement("span");
          inline.className = `rendered-quote-ref inline ${node.quote.state}`;
          inline.dataset.quoteState = node.quote.state;
          if (node.quote.state === "resolved" && node.quote.text !== undefined) {
            const body = document.createElement("q"); body.textContent = `「${node.quote.text}」`; inline.append(body);
            if (node.quote.provenance) { const cue = document.createElement("span"); cue.className = "quote-provenance"; cue.textContent = `（${node.quote.provenance}）`; inline.append(cue); }
          } else {
            inline.textContent = `〔${node.quote.reason ?? "Quotation unresolved."}〕`;
          }
          parent.append(inline); break;
        }
        const quote = document.createElement("aside");
        quote.className = `rendered-quote-ref ${node.quote.state}`;
        quote.dataset.quoteState = node.quote.state;
        if (node.quote.state === "resolved" && node.quote.text !== undefined) {
          const body = document.createElement("blockquote"); body.textContent = node.quote.text; quote.append(body);
          if (node.quote.provenance) { const cue = document.createElement("p"); cue.className = "quote-provenance"; cue.textContent = node.quote.provenance; quote.append(cue); }
        } else {
          quote.textContent = node.quote.reason ?? "Quotation unresolved.";
        }
        parent.append(quote); break;
      }
    }
  }
}

export function renderMarkdownPreview(
  container: HTMLElement,
  text: string,
  quotes: PreviewQuoteMap = new Map(),
  direction: WritingDirection = "horizontal",
  options: MarkdownPreviewRenderOptions = {},
  internalLinks: PreviewInternalLinkMap = new Map(),
  media: PreviewMediaMap = new Map()
): void {
  const projection = projectMarkdownPreviewSource(text, options.sourceMode);
  const root = document.createElement("article");
  root.className = "markdown-preview-document";
  root.dataset.writingDirection = direction;
  const blocks = parseMarkdownBlocks(projection.body, quotes, internalLinks, media);
  for (const block of blocks) {
    let element: HTMLElement;
    switch (block.kind) {
      case "heading": element = document.createElement(`h${block.depth}`); appendInlines(element, block.content, options); break;
      case "paragraph": {
        element = document.createElement(block.presentation === "prose" ? "p" : "div");
        element.className = block.presentation === "prose" ? "markdown-prose" : "markdown-structural-paragraph";
        appendInlines(element, block.content, options);
        break;
      }
      case "blockquote": element = document.createElement("blockquote"); appendInlines(element, block.content, options); break;
      case "code": element = document.createElement("pre"); element.textContent = block.text; break;
      case "list": {
        element = document.createElement(block.ordered ? "ol" : "ul");
        for (const item of block.items) { const li = document.createElement("li"); appendInlines(li, item, options); element.append(li); }
        break;
      }
      case "synced-block": {
        const resolved = options.syncedBlocks?.get(block.marker);
        element = document.createElement("section");
        element.className = "rendered-synced-block";
        element.dataset.syncedBlockState = resolved?.kind ?? (block.valid ? "unresolved" : "invalid");
        const header = document.createElement("header");
        header.className = "rendered-synced-block-header";
        const label = document.createElement("span");
        label.textContent = resolved?.displayName ?? resolved?.target ?? "Synced document";
        header.append(label);
        if (resolved?.kind === "resolved" && resolved.fileId !== undefined && resolved.target !== undefined) {
          const open = document.createElement("button");
          open.type = "button";
          open.className = "rendered-synced-block-open-source";
          open.textContent = "元の文書を開く";
          open.addEventListener("click", () => options.onOpenSyncedBlock?.({ fileId: resolved.fileId!, target: resolved.target! }));
          header.append(open);
        }
        element.append(header);
        if (resolved?.kind === "resolved" && resolved.markdown !== undefined) {
          const content = document.createElement("div");
          content.className = "rendered-synced-block-content";
          // Child projections are deliberately read-only in their parent. They
          // receive ordinary rendering callbacks but never parent source maps
          // or table targets.
          renderMarkdownPreview(content, resolved.markdown, resolved.quotes ?? quotes, direction, {
            sourceMode: "already-projected",
            onOpenExternal: options.onOpenExternal,
            onOpenInternal: options.onOpenInternal,
            onOpenSyncedBlock: options.onOpenSyncedBlock,
            syncedBlocks: resolved.children,
          }, resolved.internalLinks, resolved.media);
          element.append(content);
        } else {
          const message = document.createElement("p");
          message.className = "rendered-synced-block-message";
          message.textContent = resolved?.message ?? (block.valid ? "Synced document unavailable." : "Synced Block marker is invalid.");
          element.append(message);
        }
        break;
      }
      case "table": {
        element = document.createElement("div");
        element.className = "markdown-table-wrapper";
        const table = document.createElement("table");
        table.className = "markdown-table";
        const head = document.createElement("thead");
        const headerRow = document.createElement("tr");
        block.header.forEach((cell, index) => {
          const header = document.createElement("th");
          header.scope = "col";
          header.dataset.alignment = block.alignments[index];
          appendInlines(header, cell, options);
          headerRow.append(header);
        });
        head.append(headerRow);
        table.append(head);
        const body = document.createElement("tbody");
        for (const cells of block.rows) {
          const row = document.createElement("tr");
          cells.forEach((cell, index) => {
            const data = document.createElement("td");
            data.dataset.alignment = block.alignments[index];
            appendInlines(data, cell, options);
            row.append(data);
          });
          body.append(row);
        }
        table.append(body);
        element.append(table);
        break;
      }
    }
    root.append(element);
  }
  container.replaceChildren(root);
}

function clean(value: string | null | undefined): string {
  return value?.replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim() ?? "";
}

/** Map the existing Reviewer-resolution result to a renderer-only display model. */
export function createPreviewQuoteMap(
  resolved: readonly ResolvedQuoteRef[],
  unresolved: readonly UnresolvedQuoteRef[],
  failureMessage?: string
): PreviewQuoteMap {
  const quotes = new Map<string, PreviewQuote>();
  for (const item of resolved) {
    const authors = item.quotation.authors.map(clean).filter(Boolean).join("、");
    const title = clean(item.quotation.title);
    const page = clean(item.quotation.pageLabel);
    const cue = [authors, title ? `『${title}』` : "", page ? `p.${page}` : ""].filter(Boolean).join("、");
    // Defensive: a malformed IPC answer without its QuoteRef shows the whole quotation as a block.
    const quoteRef = item.quoteRef as typeof item.quoteRef | null;
    const display = quoteRef?.display === "inline" ? "inline" as const : undefined;
    const text = quoteRef === null ? { kind: "text" as const, text: item.quotation.quote } : quoteTextFor(item.quotation.quote, quoteRef);
    quotes.set(item.occurrence.marker, Object.freeze(text.kind === "text"
      ? { state: "resolved" as const, display, text: text.text, provenance: cue || undefined }
      : { state: "unresolved" as const, display, reason: text.message }));
  }
  for (const item of unresolved) {
    const display = item.quoteRef?.display === "inline" ? "inline" as const : undefined;
    quotes.set(item.occurrence.marker, Object.freeze({
      state: "unresolved",
      display,
      reason: item.code === "excerpt-stale" ? "引用元の文が変わったため、引用した部分を確かめられません。引用を挿入し直してください。" : "Quotation unresolved."
    }));
  }
  if (failureMessage !== undefined) {
    // Resolution errors affect only visible QuoteRef placeholders, never the rest of the document.
    for (const block of scanQuoteMarkersFromText([...quotes.keys()].join("\n"))) {
      if (!quotes.has(block)) quotes.set(block, Object.freeze({ state: "unresolved", reason: failureMessage }));
    }
  }
  return quotes;
}

export function scanQuoteMarkersFromText(text: string): readonly string[] {
  const markers: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf(QUOTE_MARKER_PREFIX, cursor);
    if (start < 0) break;
    const marker = quoteMarkerAt(text, start);
    if (marker === null) break;
    markers.push(marker.marker);
    cursor = marker.end;
  }
  return Object.freeze(markers);
}
