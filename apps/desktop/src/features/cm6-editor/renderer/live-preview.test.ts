import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { Decoration, DecorationSet } from "@codemirror/view";
import { canShiftHeadingLabels, headingLabels, livePreview, livePreviewDecorationsForTest, quotePreviewField, setQuotePreviewEffect, syncedPreviewField, updateHeadingLabels, type QuotePreviewMap } from "./live-preview";
import { tablePreviewField } from "./table-preview";

function stateOf(doc: string, cursor = doc.length, quotes: QuotePreviewMap = new Map()): EditorState {
  let state = EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions: [markdown({ base: markdownLanguage }), quotePreviewField, syncedPreviewField] });
  if (quotes.size > 0) state = state.update({ effects: setQuotePreviewEffect.of(quotes) }).state;
  ensureSyntaxTree(state, state.doc.length, 5_000);
  return state;
}

interface Found { readonly from: number; readonly to: number; readonly decoration: Decoration }
function list(set: DecorationSet): Found[] {
  const out: Found[] = [];
  for (const cursor = set.iter(); cursor.value !== null; cursor.next()) out.push({ from: cursor.from, to: cursor.to, decoration: cursor.value });
  return out;
}
const lineClasses = (found: Found[], from: number): string[] => found
  .filter((item) => item.from === from && item.to === from && typeof item.decoration.spec.class === "string")
  .map((item) => item.decoration.spec.class as string);

const QUOTE = '<!-- maginalia:quote-ref v1 {"quoteId":"q1"} -->';
const INLINE = '<!-- maginalia:quote-ref v2 {"quoteId":"q2","display":"inline"} -->';

describe("live preview: quotations (EDT-19)", () => {
  it("indents `>` lines and hides their marks while the cursor is elsewhere", () => {
    const doc = "本文。\n\n> 一行目\n> 二行目\n\n末尾";
    const found = list(livePreviewDecorationsForTest(stateOf(doc)));
    const first = doc.indexOf("> 一行目");
    const second = doc.indexOf("> 二行目");
    expect(lineClasses(found, first)).toContain("cm-md-quote");
    expect(lineClasses(found, second)).toContain("cm-md-quote");
    const hidden = found.filter((item) => item.from !== item.to && item.decoration.spec.widget === undefined && item.decoration.spec.class === undefined);
    expect(hidden.map((item) => doc.slice(item.from, item.to))).toEqual(["> ", "> "]);
  });

  it("shows the `>` marks again when the cursor is in the quotation", () => {
    const doc = "> 一行目\n> 二行目\n\n末尾";
    const found = list(livePreviewDecorationsForTest(stateOf(doc, 3)));
    expect(found.some((item) => doc.slice(item.from, item.to) === "> ")).toBe(false);
  });

  it("indents a block QuoteRef that fills its line, not an inline one or one inside a sentence", () => {
    const doc = `${QUOTE}\n\n文の途中の${QUOTE}引用\n\n${INLINE}\n\n末尾`;
    const found = list(livePreviewDecorationsForTest(stateOf(doc)));
    expect(lineClasses(found, 0)).toContain("cm-mg-quote-line");
    expect(lineClasses(found, doc.indexOf("文の途中"))).not.toContain("cm-mg-quote-line");
    expect(lineClasses(found, doc.indexOf(INLINE))).not.toContain("cm-mg-quote-line");
  });

  it("follows the resolved display of the quotation", () => {
    const doc = `${QUOTE}\n\n末尾`;
    const found = list(livePreviewDecorationsForTest(stateOf(doc, doc.length, new Map([[QUOTE, { state: "resolved", display: "inline", text: "引用" }]]))));
    expect(lineClasses(found, 0)).not.toContain("cm-mg-quote-line");
  });
});

describe("live preview: 字下げなし `<<` (EDT-15)", () => {
  const widgets = (doc: string, cursor: number) => list(livePreviewDecorationsForTest(stateOf(doc, cursor)))
    .filter((item) => item.decoration.spec.widget !== undefined && doc.slice(item.from, item.to).startsWith("<<"));
  it("shows `<<` at a paragraph start as a chip while the cursor is elsewhere", () => {
    const doc = "本文。\n\n<< と述べている。\n\n末尾";
    expect(widgets(doc, doc.length).map((item) => doc.slice(item.from, item.to))).toEqual(["<< "]);
    expect(widgets(doc, doc.indexOf("<<") + 1)).toHaveLength(0);
  });
  it("leaves `<<` alone inside a paragraph, on a continuation line or before a heading", () => {
    const doc = "本文 << 途中\n<<続きの行\n\n<<# 見出し\n\n末尾";
    expect(widgets(doc, doc.length)).toHaveLength(0);
  });
});

