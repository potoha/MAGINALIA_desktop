/**
 * Same-length mask of the parts of a manuscript that are markup, not prose (0.2.18). Masked characters become
 * U+0000 so offsets stay valid and no masked digit or letter is ever a candidate.
 *
 * Masked: front matter, fenced code, code spans, HTML comments (MAGINALIA QuoteRef and synced-block markers),
 * link and image destinations, reference definitions, footnote labels, bare URLs, ordered-list markers, HTML
 * tags, heading attributes ({#id}) and table alignment rows.
 */
const MASK = "\u0000";

export function maskMarkup(text: string): string {
  const chars = text.split(""); // UTF-16 code units, as WritingSurface offsets
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to && i < chars.length; i += 1) if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = MASK;
  };
  const each = (pattern: RegExp): void => {
    for (const match of text.matchAll(pattern)) blank(match.index ?? 0, (match.index ?? 0) + match[0].length);
  };
  const front = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(text);
  if (front !== null) blank(0, front[0].length);
  each(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gmu);
  each(/<!--[\s\S]*?-->/gu);
  each(/`[^`\n]+`/gu);
  each(/\]\([^)\n]*\)/gu);
  each(/^[ \t]*\[[^\]\n]+\]:[^\n]*/gmu);
  each(/\[\^[^\]\n]*\]/gu);
  each(/<?https?:\/\/[^\s<>）」』]+>?/gu);
  each(/^[ \t]*\d+[.)](?=[ \t])/gmu);
  each(/<\/?[A-Za-z][^>\n]*>/gu);
  each(/\{[#.][^}\n]*\}/gu);
  each(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gmu);
  return chars.join("");
}

export function isMasked(ch: string | undefined): boolean {
  return ch === MASK;
}
