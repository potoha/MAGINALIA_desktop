/**
 * 頭注 and 脚注 at the edges of a page (NTF). From the top a page reads: header, 頭注, body, 脚注, footer.
 *
 * Horizontal 脚注 are the engine's footnotes. The engine has no area for 頭注, and puts vertical footnotes at the left of
 * the page, so those are set in "bands": this file (pure) takes them out of the text and lists them in two <aside>,
 * and page/typeset-pages.ts gives each page the bands its notes need. The flow view shows the lists as they are, 頭注
 * before the text and 脚注 after it.
 */
export type NoteBandKind = "head" | "foot";

export interface NoteBand {
  /** The most a page gives to this band, in mm. */
  readonly max: number;
  /** In points. */
  readonly fontSize: number;
}

/** What the page typesetting needs to know; lengths in mm. `width` and `height` are the page inside its margins. */
export interface NoteBandSpec {
  readonly vertical: boolean;
  readonly columns: number;
  readonly margins: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
  readonly width: number;
  readonly height: number;
  readonly head: NoteBand;
  readonly foot: NoteBand;
  /** A line between the notes and the text. */
  readonly rule: boolean;
}

// Noncharacters: they cannot be in the document, and survive the escaping of the text around them.
const OPEN: Readonly<Record<NoteBandKind, string>> = { head: "\uFDD2", foot: "\uFDD3" };
const CLOSE = "\uFDD4";

/** A note where it was written, until `renderBandNotes` has the whole document to number it in. */
export function bandNoteMark(kind: NoteBandKind, body: string): string {
  return `${OPEN[kind]}${body}${CLOSE}`;
}

const label = (kind: NoteBandKind, number: number): string => `${kind === "head" ? "頭注" : ""}<span class="note-number">${number}</span>`;

export interface RenderedBandNotes {
  readonly body: string;
  /** For <body>: the spec as JSON, or nothing when no note needs a band. */
  readonly attributes: string;
  readonly style: string;
}

export function renderBandNotes(source: string, spec: NoteBandSpec, fontFamily: string): RenderedBandNotes {
  const lists: Record<NoteBandKind, string[]> = { head: [], foot: [] };
  let position = 0;
  /** Up to the CLOSE of the note being read (or the end). A note inside a note is numbered after the one it is in. */
  const read = (): string => {
    let output = "";
    while (position < source.length) {
      const char = source[position++]!;
      if (char === CLOSE) return output;
      const kind = char === OPEN.head ? "head" : char === OPEN.foot ? "foot" : null;
      if (kind === null) { output += char; continue; }
      if (kind === "foot" && !spec.vertical) {
        output += `<span class="footnote">${read()}</span>`;
        continue;
      }
      const list = lists[kind];
      const index = list.push("");
      const text = read();
      list[index - 1] = `<p class="band-note" data-band-note="${kind}-${index}"><span class="band-label">${label(kind, index)}</span>${text}</p>`;
      output += `<sup class="note-call" data-band-call="${kind}-${index}">${label(kind, index)}</sup>`;
    }
    return output;
  };
  const text = read();
  if (lists.head.length === 0 && lists.foot.length === 0) return { body: text, attributes: "", style: "" };
  const aside = (kind: NoteBandKind): string =>
    lists[kind].length === 0 ? "" : `<aside class="note-band note-band-${kind}">${lists[kind].join("")}</aside>`;
  return {
    body: `${aside("head")}${text}${aside("foot")}`,
    attributes: ` data-note-bands="${JSON.stringify(spec).replace(/"/gu, "&quot;")}"`,
    style: `<style id="note-band-style">${bandCss(spec, fontFamily)}</style>`
  };
}

/**
 * Only rules for `.note-band`: the pages copy them into the window that lays out, beside the engine's own. The spacing
 * of punctuation is said here because the engine changes it inside its pages, and bands are measured outside them.
 */
function bandCss({ vertical, head, foot, rule }: NoteBandSpec, fontFamily: string): string {
  const line = "1px solid #111";
  // Whole pixels: the screen, where the bands are measured, rounds a line and the PDF does not.
  const size = ({ fontSize }: NoteBand): string => `font-size: ${fontSize}pt; line-height: ${Math.round(fontSize * 2)}px;`;
  return `
.note-band { box-sizing: border-box; font-family: ${fontFamily}; color: #111; writing-mode: ${vertical ? "vertical-rl" : "horizontal-tb"}; column-span: all; }
.note-band-head { ${size(head)} }
.note-band-foot { ${size(foot)} }
.note-band .band-note { margin: 0; text-indent: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-break: strict; text-spacing-trim: normal; text-autospace: normal; }
.note-band .band-label { margin-inline-end: 0.7em; }
.note-band strong { font-weight: bold; }
.note-band em { font-style: ${vertical ? "normal; text-emphasis: filled sesame" : "italic"}; }
.note-band .bouten { font-style: normal; text-emphasis: filled ${vertical ? "sesame" : "dot"}; }
.note-band ruby rt { font-size: 0.5em; }
.note-band mark { background: #fff2a8; color: inherit; }
.note-band a { color: inherit; text-decoration: none; }
.note-band img { max-width: 100%; max-height: 100%; }
.note-band .note-call { font-size: 0.65em; line-height: 0; }
${vertical ? ".note-band .note-number { text-combine-upright: all; }\n" : ""}.note-band-rule { position: absolute; left: 0; width: ${vertical ? "100%" : "40%"}; height: 0; border-top: ${rule ? line : "0 none"}; }
`;
}
