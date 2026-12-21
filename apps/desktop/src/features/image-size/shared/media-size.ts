/**
 * Image size notation (EDT-14, 2026-12-21). Pure functions: no DOM, no editor.
 *
 * - `![[assets/図1.png|50%]]` — 50% of the line length (the text width; on vertical pages the column height; in
 *   multi-column layouts one column). MAGINALIA's main form, 1–100.
 * - `![[assets/図1.png|300]]` / `![[assets/図1.png|300x200]]` — Obsidian-compatible width in CSS px (96 dpi). A height
 *   is accepted but the aspect ratio is always kept, so only the width is used.
 * - `![説明|50%](assets/図1.png)` — the compatibility form takes the same size after the last `|` of the description.
 *
 * An unreadable size (`|abc`, `|0%`, `|150%`) means "no size". In the `![[…]]` form everything after the last `|` is
 * never part of the file name.
 */
export type MediaSize =
  | { readonly kind: "percent"; readonly value: number }
  | { readonly kind: "px"; readonly width: number; readonly height?: number };

export const MEDIA_SIZE_PRESETS = Object.freeze([25, 50, 75, 100] as const);

export function parseMediaSize(raw: string): MediaSize | null {
  const text = raw.trim();
  const percent = /^(\d{1,3})\s*[%％]$/u.exec(text);
  if (percent !== null) {
    const value = Number(percent[1]);
    return value >= 1 && value <= 100 ? { kind: "percent", value } : null;
  }
  const px = /^(\d{1,4})(?:\s*[xX×]\s*(\d{1,4}))?$/u.exec(text);
  if (px !== null) {
    const width = Number(px[1]);
    const height = px[2] === undefined ? undefined : Number(px[2]);
    if (width < 1 || (height !== undefined && height < 1)) return null;
    return height === undefined ? { kind: "px", width } : { kind: "px", width, height };
  }
  return null;
}

export function formatMediaSize(size: MediaSize): string {
  if (size.kind === "percent") return `${size.value}%`;
  return size.height === undefined ? String(size.width) : `${size.width}x${size.height}`;
}

/** Short label for the editor chip: 「50%」「幅 300px」. */
export function describeMediaSize(size: MediaSize): string {
  return size.kind === "percent" ? `${size.value}%` : `幅 ${size.width}px`;
}

/** Inside of `![[…]]`: the path and its size. */
export function splitWikiMedia(inner: string): { readonly target: string; readonly size: MediaSize | null } {
  const bar = inner.lastIndexOf("|");
  if (bar < 0) return { target: inner, size: null };
  return { target: inner.slice(0, bar), size: parseMediaSize(inner.slice(bar + 1)) };
}

/** Description of `![説明](…)`: a readable size after the last `|` is taken out; otherwise the description stays as is. */
export function splitAltSize(alt: string): { readonly alt: string; readonly size: MediaSize | null } {
  const bar = alt.lastIndexOf("|");
  if (bar < 0) return { alt, size: null };
  const size = parseMediaSize(alt.slice(bar + 1));
  return size === null ? { alt, size: null } : { alt: alt.slice(0, bar), size };
}

/** One image reference in a line of Markdown source. Offsets are relative to the text given. */
export interface MediaReference {
  readonly from: number;
  readonly to: number;
  readonly form: "wiki" | "markdown";
  readonly target: string;
  readonly alt: string;
  readonly size: MediaSize | null;
}

const REFERENCE = /!\[\[([^\]\r\n]+)\]\]|!\[([^\]\r\n]*)\]\(([^\s)]+)\)/gu;

export function findMediaReferences(text: string): MediaReference[] {
  const result: MediaReference[] = [];
  for (const match of text.matchAll(REFERENCE)) {
    if (match[1] !== undefined) {
      const { target, size } = splitWikiMedia(match[1]);
      result.push({ from: match.index, to: match.index + match[0].length, form: "wiki", target, alt: target.split("/").at(-1) ?? target, size });
    } else {
      const { alt, size } = splitAltSize(match[2] ?? "");
      result.push({ from: match.index, to: match.index + match[0].length, form: "markdown", target: match[3]!, alt, size });
    }
  }
  return result;
}

/** The reference rewritten with a new size (null removes it). Everything else is kept byte for byte. */
export function withMediaSize(source: string, reference: MediaReference, size: MediaSize | null): string {
  const original = source.slice(reference.from, reference.to);
  if (reference.form === "wiki") {
    const inner = original.slice(3, -2);
    const bar = inner.lastIndexOf("|");
    const path = bar < 0 ? inner : inner.slice(0, bar);
    return `![[${path}${size === null ? "" : `|${formatMediaSize(size)}`}]]`;
  }
  const close = original.indexOf("](");
  const altRaw = original.slice(2, close);
  const rest = original.slice(close);
  const bar = altRaw.lastIndexOf("|");
  const alt = bar >= 0 && parseMediaSize(altRaw.slice(bar + 1)) !== null ? altRaw.slice(0, bar) : altRaw;
  return `![${alt}${size === null ? "" : `|${formatMediaSize(size)}`}${rest}`;
}

/** The image the size command works on: the one the caret is in, else the nearest one on the caret's line. */
export function mediaReferenceAt(text: string, caret: number): { readonly lineStart: number; readonly reference: MediaReference } | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
  const newline = text.indexOf("\n", caret);
  const lineEnd = newline < 0 ? text.length : newline;
  const line = text.slice(lineStart, lineEnd).replace(/\r$/u, "");
  const references = findMediaReferences(line);
  if (references.length === 0) return null;
  const offset = caret - lineStart;
  const distance = (reference: MediaReference): number => offset < reference.from ? reference.from - offset : offset > reference.to ? offset - reference.to : 0;
  const nearest = references.reduce((best, reference) => distance(reference) < distance(best) ? reference : best);
  return { lineStart, reference: nearest };
}
