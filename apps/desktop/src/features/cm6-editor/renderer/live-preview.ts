/**
 * Live preview decorations for the CodeMirror Markdown surface (0.2.5, #77/#72; lists, rules and images 0.2.6). The document text is never
 * changed: Markdown marks are hidden or styled with decorations, and the raw text returns wherever the
 * selection touches a construct. MAGINALIA markers (QuoteRef, Synced Block) are atomic widgets, so they are
 * selected, moved, deleted and undone as one unit.
 */
import { syntaxTree } from "@codemirror/language";
import { type ChangeDesc, type EditorState, type Extension, Facet, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { numberNotes, type NoteNumbers } from "../../special-syntax/shared/numbered-notes";
import { parseSpecialSyntax, type SpecialSyntaxSpan } from "../../special-syntax/shared/special-syntax";
import { tablePreview } from "./table-preview";
import { findMediaReferences } from "../../image-size/shared/media-size";
import { imageOnlyTargets } from "../../image-size/shared/image-align";
import { editorImageAlign, ImageWidget, mediaPreviewField, setMediaPreviewEffect } from "./image-preview";
import { isBodyParagraphLine, noIndentMarkLength } from "../../paragraph-indent/shared/no-indent";
import { headingLines, headingNumbers, parseHeadingMark, type HeadingNumberOptions } from "../../chapter-outline/shared/numbering";

export interface QuotePreview {
  readonly state: "resolved" | "unresolved";
  readonly display?: "block" | "inline";
  readonly text?: string;
  readonly provenance?: string;
  readonly reason?: string;
}

export type QuotePreviewMap = ReadonlyMap<string, QuotePreview>;

export const setQuotePreviewEffect = StateEffect.define<QuotePreviewMap>();

export const quotePreviewField = StateField.define<QuotePreviewMap>({
  create: () => new Map(),
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setQuotePreviewEffect)) return effect.value;
    return value;
  }
});

/** What the live preview shows for one Synced Block marker: the child document, read only (0.2.16). Never written to the parent. */
export interface SyncedBlockPreview {
  readonly state: "resolved" | "unresolved";
  /** Child document name; empty falls back to the marker's target. */
  readonly label: string;
  /** Why the block could not be shown (missing, cycle, outside the Project...). */
  readonly message?: string;
  /** Changes whenever the child's shown content changes; an equal signature keeps the rendered widget. */
  readonly signature: string;
  /** Fills the card body with the child's read-only rendering. */
  readonly renderBody?: (container: HTMLElement) => void;
  /** Opens the source document through `maginalia.syncedBlock.openSource`. */
  readonly open?: () => void;
}

export type SyncedPreviewMap = ReadonlyMap<string, SyncedBlockPreview>;

export const setSyncedPreviewEffect = StateEffect.define<SyncedPreviewMap>();

export const syncedPreviewField = StateField.define<SyncedPreviewMap>({
  create: () => new Map(),
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setSyncedPreviewEffect)) return effect.value;
    return value;
  }
});

const MARKER = /<!-- maginalia:(quote-ref|synced-block) v\d+ [^\n]*?-->/gu;

export interface MarkerRange {
  readonly from: number;
  readonly to: number;
  readonly kind: "quote-ref" | "synced-block";
  readonly marker: string;
}

export function findMaginaliaMarkers(text: string): MarkerRange[] {
  const result: MarkerRange[] = [];
  for (const match of text.matchAll(MARKER)) {
    result.push({ from: match.index, to: match.index + match[0].length, kind: match[1] as MarkerRange["kind"], marker: match[0] });
  }
  return result;
}

/** 0.2.7: inline QuoteRefs read inside the sentence; block ones keep the card look (and the quotation indent). */
function quoteDisplay(marker: string, quote: QuotePreview | undefined): "block" | "inline" {
  return quote?.display ?? (/maginalia:quote-ref v2 [^\n]*"display":"inline"/u.test(marker) ? "inline" : "block");
}

