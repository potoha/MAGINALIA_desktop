/**
 * The order of the floating context bar (PO request 2026-12-25): what is used most stands first, because the bar shows
 * only the first few and the rest go into ほか. Pure data and one sort.
 *
 * 1. What the caret is on (a quotation, a link, an image) brings its own actions, as before.
 * 2. Headings and notes keep the first two places with and without a selection, so the hand finds them.
 * 3. Then what a report is made of: quotations, indented blocks, comments, ruby, pictures and tables.
 * 4. Undo / redo are always at the top of the screen, and direction and the palette are not part of writing: last.
 */
export interface ContextBarEntry { readonly command: string }

const FIRST: readonly string[] = [
  "maginalia.editor.cycleHeading",
  "maginalia.authoring.insertNote",
  // Usable only when a quotation is chosen in the Shelf; then it is what the writer came for.
  "maginalia.quote.insertSelectedInline",
  // These three need a selection.
  "maginalia.editor.toggleBold",
  "maginalia.authoring.toggleBouten",
  "maginalia.editor.toggleBlockquote",
  "maginalia.authoring.toggleRetreat",
  "maginalia.authoring.insertRuby",
  "maginalia.editor.importImage",
  "maginalia.editor.insertTable",
  "maginalia.quote.insertSelectedPart",
  "maginalia.editor.toggleBulletList",
  "maginalia.editor.toggleNumberedList",
  "maginalia.editor.setParagraph",
  "maginalia.authoring.insertNumberedNote",
  "maginalia.authoring.insertFootNote",
  "maginalia.authoring.insertHeadNote",
  "maginalia.editor.toggleItalic",
  "maginalia.authoring.insertSupplement",
  "maginalia.authoring.insertSic",
  "maginalia.authoring.insertEmphasisNote",
  "maginalia.editor.insertExternalLink",
  "maginalia.editor.insertInternalLink",
  "maginalia.authoring.toggleNoIndent",
  "maginalia.notation.convertEra"
];
const LAST: readonly string[] = [
  "maginalia.authoring.toHalfWidth",
  "maginalia.editor.toggleInlineCode",
  "maginalia.renderer.setHorizontal",
  "maginalia.renderer.setVertical",
  "maginalia.editor.undo",
  "maginalia.editor.redo",
  "maginalia.workbench.showCommandPalette"
];

/** `contextual`: the caret is on something with its own actions. Commands not named above (a Mod's) keep their order. */
export function orderContextBar<T extends ContextBarEntry>(menu: readonly T[], bar: readonly T[], contextual: boolean): T[] {
  const seen = new Set(bar.map((entry) => entry.command));
  const extra = menu.filter((entry) => !seen.has(entry.command));
  const place = (entry: T): number => {
    const first = FIRST.indexOf(entry.command);
    if (first >= 0) return first + 1;
    const last = LAST.indexOf(entry.command);
    if (last >= 0) return 1000 + last;
    return contextual && extra.includes(entry) ? 0 : 500;
  };
  return [...extra, ...bar].map((entry) => [place(entry), entry] as const).sort((left, right) => left[0] - right[0]).map(([, entry]) => entry);
}