// SYN-08, SYN-11: numbers and 傍点 in the editor.
describe("live preview: note numbers and 傍点 (#174)", () => {
  const chips = (doc: string, cursor?: number): string[] => list(livePreviewDecorationsForTest(stateOf(doc, cursor)))
    .map((item) => (item.decoration.spec.widget as { label?: string } | undefined)?.label).filter((label): label is string => label !== undefined);

  it("numbers inline and numbered notes together, page notes apart, and marks an unwritten body", () => {
    const doc = "あ^[一]い[^x]う^[_三][^y]\n\n[^x]: 二\n[^y]: \n\n末尾";
    expect(chips(doc)).toEqual(["注1", "注2", "脚注1", "注2", "[^y] の本文がまだありません"]);
  });
  it("shows the label itself where the cursor is", () => {
    expect(chips("い[^x]\n\n[^x]: 二\n\n末尾", 3)).toEqual(["注1"]);
  });
  it("survives a note, a link and marks that have no words yet", () => {
    for (const doc of ["^[]", "^[_]", "[](https://a.test)", "《《》》", "~~~~", "====", "<u></u>"]) {
      for (const cursor of [2, undefined]) expect(() => livePreviewDecorationsForTest(stateOf(`${doc}\n\n末尾`, cursor)), doc).not.toThrow();
    }
  });
  // NTB-07: the new marks in the writing view.
  it("shows strike, underline, highlight, check boxes and rules, and the raw marks under the cursor", () => {
    const doc = "~~消~~<u>線</u>==色== a == b `==c==`\n\n- [ ] まだ\n- [x] 済み\n\n---\n\n末尾";
    const found = (cursor?: number) => list(livePreviewDecorationsForTest(stateOf(doc, cursor)));
    const styled = found().flatMap((item) => (/cm-md-(?:strike|underline|highlight)/u.test(String(item.decoration.spec.class)) ? [`${item.decoration.spec.class}:${doc.slice(item.from, item.to)}`] : []));
    expect(styled).toEqual(["cm-md-strike:消", "cm-md-underline:線", "cm-md-highlight:色"]);
    const widgets = (cursor?: number) => found(cursor).filter((item) => item.decoration.spec.widget !== undefined).map((item) => doc.slice(item.from, item.to));
    expect(widgets()).toEqual(["- [ ]", "- [x]", "---"]);
    expect(widgets(doc.indexOf("[ ]") + 1)).not.toContain("- [ ]");
    expect(widgets(doc.indexOf("---") + 1)).not.toContain("---");
  });
  it("hides 《《 》》 away from the cursor only", () => {
    const doc = "《《傍点》》です\n\n末尾";
    const hidden = (cursor?: number): number => list(livePreviewDecorationsForTest(stateOf(doc, cursor))).filter((item) => item.from !== item.to && item.decoration.spec.class === undefined).length;
    expect(hidden()).toBe(2);
    expect(hidden(3)).toBe(0);
  });
});