const quoteLine = Decoration.line({ class: "cm-mg-quote-line" });

class QuoteWidget extends WidgetType {
  public constructor(private readonly marker: string, private readonly quote: QuotePreview | undefined) { super(); }
  public override eq(other: QuoteWidget): boolean {
    return other.marker === this.marker && other.quote?.state === this.quote?.state && other.quote?.text === this.quote?.text
      && other.quote?.provenance === this.quote?.provenance && other.quote?.display === this.quote?.display
      && other.quote?.reason === this.quote?.reason;
  }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-mg-quote";
    element.dataset.quoteState = this.quote?.state ?? "pending";
    element.dataset.quoteDisplay = quoteDisplay(this.marker, this.quote);
    if (this.quote?.state === "resolved") {
      element.textContent = `「${this.quote.text ?? ""}」`;
      if (this.quote.provenance !== undefined) {
        const cue = document.createElement("span");
        cue.className = "cm-mg-quote-cue";
        cue.textContent = `（${this.quote.provenance}）`;
        element.append(cue);
      }
      element.title = "引用（QuoteRef）。一つのまとまりとして選択・削除できます。";
    } else {
      element.textContent = this.quote === undefined ? "〔引用〕" : "〔引用：未解決〕";
      element.title = this.quote?.reason ?? "引用（QuoteRef）を確認しています。";
    }
    return element;
  }
  public override ignoreEvent(): boolean { return false; }
}

function syncedTarget(marker: string): string {
  try {
    const json = /\{.*\}/u.exec(marker)?.[0];
    const parsed = json === undefined ? null : JSON.parse(json) as { target?: unknown };
    if (typeof parsed?.target === "string") return parsed.target;
  } catch { /* show the generic label */ }
  return "";
}

class SyncedBlockWidget extends WidgetType {
  public constructor(private readonly marker: string, private readonly preview: SyncedBlockPreview | undefined, private readonly block: boolean) { super(); }
  public override eq(other: SyncedBlockWidget): boolean {
    return other.marker === this.marker && other.block === this.block && other.preview?.signature === this.preview?.signature;
  }
  public toDOM(): HTMLElement {
    const preview = this.preview;
    const target = syncedTarget(this.marker);
    if (preview === undefined || !this.block) {
      // Pending, or the marker sits inside a line: keep the compact label (clicking a resolved one opens the source).
      const element = document.createElement("span");
      element.className = "cm-mg-synced";
      const name = preview?.label || target;
      element.textContent = name.length > 0 ? `⧉ 同期ブロック：${name}` : "⧉ 同期ブロック";
      if (preview?.open !== undefined) {
        element.dataset.syncedOpenable = "true";
        element.title = "クリックで参照元を開きます。";
        element.addEventListener("click", () => preview.open?.());
      }
      return element;
    }
    const name = preview.label || target;
    const card = document.createElement("div");
    card.className = "cm-mg-synced cm-mg-synced-card";
    card.dataset.syncedState = preview.state;
    card.tabIndex = 0;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", `同期ブロック：${name}（読み取り専用）${preview.open === undefined ? "" : "。Mod+Enter で参照元を開きます"}`);
    const header = document.createElement("div");
    header.className = "cm-mg-synced-header";
    const label = document.createElement("span");
    label.className = "cm-mg-synced-label";
    label.textContent = `⧉ ${name.length > 0 ? name : "同期ブロック"}`;
    header.append(label);
    if (preview.open !== undefined) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "cm-mg-synced-open";
      open.textContent = "参照元を開く";
      open.addEventListener("click", (event) => { event.stopPropagation(); preview.open?.(); });
      header.append(open);
    }
    card.append(header);
    if (preview.state === "resolved" && preview.renderBody !== undefined) {
      const body = document.createElement("div");
      body.className = "cm-mg-synced-body";
      try { preview.renderBody(body); } catch { body.textContent = "同期ブロックを表示できませんでした。"; }
      card.append(body);
    } else {
      const message = document.createElement("p");
      message.className = "cm-mg-synced-message";
      message.textContent = preview.message ?? "同期ブロックを表示できません。";
      card.append(message);
    }
    if (preview.open !== undefined) {
      card.addEventListener("click", (event) => {
        if (event.target instanceof Element && event.target.closest("a, button, input, textarea")) return;
        preview.open?.();
      });
      card.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.target !== card) return;
        event.preventDefault();
        event.stopPropagation();
        preview.open?.();
      });
    }
    return card;
  }
  // The widget handles its own clicks and keys; the editor must not move the cursor into the atomic marker.
  public override ignoreEvent(): boolean { return true; }
}

