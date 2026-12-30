/** Pictures Spectrum 2 does not have (it would show a plain ring), drawn here (names begin with "mg-"). They take the colour of the text around them. */
interface Glyph { readonly path?: string; readonly fill?: string; readonly texts?: readonly (readonly [string, number, number, number])[] }

/** `texts`: characters, x (middle), y (base line), size. */
const heading = (level: string): Glyph => ({ texts: level === "" ? [["H", 10, 15.5, 16]] : [["H", 7, 15.5, 15], [level, 16, 15.5, 10]] });
const GLYPHS: Readonly<Record<string, Glyph>> = {
  "mg-h": heading(""),
  ...Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((level) => [`mg-h${level}`, heading(level)])),
  "mg-ruby": { texts: [["字", 10, 18, 13], ["じ", 10, 6, 7]] },
  "mg-bouten": { texts: [["字", 10, 18, 13]], fill: "M6 1.8h2v2H6zM12 1.8h2v2h-2z" },
  "mg-note": { path: "M2 6h9M2 10h13M2 14h13", texts: [["1", 15.5, 8, 9]] },
  "mg-footnote": { path: "M4 2h12v16H4zM7 5.5h6M7 8.5h6", fill: "M4 12h12v6H4z" },
  "mg-headnote": { path: "M4 2h12v16H4zM7 11.5h6M7 14.5h6", fill: "M4 2h12v6H4z" },
  "mg-brackets": { path: "M7 3 4 6v8l3 3M13 3l3 3v8l-3 3M8.5 10h3" },
  "mg-sic": { path: "M5.5 4c-3 3.5-3 8.5 0 12M14.5 4c3 3.5 3 8.5 0 12", texts: [["マ", 10, 13.5, 9]] },
  "mg-quote": { path: "M4 12V3.5h5.5M16 8v8.5h-5.5" },
  "mg-indent": { path: "M3 4h14M9.5 8h7.5M9.5 12h7.5M3 16h14M3 7.5 5.8 10 3 12.5" },
  "mg-outdent": { path: "M3 4h14M9.5 8h7.5M9.5 12h7.5M3 16h14M5.8 7.5 3 10l2.8 2.5" },
  "mg-rule": { path: "M2.5 10h15", fill: "M4 4h12v1.5H4zM4 14.5h12V16H4z" },
  "mg-half-width": { path: "M3 3.5v13M17 3.5v13M6 10h8M8 7.5 6 10l2 2.5M12 7.5l2 2.5-2 2.5" },
  "mg-full-width": { path: "M2.5 3.5v13M17.5 3.5v13M5.5 10h9M7.5 7.5 5.5 10l2 2.5M12.5 7.5l2 2.5-2 2.5M8 4.5h4M8 15.5h4" },
  "mg-blank-lines": { path: "M3 3.5h14M3 16.5h14M7.5 7.5l5 5M12.5 7.5l-5 5" },
  "mg-collapse-spaces": { path: "M2.5 10h5M5.5 7.5 8 10l-2.5 2.5M17.5 10h-5M14.5 7.5 12 10l2.5 2.5M10 4v12" },
  "mg-join-lines": { path: "M3 5h14M3 15h8M17 9v6h-3.5M15 12.8 13 15l2 2.2" },
  "mg-remove-spaces": { path: "M3 11v4.5h14V11M7.5 4l5 5M12.5 4l-5 5" },
  "mg-link-page": { path: "M11 2.5H4v15h12V7.5zM11 2.5v5h5M7 12.5h5.5M10.5 10.5l2 2-2 2" },
  "mg-memo": { path: "M10.5 16.5h-8v-13h15v6M6 7.5h8M6 11h4.5M15 12v6M12 15h6" },
  "mg-inbox": { path: "M2.5 11.5 5 4h10l2.5 7.5v5h-15zM2.5 11.5H7c0 1.8 1.2 2.8 3 2.8s3-1 3-2.8h4.5" }
};
export const GLYPH_NAMES: readonly string[] = Object.keys(GLYPHS);

export function glyphElement(doc: Document, name: string): Element {
  const glyph = GLYPHS[name]!;
  const make = (tag: string, attributes: Record<string, string>, text = ""): Element => {
    const element = doc.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    element.textContent = text;
    return element;
  };
  const svg = make("svg", { viewBox: "0 0 20 20", class: "exo-natural-icon exo-natural-glyph", "aria-hidden": "true" });
  if (glyph.fill !== undefined) svg.append(make("path", { d: glyph.fill, fill: "currentColor" }));
  if (glyph.path !== undefined) svg.append(make("path", { d: glyph.path, fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" }));
  for (const [text, x, y, size] of glyph.texts ?? []) {
    svg.append(make("text", { x: String(x), y: String(y), "font-size": String(size), "text-anchor": "middle", fill: "currentColor" }, text));
  }
  return svg;
}
