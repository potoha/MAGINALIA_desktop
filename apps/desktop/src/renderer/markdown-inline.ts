import { internalLinkDisplayName, parseInternalLinkAt } from "../project-links";
import { describeEmbed, parseSafeExternalUrl, type EmbedDescriptor } from "./embed-providers";
import { splitAltSize, splitWikiMedia, type MediaSize } from "../features/image-size/shared/media-size";

/** Safe, typed inline nodes. Raw HTML is always plain text. */
export type MarkdownInline =
  /** `escaped`: this character was written with a backslash in front, so it is never part of a notation. */
  | { readonly kind: "text"; readonly text: string; readonly escaped?: true }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong"; readonly children: readonly MarkdownInline[] }
  | { readonly kind: "emphasis"; readonly children: readonly MarkdownInline[] }
  | { readonly kind: "link"; readonly label: readonly MarkdownInline[]; readonly href: string; readonly embed?: EmbedDescriptor }
  | { readonly kind: "internal-link"; readonly target: string; readonly label: readonly MarkdownInline[]; readonly state: "resolved" | "unresolved"; readonly fileId?: string }
  | { readonly kind: "local-media"; readonly target: string; readonly alt: string; readonly media: PreviewMedia; readonly size?: MediaSize }
  | { readonly kind: "quote-ref"; readonly marker: string; readonly quote: PreviewQuote };

export interface PreviewQuote {
  readonly state: "resolved" | "unresolved";
  /** 0.2.7 (QIN-04): an inline QuoteRef reads as 「…」 inside the sentence; absent = block. */
  readonly display?: "block" | "inline";
  readonly text?: string;
  readonly provenance?: string;
  readonly reason?: string;
}

export type PreviewQuoteMap = ReadonlyMap<string, PreviewQuote>;
export type PreviewInternalLinkMap = ReadonlyMap<string, { readonly fileId?: string }>;
export interface PreviewMedia {
  readonly state: "resolved" | "unresolved";
  readonly assetKind?: "image" | "video";
  readonly mimeType?: string;
  readonly dataUrl?: string;
  readonly reason?: string;
}
export type PreviewMediaMap = ReadonlyMap<string, PreviewMedia>;

export const QUOTE_MARKER_PREFIX = "<!-- maginalia:quote-ref ";
const QUOTE_MARKER_END = "-->";

export function safeExternalHref(value: string): string | null {
  return parseSafeExternalUrl(value)?.href ?? null;
}

function localMediaTarget(value: string): string | null {
  if (value.length === 0 || value.length > 1_024 || value.includes("\\") || /[\u0000-\u001F\u007F]/u.test(value)) return null;
  if (/^(?:[A-Za-z]:|\/|file:|data:|javascript:)/iu.test(value)) return null;
  const segments = value.split("/");
  if (segments.some((part) => part.length === 0 || part === "." || part === "..")) return null;
  return segments.join("/");
}

function localMedia(target: string, alt: string, media: PreviewMediaMap, size: MediaSize | null = null): MarkdownInline {
  return {
    kind: "local-media",
    target,
    alt,
    media: media.get(target) ?? { state: "unresolved", reason: "Project media unavailable." },
    ...(size === null ? {} : { size })
  };
}