/** EDT-15: `<<` at a paragraph start shown as a small chip while the cursor is elsewhere on that line. */
class NoIndentWidget extends WidgetType {
  public override eq(): boolean { return true; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-mg-no-indent";
    element.textContent = "字下げなし";
    element.title = "この段落は書き出しで字下げしません（行頭の << 。カーソルを置くと記号が見えます）。";
    return element;
  }
}

class ChapterNumberWidget extends WidgetType {
  public constructor(private readonly number: string) { super(); }
  public override eq(other: ChapterNumberWidget): boolean { return other.number === this.number; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-mg-chapter-number";
    element.textContent = `${this.number}\u3000`;
    element.title = "章番号（見出しの階層から自動で付きます。原稿には書かれません）";
    return element;
  }
}

class RubyWidget extends WidgetType {
  public constructor(private readonly base: string, private readonly ruby: readonly string[], private readonly mono: boolean) { super(); }
  public override eq(other: RubyWidget): boolean {
    return other.base === this.base && other.mono === this.mono && other.ruby.join("|") === this.ruby.join("|");
  }
  public toDOM(): HTMLElement {
    const element = document.createElement("ruby");
    element.className = "cm-mg-ruby";
    const pairs = this.mono ? Array.from(this.base).map((char, index) => [char, this.ruby[index] ?? ""]) : [[this.base, this.ruby.join("")]];
    for (const [base, ruby] of pairs) {
      element.append(document.createTextNode(base!));
      const rt = document.createElement("rt");
      rt.textContent = ruby!;
      element.append(rt);
    }
    return element;
  }
}

class NoteCallWidget extends WidgetType {
  /** `label` is what the reader sees, for example 注3 or 注3（本文がまだありません）. */
  public constructor(private readonly label: string) { super(); }
  public override eq(other: NoteCallWidget): boolean { return other.label === this.label; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-mg-note-call";
    element.textContent = this.label;
    element.title = "番号は、この文書を書き出したときの注の順番です。";
    return element;
  }
}

class BulletWidget extends WidgetType {
  public constructor(private readonly depth: number) { super(); }
  public override eq(other: BulletWidget): boolean { return other.depth === this.depth; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-bullet";
    element.textContent = this.depth % 3 === 0 ? "•" : this.depth % 3 === 1 ? "◦" : "▪";
    return element;
  }
}

class TaskWidget extends WidgetType {
  public constructor(private readonly checked: boolean) { super(); }
  public override eq(other: TaskWidget): boolean { return other.checked === this.checked; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-task";
    element.textContent = this.checked ? "☑" : "☐";
    element.setAttribute("aria-label", this.checked ? "済み" : "まだ");
    return element;
  }
}

class RuleWidget extends WidgetType {
  public override eq(): boolean { return true; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-hr-rule";
    element.setAttribute("aria-label", "区切り線");
    return element;
  }
}

const hidden = Decoration.replace({});

function selectionTouches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

function lineDecorationsFor(state: EditorState, from: number, to: number, decoration: Decoration, out: Range<Decoration>[]): void {
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(Math.max(from, to)).number;
  for (let line = first; line <= last; line += 1) out.push(decoration.range(state.doc.line(line).from));
}

