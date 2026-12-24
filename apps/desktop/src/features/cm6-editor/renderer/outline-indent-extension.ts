/** Outline indent as CodeMirror line decorations (0.2.5). Display only. */
import type { Extension, Range } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { outlineDepths } from "../shared/outline-indent";

export const OUTLINE_INDENT_STEP_EM = 1.5;

const cache = new Map<number, Decoration>();
function depthDecoration(depth: number): Decoration {
  let decoration = cache.get(depth);
  if (decoration === undefined) {
    decoration = // A custom property, not padding itself: the line's padding is the sum of this and the quotation indent
    // (cm6-editor.css), so a quotation under a heading is indented by both.
    decoration = Decoration.line({ attributes: { style: `--mg-outline-indent: ${depth * OUTLINE_INDENT_STEP_EM}em`, "data-outline-depth": String(depth) } });
    cache.set(depth, decoration);
  }
  return decoration;
}

function build(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const lines: string[] = [];
  for (let number = 1; number <= doc.lines; number += 1) lines.push(doc.line(number).text);
  const depths = outlineDepths(lines);
  const out: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let number = first; number <= last; number += 1) {
      const depth = depths[number - 1] ?? 0;
      if (depth > 0) out.push(depthDecoration(depth).range(doc.line(number).from));
    }
  }
  return Decoration.set(out, true);
}

const plugin = ViewPlugin.fromClass(class {
  public decorations: DecorationSet;
  public constructor(view: EditorView) { this.decorations = build(view); }
  public update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged) this.decorations = build(update.view);
  }
}, { decorations: (value) => value.decorations });

export function outlineIndent(enabled: boolean): Extension {
  return enabled ? plugin : [];
}