/** A backslash in front of ASCII punctuation prints the punctuation (CommonMark); quotations are protected this way. */
const ESCAPED = /^\\([!-/:-@[-`{-~])/u;
function nextEscape(text: string, from: number): number {
  let index = text.indexOf("\\", from);
  while (index >= 0 && !ESCAPED.test(text.slice(index, index + 2))) index = text.indexOf("\\", index + 1);
  return index;
}

/** `<br>` in a table cell, where the notation has no other line break. In code it stays as written. */
export const CELL_BREAK_NOTATION = /`[^`]+`|<br[ \t]*\/?>/giu;
/** The line break inside a cell while it is read: a character of its own, so that marks around it still pair. */
export const CELL_BREAK = "\u2028";

/** A table cell is decoded already, so `\|` in it is a printed backslash and a pipe, not an escape. */
export const inlineSourceOfCell = (cell: string): string => cell
  .replace(/\\\|/gu, String.raw`\\\|`)
  .replace(CELL_BREAK_NOTATION, (found) => (found.startsWith("`") ? found : CELL_BREAK));

/** What stands between two marks: escaped characters go in pairs, so an escaped mark never closes. */
const BODY = String.raw`((?:\\.|[^\n\\])+?)`;
const WRAPPED = new RegExp(String.raw`^(?:(\*\*)${BODY}\*\*(?!\*)|(__)${BODY}__(?!_)|(\*)(?!\*)${BODY}(?<!\*)\*(?!\*)|(_)(?!_)${BODY}(?<!_)_(?!_))`, "u");
/** Marks that do not pair as above (`*a**`) are read as before. */
const WRAPPED_LOOSELY = new RegExp(String.raw`^(\*\*|__|\*|_)${BODY}\1`, "u");

/** The bold or emphasis that begins at the start of `text`. */
export function matchEmphasis(text: string): { readonly mark: string; readonly body: string } | null {
  if (text[0] !== "*" && text[0] !== "_") return null;
  const match = WRAPPED.exec(text) ?? WRAPPED_LOOSELY.exec(text);
  if (match === null) return null;
  const [mark, body] = match.slice(1).filter((part) => part !== undefined);
  return { mark: mark!, body: body! };
}

export function quoteMarkerAt(text: string, start: number): { readonly marker: string; readonly end: number } | null {
  if (!text.startsWith(QUOTE_MARKER_PREFIX, start)) return null;
  const close = text.indexOf(QUOTE_MARKER_END, start + QUOTE_MARKER_PREFIX.length);
  if (close < 0) return { marker: text.slice(start), end: text.length };
  return { marker: text.slice(start, close + QUOTE_MARKER_END.length), end: close + QUOTE_MARKER_END.length };
}

/**
 * A deliberately small Markdown inline AST shared by renderer projections.
 * It creates text nodes rather than HTML strings, so authoring HTML/comments
 * can never execute.
 */
export function parseMarkdownInlines(
  text: string,
  quotes: PreviewQuoteMap = new Map(),
  internalLinks: PreviewInternalLinkMap = new Map(),
  media: PreviewMediaMap = new Map()
): readonly MarkdownInline[] {
  const nodes: MarkdownInline[] = [];
  let cursor = 0;
  const pushText = (value: string): void => {
    if (value.length > 0) nodes.push({ kind: "text", text: value });
  };

  while (cursor < text.length) {
    const marker = quoteMarkerAt(text, cursor);
    if (marker !== null) {
      nodes.push({
        kind: "quote-ref",
        marker: marker.marker,
        quote: quotes.get(marker.marker) ?? { state: "unresolved", reason: "Quotation unresolved." }
      });
      cursor = marker.end;
      continue;
    }
    const escaped = ESCAPED.exec(text.slice(cursor, cursor + 2));
    if (escaped !== null) {
      nodes.push({ kind: "text", text: escaped[1]!, escaped: true });
      cursor += 2;
      continue;
    }
    if (text[cursor] === "`") {
      const end = text.indexOf("`", cursor + 1);
      if (end > cursor + 1) {
        nodes.push({ kind: "code", text: text.slice(cursor + 1, end) });
        cursor = end + 1;
        continue;
      }
    }
    // The canonical Project-asset notation. It is never treated as a wiki
    // link, and the renderer still needs a main-process-approved media map.
    if (text.startsWith("![[", cursor)) {
      const close = text.indexOf("]]", cursor + 3);
      if (close >= 0) {
        // EDT-14: `![[path|50%]]` — the size after the last "|" is never part of the path.
        const wiki = splitWikiMedia(text.slice(cursor + 3, close));
        const target = localMediaTarget(wiki.target);
        if (target === null) pushText(text.slice(cursor, close + 2));
        else nodes.push(localMedia(target, target.split("/").at(-1) ?? "media", media, wiki.size));
        cursor = close + 2;
        continue;
      }
    }
    // Compatibility input for normal Markdown Project-relative images.
    const image = /^!\[([^\]]*)\]\(([^\s)]+)\)/u.exec(text.slice(cursor));
    if (image !== null) {
      const target = localMediaTarget(image[2]);
      if (target !== null) {
        const described = splitAltSize(image[1] ?? "");
        nodes.push(localMedia(target, described.alt, media, described.size));
        cursor += image[0].length;
        continue;
      }
    }
    const internal = parseInternalLinkAt(text, cursor);
    if (internal !== null) {
      if (internal.kind === "link") {
        const resolved = internalLinks.get(internal.target);
        const label = internal.label ?? internalLinkDisplayName(internal.target);
        nodes.push({
          kind: "internal-link",
          target: internal.target,
          label: parseMarkdownInlines(label, quotes, internalLinks, media),
          state: resolved?.fileId === undefined ? "unresolved" : "resolved",
          ...(resolved?.fileId === undefined ? {} : { fileId: resolved.fileId })
        });
      } else {
        nodes.push({ kind: "text", text: "unresolved link" });
      }
      cursor = internal.end;
      continue;
    }
    const link = /^\[((?:\\.|[^\]\\])+)\]\(([^\s)]+)\)/u.exec(text.slice(cursor));
    if (link !== null) {
      const href = safeExternalHref(link[2]);
      if (href !== null) {
        const embed = describeEmbed(href);
        nodes.push({ kind: "link", label: parseMarkdownInlines(link[1], quotes, internalLinks, media), href, ...(embed === null ? {} : { embed }) });
        cursor += link[0].length;
        continue;
      }
    }
    const wrapped = matchEmphasis(text.slice(cursor));
    if (wrapped !== null) {
      nodes.push({
        kind: wrapped.mark.length === 2 ? "strong" : "emphasis",
        children: parseMarkdownInlines(wrapped.body, quotes, internalLinks, media)
      });
      cursor += wrapped.body.length + wrapped.mark.length * 2;
      continue;
    }
    const nextSpecial = [
      nextEscape(text, cursor + 1),
      text.indexOf("`", cursor + 1),
      text.indexOf("!", cursor + 1),
      text.indexOf("[", cursor + 1),
      text.indexOf("*", cursor + 1),
      text.indexOf("_", cursor + 1),
      text.indexOf(QUOTE_MARKER_PREFIX, cursor + 1)
    ].filter((value) => value >= 0);
    const end = nextSpecial.length === 0 ? text.length : Math.min(...nextSpecial);
    pushText(text.slice(cursor, end));
    cursor = end;
  }
  return Object.freeze(nodes);
}