function noNewline(state: EditorState, from: number, to: number): boolean {
  return !state.doc.sliceString(from, to).includes("\n");
}

function buildMarkdown(state: EditorState, visibleRanges: readonly { readonly from: number; readonly to: number }[], out: Range<Decoration>[]): void {
  for (const { from, to } of visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const heading = /^ATXHeading([1-6])$/u.exec(name);
        if (heading !== null) {
          out.push(Decoration.line({ class: `cm-md-h cm-md-h${heading[1]}` }).range(state.doc.lineAt(node.from).from));
          if (!selectionTouches(state, node.from, node.to)) {
            const mark = node.node.getChild("HeaderMark");
            if (mark !== null) {
              const end = Math.min(node.to, state.doc.sliceString(mark.to, mark.to + 1) === " " ? mark.to + 1 : mark.to);
              out.push(hidden.range(mark.from, end));
            }
          }
          return;
        }
        if (name === "Emphasis" || name === "StrongEmphasis" || name === "InlineCode") {
          const className = name === "Emphasis" ? "cm-md-em" : name === "StrongEmphasis" ? "cm-md-strong" : "cm-md-code";
          out.push(Decoration.mark({ class: className }).range(node.from, node.to));
          if (!selectionTouches(state, node.from, node.to)) {
            const markName = name === "InlineCode" ? "CodeMark" : "EmphasisMark";
            for (const mark of node.node.getChildren(markName)) if (noNewline(state, mark.from, mark.to)) out.push(hidden.range(mark.from, mark.to));
          }
          return name === "InlineCode" ? false : undefined;
        }
        if (name === "Link") {
          // `[^1]` is a note reference (buildNumberedNotes), not a link.
          if (state.doc.sliceString(node.from, node.from + 2) === "[^") return false;
          const marks = node.node.getChildren("LinkMark");
          const url = node.node.getChild("URL");
          if (marks.length >= 2 && noNewline(state, node.from, node.to)) {
            if (marks[0]!.to < marks[1]!.from) out.push(Decoration.mark({ class: "cm-md-link" }).range(marks[0]!.to, marks[1]!.from));
            if (!selectionTouches(state, node.from, node.to)) {
              out.push(hidden.range(marks[0]!.from, marks[0]!.to));
              out.push(hidden.range(marks[1]!.from, Math.max(marks[1]!.to, url?.to ?? 0, marks[marks.length - 1]!.to)));
            }
          }
          return false;
        }
        if (name === "ListMark") {
          const list = node.node.parent?.parent;
          const task = node.node.parent?.getChild("Task")?.getChild("TaskMarker");
          if (task && !selectionTouches(state, node.from, task.to) && noNewline(state, node.from, task.to)) {
            out.push(Decoration.replace({ widget: new TaskWidget(/x/iu.test(state.doc.sliceString(task.from, task.to))) }).range(node.from, task.to));
            return false;
          }
          if (list?.name === "BulletList" && !selectionTouches(state, node.from, node.to) && noNewline(state, node.from, node.to)) {
            let depth = 0;
            for (let parent = list.parent; parent !== null; parent = parent.parent) if (parent.name === "BulletList" || parent.name === "OrderedList") depth += 1;
            out.push(Decoration.replace({ widget: new BulletWidget(depth) }).range(node.from, node.to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-list-mark" }).range(node.from, node.to));
          }
          return false;
        }
        if (name === "HorizontalRule") {
          out.push(Decoration.line({ class: "cm-md-hr" }).range(state.doc.lineAt(node.from).from));
          if (!selectionTouches(state, node.from, node.to) && noNewline(state, node.from, node.to)) {
            out.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
          }
          return false;
        }
        if (name === "Image") {
          // The notation shows only while the selection is inside it: a caret right after the image keeps the image (EDT-16).
          const inside = state.selection.ranges.some((range) => range.from < node.to && range.to > node.from && (range.from > node.from || range.to < node.to || !range.empty));
          if (!inside && noNewline(state, node.from, node.to)) {
            // `![[path|50%]]` (the Project asset notation) and `![説明|50%](path)` (EDT-14).
            const [reference] = findMediaReferences(state.doc.sliceString(node.from, node.to));
            if (reference !== undefined && reference.to === node.to - node.from) {
              const align = editorImageAlign(state, reference.target);
              const dataUrl = state.field(mediaPreviewField, false)?.get(reference.target);
              out.push(Decoration.replace({ widget: new ImageWidget(reference.alt, reference.target, reference.size, dataUrl, align) }).range(node.from, node.to));
              // An image-only line is placed as the typesetting places it (EDT-16).
              const line = state.doc.lineAt(node.from);
              if (align !== null && imageOnlyTargets(line.text, findMediaReferences(line.text))?.[0] === reference.target) {
                out.push(Decoration.line({ class: `cm-mg-image-line cm-mg-align-${align}` }).range(line.from));
              }
            }
          }
          return false;
        }
        if (name === "Blockquote") {
          lineDecorationsFor(state, node.from, node.to, Decoration.line({ class: "cm-md-quote" }), out);
          // The quotation is shown by its indent; the `>` marks come back while the cursor is in it.
          if (!selectionTouches(state, node.from, node.to)) {
            node.node.cursor().iterate((child) => {
              if (child.name !== "QuoteMark") return undefined;
              const end = state.doc.sliceString(child.to, child.to + 1) === " " ? child.to + 1 : child.to;
              if (noNewline(state, child.from, end)) out.push(hidden.range(child.from, end));
              return false;
            });
          }
          return undefined;
        }
        if (name === "FencedCode") {
          lineDecorationsFor(state, node.from, node.to, Decoration.line({ class: "cm-md-fence" }), out);
          return false;
        }
        return undefined;
      }
    });
  }
}