describe("live preview: incremental chapter number labels (Issue 8)", () => {
  const opts = { enabled: true, separator: "-" as const };

  function edit(doc: string, from: number, to: number, insert: string) {
    const start = EditorState.create({ doc });
    const tr = start.update({ changes: { from, to, insert } });
    const previous = headingLabels(start, opts);
    return {
      start,
      next: tr.state,
      changes: tr.changes,
      previous,
      updated: updateHeadingLabels(previous, start, tr.state, tr.changes, opts),
      fresh: headingLabels(tr.state, opts)
    };
  }

  it("shifts positions for non-structural single-line prose edits", () => {
    const doc = "本文\n\n## 序論\n\n段落\n\n## 本論\n";
    const inserted = edit(doc, 2, 2, "を追記");
    expect(canShiftHeadingLabels(inserted.start, inserted.next, inserted.changes)).toBe(true);
    expect(inserted.updated).toEqual(inserted.fresh);
    expect(inserted.updated.map((label) => label.number)).toEqual(["1", "2"]);
    expect(inserted.updated[0]!.markFrom).toBe(inserted.previous[0]!.markFrom + 3);

    const deleted = edit(doc, 0, 1, "");
    expect(canShiftHeadingLabels(deleted.start, deleted.next, deleted.changes)).toBe(true);
    expect(deleted.updated).toEqual(deleted.fresh);
    expect(deleted.updated[0]!.markFrom).toBe(deleted.previous[0]!.markFrom - 1);
  });

  it("recomputes instead of leaving stale numbers for structural edits", () => {
    const cases: { name: string; doc: string; match: string; replace: string; expectedNumbers: (string | null)[] }[] = [
      { name: "turn prose into heading", doc: "本文\n\n## 本論\n", match: "本文", replace: "## 新章", expectedNumbers: ["1", "2"] },
      { name: "change heading level", doc: "## A\n\n## B\n", match: "## B", replace: "### B", expectedNumbers: ["1", "1-1"] },
      { name: "add >> escape", doc: "## A\n\n### A1\n\n## B\n", match: "## A", replace: "## >> A", expectedNumbers: [null, "1"] },
      { name: "remove >> escape", doc: "## >> A\n\n### A1\n\n## B\n", match: "## >> A", replace: "## A", expectedNumbers: ["1", "1-1", "2"] },
      { name: "add typed number", doc: "## A\n\n## B\n", match: "## A", replace: "## 1. A", expectedNumbers: ["2"] },
      { name: "remove typed number", doc: "## 1. A\n\n## B\n", match: "## 1. A", replace: "## A", expectedNumbers: ["1", "2"] },
      { name: "rename to unnumbered 注", doc: "## 序\n\n## 本論\n", match: "## 序", replace: "## 注", expectedNumbers: ["1"] },
      { name: "rename from unnumbered 注", doc: "## 注\n\n## 本論\n", match: "## 注", replace: "## 序", expectedNumbers: ["1", "2"] },
      { name: "rename to unnumbered 参考文献", doc: "## 結び\n\n## 補遺\n", match: "## 結び", replace: "## 参考文献", expectedNumbers: ["1"] },
      { name: "delete # from heading", doc: "## A\n\n## B\n", match: "## A", replace: "A", expectedNumbers: ["1"] },
      { name: "insert newline", doc: "本文\n\n## A\n", match: "本", replace: "本\n", expectedNumbers: ["1"] },
      { name: "delete newline", doc: "本文\n## A\n", match: "\n", replace: "", expectedNumbers: [] },
      { name: "replace multi-line range with same line count", doc: "a\nb\n## A\n", match: "a\nb", replace: "c\nd", expectedNumbers: ["1"] },
      { name: "add backtick fence", doc: "x\n## A\n", match: "x", replace: "```", expectedNumbers: [] },
      { name: "remove backtick fence", doc: "```\n## A\n```", match: "```", replace: "", expectedNumbers: ["1"] },
      { name: "add tilde fence", doc: "x\n## A\n", match: "x", replace: "~~~", expectedNumbers: [] },
      { name: "add front matter delimiter", doc: "title: t\n## A\n---\n## B\n", match: "title: t", replace: "---", expectedNumbers: ["1"] },
      { name: "close front matter with ...", doc: "---\ntitle: t\n\n## A\n", match: "t\n\n", replace: "t\n...\n", expectedNumbers: ["1"] }
    ];

    for (const item of cases) {
      const from = item.doc.indexOf(item.match);
      const result = edit(item.doc, from, from + item.match.length, item.replace);
      expect(canShiftHeadingLabels(result.start, result.next, result.changes), item.name).toBe(false);
      expect(result.updated, item.name).toEqual(result.fresh);
      expect(result.updated.map((label) => label.number), item.name).toEqual(item.expectedNumbers);
    }
  });
});


/** The text, class and title of every widget, drawn into a stand-in for the DOM. */
function drawn(doc: string, cursor = doc.length, quotes: QuotePreviewMap = new Map()) {
  const element = () => {
    const made = { className: "", textContent: "", title: "", dataset: {} as Record<string, string>,
      setAttribute: () => undefined, addEventListener: () => undefined,
      append: (...children: { textContent: string }[]) => { for (const child of children) made.textContent += child.textContent; } };
    return made;
  };
  vi.stubGlobal("document", { createElement: element });
  return list(livePreviewDecorationsForTest(stateOf(doc, cursor, quotes)))
    .filter((item) => item.decoration.spec.widget !== undefined)
    .map((item) => (item.decoration.spec.widget as { toDOM(): ReturnType<typeof element> }).toDOM());
}