/** EDT-15: `<<` at the start of a body paragraph (first line after a blank line) becomes the 字下げなし chip. */
function buildNoIndent(state: EditorState, visibleRanges: readonly { readonly from: number; readonly to: number }[], out: Range<Decoration>[]): void {
  for (const { from, to } of visibleRanges) {
    for (let number = state.doc.lineAt(from).number; number <= state.doc.lineAt(to).number; number += 1) {
      const line = state.doc.line(number);
      const length = noIndentMarkLength(line.text);
      if (length === 0 || !isBodyParagraphLine(line.text.slice(length))) continue;
      if (number > 1 && state.doc.line(number - 1).text.trim().length > 0) continue;
      if (selectionTouches(state, line.from, line.from + length)) out.push(Decoration.mark({ class: "cm-mg-syntax-mark" }).range(line.from, line.from + length));
      else out.push(Decoration.replace({ widget: new NoIndentWidget() }).range(line.from, line.from + length));
    }
  }
}

const PLACEMENT_LABEL = { default: "注", head: "頭注", foot: "脚注" } as const;

/** `[^1]` and the label of its body `[^1]:` show the running number while the cursor is elsewhere (#174). */
function buildNumberedNotes(state: EditorState, notes: NoteNumbers, out: Range<Decoration>[]): void {
  const chip = (from: number, to: number, label: string): void => {
    if (!selectionTouches(state, from, to)) out.push(Decoration.replace({ widget: new NoteCallWidget(label) }).range(from, to));
  };
  const byId = new Map<string, number[]>();
  for (const reference of notes.references) {
    const number = notes.numbers.get(reference.from);
    if (number === undefined) continue;
    byId.set(reference.id, [...byId.get(reference.id) ?? [], number]);
    chip(reference.from, reference.to, `注${number}`);
  }
  for (const definition of notes.definitions.values()) {
    if (definition.body.length === 0) chip(definition.from, definition.labelTo, `[^${definition.id}] の本文がまだありません`);
    else if (byId.has(definition.id)) chip(definition.from, definition.labelTo, `注${byId.get(definition.id)!.join("・")}`);
  }
}

function buildSpecial(state: EditorState, spans: readonly SpecialSyntaxSpan[], notes: NoteNumbers, out: Range<Decoration>[]): void {
  buildNumberedNotes(state, notes, out);
  for (const span of spans) {
    if (span.kind === "retreat-paragraph") {
      lineDecorationsFor(state, span.from, span.to, Decoration.line({ class: "cm-mg-retreat" }), out);
      out.push(Decoration.mark({ class: "cm-mg-retreat-mark" }).range(span.markerTo - 2, span.markerTo));
    } else if (span.kind === "retreat-inline") {
      out.push(Decoration.mark({ class: "cm-mg-memo" }).range(span.from, span.to));
    } else if (span.kind === "note") {
      // A note just inserted has no body yet; an empty mark would stop the whole preview.
      if (span.bodyFrom < span.bodyTo) out.push(Decoration.mark({ class: "cm-mg-note" }).range(span.bodyFrom, span.bodyTo));
      if (!selectionTouches(state, span.from, span.to) && noNewline(state, span.from, span.bodyFrom)) {
        out.push(Decoration.replace({ widget: new NoteCallWidget(`${PLACEMENT_LABEL[span.placement]}${notes.numbers.get(span.from) ?? ""}`) }).range(span.from, span.bodyFrom));
        out.push(hidden.range(span.bodyTo, span.to));
      } else {
        out.push(Decoration.mark({ class: "cm-mg-syntax-mark" }).range(span.from, span.bodyFrom));
        out.push(Decoration.mark({ class: "cm-mg-syntax-mark" }).range(span.bodyTo, span.to));
      }
    } else if (span.kind === "bouten" || span.kind === "mark") {
      out.push(Decoration.mark({ class: span.kind === "bouten" ? "cm-mg-bouten" : `cm-md-${span.mark}` }).range(span.bodyFrom, span.bodyTo));
      const marks = selectionTouches(state, span.from, span.to) ? Decoration.mark({ class: "cm-mg-syntax-mark" }) : hidden;
      out.push(marks.range(span.from, span.bodyFrom), marks.range(span.bodyTo, span.to));
    } else if (span.kind === "ruby") {
      if (!selectionTouches(state, span.from, span.to)) {
        out.push(Decoration.replace({ widget: new RubyWidget(span.base, span.ruby, span.mono) }).range(span.from, span.to));
      } else {
        out.push(Decoration.mark({ class: "cm-mg-syntax-mark" }).range(span.baseTo, span.to));
      }
    }
  }
}

export interface HeadingLabel { readonly markFrom: number; readonly markTo: number; readonly number: string | null }

/** The chapter number and the `>>` escape of every heading that has one, by document position. */
export function headingLabels(state: EditorState, options: HeadingNumberOptions, text = state.doc.toString()): HeadingLabel[] {
  const headings = headingLines(text.split("\n"));
  const numbers = headingNumbers(headings, options);
  return headings.flatMap((heading, index) => {
    const { markLength } = parseHeadingMark(heading.content);
    const number = numbers[index]!;
    if (markLength === 0 && number === null) return [];
    const markFrom = state.doc.line(heading.line + 1).from + heading.contentStart;
    return [{ markFrom, markTo: markFrom + markLength, number }];
  });
}