describe("live preview: quotations in the sentence (QIN-02, QIN-04)", () => {
  it("draws an inline quotation inline with a dotted underline", () => {
    const [widget] = drawn(`彼は${INLINE}と言う。`, 0, new Map([[INLINE, { state: "resolved", display: "inline", text: "思想" }]]));
    expect(widget).toMatchObject({ className: "cm-mg-quote", textContent: "「思想」", dataset: { quoteDisplay: "inline", quoteState: "resolved" } });
    const css = readFileSync(new URL("./cm6-editor.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.cm-mg-quote\[data-quote-display="inline"\] \{[^}]*border-bottom: 1px dotted/u);
  });

  it("draws a stale excerpt as unresolved", () => {
    const [widget] = drawn(`彼は${INLINE}と言う。`, 0, new Map([[INLINE, { state: "unresolved", display: "inline", reason: "引用元の文が変わった" }]]));
    expect(widget).toMatchObject({ textContent: "〔引用：未解決〕", title: "引用元の文が変わった" });
  });
});

describe("live preview: Markdown marks (EDT-03)", () => {
  const doc = "# 見出し\n\n*斜* と **太** と `code` と [名](https://a.test)\n\n```\nx\n```\n\n末尾";
  const hidden = (cursor: number): string[] => list(livePreviewDecorationsForTest(stateOf(doc, cursor)))
    .filter((item) => item.from !== item.to && item.decoration.spec.widget === undefined && item.decoration.spec.class === undefined)
    .map((item) => doc.slice(item.from, item.to));

  it("hides the marks of headings, emphasis, code and links, and gives fences their line look", () => {
    expect(hidden(doc.length)).toEqual(["# ", "*", "*", "**", "**", "`", "`", "[", "](https://a.test)"]);
    const found = list(livePreviewDecorationsForTest(stateOf(doc)));
    expect(lineClasses(found, doc.indexOf("```"))).toContain("cm-md-fence");
    expect(lineClasses(found, doc.indexOf("x\n"))).toContain("cm-md-fence");
  });

  it("shows the marks only of the element that the cursor touches", () => {
    expect(hidden(doc.indexOf("太"))).toEqual(["# ", "*", "*", "`", "`", "[", "](https://a.test)"]);
  });
});

describe("live preview: MAGINALIA markers (EDT-04)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows a resolved quotation with its source, and an unresolved one as such", () => {
    const doc = `${QUOTE}\n\n末尾`;
    expect(drawn(doc, doc.length, new Map([[QUOTE, { state: "resolved", text: "引用文", provenance: "山田、『本』、p.1" }]]))[0]!.textContent)
      .toBe("「引用文」（山田、『本』、p.1）");
    expect(drawn(doc, doc.length, new Map([[QUOTE, { state: "unresolved" }]]))[0]!.textContent).toBe("〔引用：未解決〕");
  });

  it("labels a synced block marker inside a sentence with its target", () => {
    expect(drawn('前 <!-- maginalia:synced-block v1 {"target":"1.md"} --> 後\n\n末尾')[0]!.textContent).toBe("⧉ 同期ブロック：1.md");
  });
});

describe("live preview: lists and images (EDT-10)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const doc = "- 一\n  * 二\n    + 三\n\n![図の説明](a.png)\n\n末尾";

  it("shows bullets by depth and an image as a chip", () => {
    const widgets = drawn(doc).map((item) => item.textContent);
    expect(widgets.slice(0, 3)).toEqual(["•", "◦", "▪"]);
    expect(widgets[3]).toContain("🖼 図の説明");
  });

  it("returns to the marks where the cursor touches", () => {
    expect(drawn(doc, 0).map((item) => item.textContent).slice(0, 2)).toEqual(["◦", "▪"]);
    expect(drawn(doc, doc.indexOf("図の説明"))).toHaveLength(3);
  });
});

describe("live preview off (EDT-13)", () => {
  it("adds nothing, so a table stays as its text", () => {
    const state = EditorState.create({ doc: "| a |\n|---|\n| 1 |", extensions: [livePreview(false)] });
    expect(livePreview(false)).toEqual([]);
    expect(state.field(tablePreviewField, false)).toBeUndefined();
  });
});