const STRUCTURAL_HEADING_LINE = /^\uFEFF?(?: {0,3}#|[ \t]*(?:```|~~~|---|\.\.\.))/u;

/** True when every changed range stays inside one non-heading, non-fence, non-front-matter line without line breaks. */
export function canShiftHeadingLabels(startState: EditorState, state: EditorState, changes: ChangeDesc): boolean {
  if (startState.doc.lines !== state.doc.lines) return false;
  let safe = true;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (!safe) return;
    const beforeStart = startState.doc.lineAt(fromA);
    const beforeEnd = startState.doc.lineAt(toA);
    const afterStart = state.doc.lineAt(fromB);
    const afterEnd = state.doc.lineAt(toB);
    if (beforeStart.number !== beforeEnd.number || afterStart.number !== afterEnd.number) {
      safe = false;
      return;
    }
    if (startState.doc.sliceString(fromA, toA).includes("\r") || state.doc.sliceString(fromB, toB).includes("\r")) {
      safe = false;
      return;
    }
    if (STRUCTURAL_HEADING_LINE.test(beforeStart.text) || STRUCTURAL_HEADING_LINE.test(afterStart.text)) {
      safe = false;
    }
  });
  return safe;
}

/** Shifts existing heading labels on safe single-line prose edits, otherwise recomputes them from scratch. */
export function updateHeadingLabels(
  previous: readonly HeadingLabel[],
  startState: EditorState,
  state: EditorState,
  changes: ChangeDesc,
  options: HeadingNumberOptions,
  text?: string
): HeadingLabel[] {
  if (!canShiftHeadingLabels(startState, state, changes)) return headingLabels(state, options, text);
  return previous.map((label) => ({
    markFrom: changes.mapPos(label.markFrom),
    markTo: changes.mapPos(label.markTo),
    number: label.number
  }));
}

function buildHeadingLabels(state: EditorState, labels: readonly HeadingLabel[], visibleRanges: readonly { readonly from: number; readonly to: number }[], out: Range<Decoration>[]): void {
  for (const { from, to } of visibleRanges) {
    for (const label of labels) {
      if (label.markFrom < from || label.markFrom > to) continue;
      if (label.number !== null) out.push(Decoration.widget({ widget: new ChapterNumberWidget(label.number), side: -1 }).range(label.markFrom));
      if (label.markTo === label.markFrom) continue;
      const line = state.doc.lineAt(label.markFrom);
      out.push((selectionTouches(state, line.from, line.to) ? Decoration.mark({ class: "cm-mg-syntax-mark" }) : hidden).range(label.markFrom, label.markTo));
    }
  }
}

/** Off unless the host sets the chapter number settings. */
const headingNumberOptions = Facet.define<HeadingNumberOptions, HeadingNumberOptions>({ combine: (values) => values[0] ?? { enabled: false, separator: "-" } });

/** Atomic MAGINALIA marker widgets; kept in a field so `atomicRanges` sees them even off screen. */
function markerDecorations(state: EditorState): DecorationSet {
  const quotes = state.field(quotePreviewField, false) ?? new Map();
  const synced = state.field(syncedPreviewField, false) ?? new Map();
  const ranges: Range<Decoration>[] = [];
  for (const marker of findMaginaliaMarkers(state.doc.sliceString(0))) {
    const fillsLine = state.doc.lineAt(marker.from).from === marker.from && state.doc.lineAt(marker.to).to === marker.to;
    if (marker.kind === "quote-ref") {
      const quote = quotes.get(marker.marker);
      ranges.push(Decoration.replace({ widget: new QuoteWidget(marker.marker, quote) }).range(marker.from, marker.to));
      // A block quotation on its own line is indented like a `>` quotation (and like the export's blockquote).
      if (fillsLine && quoteDisplay(marker.marker, quote) === "block") ranges.push(quoteLine.range(marker.from));
      continue;
    }
    // Only a marker that fills its line becomes a block card; one inside a sentence stays a compact label.
    ranges.push(Decoration.replace({ widget: new SyncedBlockWidget(marker.marker, synced.get(marker.marker), fillsLine), block: fillsLine }).range(marker.from, marker.to));
  }
  return Decoration.set(ranges, true);
}

const markerField = StateField.define<DecorationSet>({
  create: (state) => markerDecorations(state),
  update(value, transaction) {
    if (transaction.docChanged || transaction.effects.some((effect) => effect.is(setQuotePreviewEffect) || effect.is(setSyncedPreviewEffect))) return markerDecorations(transaction.state);
    return value;
  },
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))]
});

/** SYN-12: off when every note is a page note, so all of them share one series of numbers. */
const collectedNotes = Facet.define<boolean, boolean>({ combine: (values) => values[0] ?? true });

const livePreviewPlugin = ViewPlugin.fromClass(class {
  public decorations: DecorationSet;
  private spans: SpecialSyntaxSpan[];
  private notes: NoteNumbers;
  private headings: HeadingLabel[];

  public constructor(view: EditorView) {
    const text = view.state.doc.toString();
    this.spans = parseSpecialSyntax(text);
    this.notes = numberNotes(text, this.spans, view.state.facet(collectedNotes));
    this.headings = headingLabels(view.state, view.state.facet(headingNumberOptions), text);
    this.decorations = this.build(view);
  }

  public update(update: ViewUpdate): void {
    const options = update.state.facet(headingNumberOptions);
    const optionsChanged = options !== update.startState.facet(headingNumberOptions);
    const collected = update.state.facet(collectedNotes);
    const renumber = update.docChanged || collected !== update.startState.facet(collectedNotes);
    if (renumber) {
      const text = update.state.doc.toString();
      this.spans = parseSpecialSyntax(text);
      this.notes = numberNotes(text, this.spans, collected);
      if (optionsChanged) this.headings = headingLabels(update.state, options, text);
      else if (update.docChanged) this.headings = updateHeadingLabels(this.headings, update.startState, update.state, update.changes, options, text);
    } else if (optionsChanged) {
      this.headings = headingLabels(update.state, options);
      this.decorations = this.build(update.view);
    }
    if (renumber || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)
      || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(setMediaPreviewEffect)))) {
      this.decorations = this.build(update.view);
    }
  }

  private build(view: EditorView): DecorationSet {
    const out: Range<Decoration>[] = [];
    buildMarkdown(view.state, view.visibleRanges, out);
    buildNoIndent(view.state, view.visibleRanges, out);
    buildSpecial(view.state, this.spans, this.notes, out);
    buildHeadingLabels(view.state, this.headings, view.visibleRanges, out);
    try {
      return Decoration.set(out, true);
    } catch {
      // Overlapping replace ranges are a bug, never a reason to lose the editor.
      return Decoration.none;
    }
  }
}, { decorations: (plugin) => plugin.decorations });

/** For tests: the decorations the live preview builds for the whole document (no view, no DOM). */
export function livePreviewDecorationsForTest(state: EditorState, numbers: HeadingNumberOptions = { enabled: false, separator: "-" }): DecorationSet {
  const out: Range<Decoration>[] = [];
  const text = state.doc.toString();
  const spans = parseSpecialSyntax(text);
  buildHeadingLabels(state, headingLabels(state, numbers, text), [{ from: 0, to: state.doc.length }], out);
  buildMarkdown(state, [{ from: 0, to: state.doc.length }], out);
  buildNoIndent(state, [{ from: 0, to: state.doc.length }], out);
  buildSpecial(state, spans, numberNotes(text, spans), out);
  return Decoration.set([...out, ...rangesOf(markerDecorations(state))], true);
}

function rangesOf(set: DecorationSet): Range<Decoration>[] {
  const out: Range<Decoration>[] = [];
  const cursor = set.iter();
  for (; cursor.value !== null; cursor.next()) out.push(cursor.value.range(cursor.from, cursor.to));
  return out;
}

/** Live preview on: hidden marks, styled headings, ruby/note widgets and atomic markers. Off = raw Markdown. */
export function livePreview(enabled: boolean, collected = true, numbers: HeadingNumberOptions = { enabled: false, separator: "-" }): Extension {
  return enabled ? [collectedNotes.of(collected), headingNumberOptions.of(numbers), markerField, livePreviewPlugin, tablePreview()] : [];
}

export { mediaPreviewField, setMediaPreviewEffect, type MediaPreviewMap } from "./image-preview";
