/**
 * CodeMirror 6 Markdown surface: the only editor engine (Monaco was removed, #72). Implements the WritingSurface
 * contract: UTF-16 offsets over the file text (real line endings, BOM kept as metadata, not as an editable character),
 * revision-checked edits through `applyEdit`, and one undo step per applied edit.
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { history, historyField, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { standardKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type Extension, type Text, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers, placeholder } from "@codemirror/view";
import type { WritingSurface, WritingTextLineEnding, WritingTextRange } from "../../../renderer/controller";
import { ASCII_PAIRS } from "../shared/japanese-pairs";
import type { UndoSnapshot } from "../../document-history/shared/undo-snapshot";
import type { EditStep } from "../../document-history/renderer/tree-keeper";
import type { AbandonedBranch } from "../../document-history/renderer/undo-keeper";
import { detectLineEnding, posToText, textToPos, type LineEnding } from "../shared/offsets";
import { japanesePairs, simulateCommittedComposition } from "./japanese-pairs-extension";
import { mediaPreviewField, setMediaPreviewEffect, type MediaPreviewMap } from "./image-preview";
import { livePreview, quotePreviewField, setQuotePreviewEffect, setSyncedPreviewEffect, syncedPreviewField, type QuotePreviewMap, type SyncedPreviewMap } from "./live-preview";
import { numberedNoteTyping } from "./numbered-note-typing";
import { outlineIndent } from "./outline-indent-extension";
import { moveOutlineUnit, outlineDrag, selectOutlineUnit } from "./outline-drag";
import type { HeadingNumberOptions } from "../../chapter-outline/shared/numbering";
import { createSearchPanel, searchPhrases } from "./search-panel";
import { tabIndentKeymap } from "./tab-indent";

/** Text a person typed or deleted in one edit (0.2.14, #76). Never the document itself. */
export interface UserEdit {
  readonly inserted: string;
  readonly deleted: string;
  /** The inserted text was pasted, or dropped from elsewhere, instead of typed. */
  readonly pasted?: boolean;
}

/**
 * Typing, pasting, deleting and dragging by a person. Not undo/redo, not MAGINALIA's own commands
 * (`input.maginalia`: quotations, notes, synced content, reference lists), not a document load.
 */
function isPersonEdit(tr: Transaction): boolean {
  if (tr.isUserEvent("undo") || tr.isUserEvent("redo") || tr.isUserEvent("input.maginalia")) return false;
  return tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move");
}

/** The part that differs between two texts (common prefix and suffix removed). */
function textDifference(before: string, after: string): UserEdit {
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) { endBefore -= 1; endAfter -= 1; }
  return { inserted: after.slice(start, endAfter), deleted: before.slice(start, endBefore) };
}

export interface CodeMirrorSurfaceOptions {
  readonly livePreview: boolean;
  readonly outlineIndent: boolean;
  /** SYN-12: false when every note is set at the foot of the page. Default true. */
  readonly collectedNotes?: boolean;
  /** Chapter numbers from the outline, as the export settings choose them. */
  readonly headingNumbers?: HeadingNumberOptions;
}

/** Undo steps kept per document (#74); CodeMirror's own default is 100. */
const UNDO_STEPS = 2_000;

const SEARCH_KEYS = new Set(["Escape", "F3", "Shift-F3", "Enter", "Shift-Enter"]);

function lineStarts(doc: Text): number[] {
  const starts: number[] = [];
  for (let number = 1; number <= doc.lines; number += 1) starts.push(doc.line(number).from);
  return starts;
}

function sourceViewExtensions(enabled: boolean): Extension {
  return enabled
    ? [
        lineNumbers(),
        EditorView.editorAttributes.of({ class: "maginalia-cm6-source" }),
        EditorView.contentAttributes.of({ "aria-label": "Markdown ソースコード（CodeMirror）" })
      ]
    : [outlineDrag()];
}

export class CodeMirrorMarkdownSurface implements WritingSurface {
  public readonly view: EditorView;
  private readonly changeListeners = new Set<(text: string) => void>();
  private readonly selectionListeners = new Set<(range: WritingTextRange) => void>();
  private readonly userEditListeners = new Set<(edit: UserEdit) => void>();
  private readonly replaceListeners = new Set<() => void>();
  private readonly branchListeners = new Set<(branch: AbandonedBranch | Promise<AbandonedBranch | null>) => void>();
  private readonly pendingBranchCancels = new Set<() => void>();
  private disposed = false;
  /** 0.2.14 (#76): the document before an IME composition started, flushed as one edit when it ends. */
  private compositionBase: string | null = null;
  private readonly livePreviewCompartment = new Compartment();
  private readonly outlineCompartment = new Compartment();
  private readonly pairsCompartment = new Compartment();
  private readonly sourceCompartment = new Compartment();
  /** ソースコードモード: every mark, marker and widget shown as plain characters, with line numbers. */
  private sourceView = false;
  private eol: LineEnding = "\n";
  private bom = false;
  private starts: number[] = [0];
  private suppressChange = false;
  private options: CodeMirrorSurfaceOptions;

  public constructor(container: HTMLElement, options: CodeMirrorSurfaceOptions) {
    this.options = options;
    this.view = new EditorView({ parent: container, state: this.createState("") });
  }

  private extensions(): Extension[] {
    return [
      history({ minDepth: UNDO_STEPS }),
      drawSelection(),
      EditorView.lineWrapping,
      indentUnit.of("  "),
      markdown({ base: markdownLanguage }),
      closeBrackets(),
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: [...ASCII_PAIRS] } }]),
      this.pairsCompartment.of(japanesePairs()),
      numberedNoteTyping(),
      search({ top: true, createPanel: createSearchPanel }),
      searchPhrases,
      keymap.of([
        ...closeBracketsKeymap,
        ...standardKeymap,
        ...searchKeymap.filter((binding) => binding.key !== undefined && SEARCH_KEYS.has(binding.key)),
        ...tabIndentKeymap
      ]),
      placeholder("ここに書きます"),
      quotePreviewField,
      syncedPreviewField,
      mediaPreviewField,
      this.livePreviewCompartment.of(livePreview(this.options.livePreview && !this.sourceView, this.options.collectedNotes, this.options.headingNumbers)),
      this.outlineCompartment.of(outlineIndent(this.options.outlineIndent && !this.sourceView)),
      this.sourceCompartment.of(sourceViewExtensions(this.sourceView)),
      EditorView.editorAttributes.of({ class: "maginalia-cm6" }),
      EditorView.contentAttributes.of({ "aria-label": "Markdown エディタ（CodeMirror）", "aria-description": "Tab で字下げします。表の中では Tab で次のマスへ移ります。Esc のあとに Tab でエディタの外へ移ります。", spellcheck: "false" }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !this.suppressChange && this.userEditListeners.size > 0) this.collectUserEdits(update.transactions);
        if (this.compositionBase !== null && !update.view.composing) this.flushComposition(update.state.doc.toString());
        if (update.docChanged && !this.suppressChange) this.noticeBranch(update.transactions);
        if (update.docChanged) this.noticeSteps(update.transactions);
        if (update.docChanged) {
          this.starts = lineStarts(update.state.doc);
          if (!this.suppressChange) {
            const value = this.getText();
            for (const listener of this.changeListeners) listener(value);
          }
        }
        if (update.selectionSet || update.docChanged) {
          const range = this.getSelection();
          for (const listener of this.selectionListeners) listener(range);
        }
      })
    ];
  }

  private emitUserEdit(edit: UserEdit): void {
    if (edit.inserted.length === 0 && edit.deleted.length === 0) return;
    for (const listener of this.userEditListeners) {
      try { listener(edit); } catch { /* a statistics listener never breaks editing */ }
    }
  }

  private collectUserEdits(transactions: readonly Transaction[]): void {
    for (const tr of transactions) {
      if (!tr.docChanged || !isPersonEdit(tr)) continue;
      // An IME composition replaces its own preedit many times; it counts once, as the difference
      // between the text before it started and the text when it ends.
      if (tr.isUserEvent("input.type.compose")) {
        this.compositionBase ??= tr.startState.doc.toString();
        continue;
      }
      if (this.compositionBase !== null) this.flushComposition(tr.startState.doc.toString());
      let inserted = "";
      let deleted = "";
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
        deleted += tr.startState.doc.sliceString(fromA, toA);
        inserted += text.toString();
      });
      const pasted = tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop");
      this.emitUserEdit({ inserted, deleted, ...(pasted ? { pasted } : {}) });
    }
  }

  private flushComposition(currentText: string): void {
    const base = this.compositionBase;
    this.compositionBase = null;
    if (base !== null) this.emitUserEdit(textDifference(base, currentText));
  }

  /** 0.2.14 (#76): text a person typed or deleted, for the writing record. */
  public onUserEdit(listener: (edit: UserEdit) => void): () => void {
    this.userEditListeners.add(listener);
    return () => this.userEditListeners.delete(listener);
  }

  private createState(text: string): EditorState {
    this.bom = text.startsWith("﻿");
    const body = this.bom ? text.slice(1) : text;
    this.eol = detectLineEnding(body);
    const state = EditorState.create({ doc: body, extensions: this.extensions() });
    this.starts = lineStarts(state.doc);
    return state;
  }

  public replaceDocument(text: string): void {
    // A new document: no change event, fresh undo history.
    // The previous QuoteRef answers stay until the resolver answers again: a known quotation beats a bare placeholder.
    const quotes = this.view.state.field(quotePreviewField, false);
    const synced = this.view.state.field(syncedPreviewField, false);
    const media = this.view.state.field(mediaPreviewField, false);
    this.view.setState(this.createState(text));
    this.keepPreviews(quotes, synced, media);
    for (const listener of this.replaceListeners) listener();
  }

  private keepPreviews(quotes: QuotePreviewMap | undefined, synced: SyncedPreviewMap | undefined, media: MediaPreviewMap | undefined): void {
    const effects = [
      ...(quotes !== undefined && quotes.size > 0 ? [setQuotePreviewEffect.of(quotes)] : []),
      ...(synced !== undefined && synced.size > 0 ? [setSyncedPreviewEffect.of(synced)] : []),
      ...(media !== undefined && media.size > 0 ? [setMediaPreviewEffect.of(media)] : [])
    ];
    if (effects.length > 0) this.view.dispatch({ effects });
  }

  /** The undo and redo steps with the text they belong to, or null when there are none. */
  public takeUndo(): UndoSnapshot | null {
    const { state } = this.view;
    if (undoDepth(state) === 0 && redoDepth(state) === 0) return null;
    const { history: steps } = state.toJSON({ history: historyField }) as { history: UndoSnapshot["history"] };
    return { text: state.doc.toString(), history: steps };
  }

  /**
   * Puts undo steps back under the text on the screen, which stays as it is. When the file changed since (another
   * program, or the app ended before the steps were written), the difference becomes one more undo step.
   */
  public restoreUndo(snapshot: UndoSnapshot): boolean {
    if (this.view.composing) return false;
    const before = this.view.state;
    let state: EditorState;
    try {
      state = EditorState.fromJSON(
        { doc: snapshot.text, selection: EditorSelection.single(0).toJSON(), history: snapshot.history },
        { extensions: this.extensions() },
        { history: historyField }
      );
      const text = before.doc.toString();
      const kept = state.doc.toString();
      if (kept !== text) {
        const { inserted, deleted } = textDifference(kept, text);
        let from = 0;
        while (from < kept.length && from < text.length && kept.charCodeAt(from) === text.charCodeAt(from)) from += 1;
        state = state.update({ changes: { from, to: from + deleted.length, insert: inserted }, annotations: isolateHistory.of("full"), filter: false }).state;
        if (state.doc.toString() !== text) return false;
      }
      state = state.update({ selection: before.selection, annotations: Transaction.addToHistory.of(false), filter: false }).state;
    } catch {
      return false;
    }
    const scroll = this.view.scrollSnapshot();
    this.view.setState(state);
    this.starts = lineStarts(state.doc);
    this.keepPreviews(before.field(quotePreviewField, false), before.field(syncedPreviewField, false), before.field(mediaPreviewField, false));
    this.view.dispatch({ effects: scroll });
    return true;
  }

  /** Writing on after undoing drops the redo steps (#74): notifies synchronously with a Promise for the text they led to. */
  public onBranchLeft(listener: (branch: AbandonedBranch | Promise<AbandonedBranch | null>) => void): () => void {
    this.branchListeners.add(listener);
    return () => this.branchListeners.delete(listener);
  }

  private noticeBranch(transactions: readonly Transaction[]): void {
    if (this.branchListeners.size === 0 || this.disposed) return;
    const leaving = transactions.find((tr) => tr.docChanged && !tr.isUserEvent("undo") && !tr.isUserEvent("redo") && redoDepth(tr.startState) > 0);
    if (leaving === undefined) return;
    const { startState } = leaving;
    // Capture EOL/BOM synchronously so a later tab switch cannot change how this branch is formatted.
    const eol = this.eol;
    const bom = this.bom;
    // Off the keystroke, and in a bare state: nothing of the editor is run again.
    const pending = new Promise<AbandonedBranch | null>((resolve) => {
      const cancel = (): void => {
        clearTimeout(timer);
        this.pendingBranchCancels.delete(cancel);
        resolve(null);
      };
      const timer = setTimeout(() => {
        this.pendingBranchCancels.delete(cancel);
        if (this.disposed) { resolve(null); return; }
        const { history: steps } = startState.toJSON({ history: historyField }) as { history: UndoSnapshot["history"] };
        const base = startState.doc.toString();
        let state = EditorState.fromJSON(
          { doc: base, selection: startState.selection.toJSON(), history: { done: [], undone: steps.undone } },
          { extensions: [history({ minDepth: UNDO_STEPS })] },
          { history: historyField }
        );
        while (redoDepth(state) > 0 && redo({ state, dispatch: (tr) => { state = tr.state; } })) { /* one step further */ }
        resolve({ tip: this.formatFileText(state.doc.toString(), eol, bom), base: this.formatFileText(base, eol, bom) });
      }, 0);
      this.pendingBranchCancels.add(cancel);
    });
    for (const listener of this.branchListeners) listener(pending);
  }

  private formatFileText(body: string, eol: LineEnding, bom: boolean): string {
    const text = eol === "\n" ? body : body.replace(/\n/gu, eol);
    return bom ? `\uFEFF${text}` : text;
  }

  private toFileText(body: string): string {
    return this.formatFileText(body, this.eol, this.bom);
  }

  private readonly stepListeners = new Set<(step: EditStep) => void>();
  private steppedAt = 0;

  /** Every change with what it replaced, for the history tree (#74). */
  public onStep(listener: (step: EditStep) => void): () => void {
    this.stepListeners.add(listener);
    return () => this.stepListeners.delete(listener);
  }

  private noticeSteps(transactions: readonly Transaction[]): void {
    for (const tr of transactions) {
      if (!tr.docChanged || this.stepListeners.size === 0) continue;
      let from = tr.startState.doc.length;
      let to = 0;
      let end = 0;
      tr.changes.iterChanges((fromA, toA, _fromB, toB) => {
        from = Math.min(from, fromA);
        to = Math.max(to, toA);
        end = Math.max(end, toB);
      });
      // The same rule the undo history uses: an IME composition, or typing without a pause, is one step.
      const joined = undoDepth(tr.state) === undoDepth(tr.startState) && (tr.isUserEvent("input.type.compose") || Date.now() - this.steppedAt < 600);
      this.steppedAt = Date.now();
      const step: EditStep = {
        from, del: tr.startState.doc.sliceString(from, to), ins: tr.state.doc.sliceString(from, end),
        kind: tr.isUserEvent("undo") ? "undo" : tr.isUserEvent("redo") ? "redo" : "edit",
        joined,
        before: () => tr.startState.doc.toString(),
        after: () => tr.state.doc.toString()
      };
      for (const listener of this.stepListeners) {
        try { listener(step); } catch { /* the history tree never breaks editing */ }
      }
    }
  }

  /** The editor's own text: line breaks as \n, no BOM. */
  public body(): string {
    return this.view.state.doc.toString();
  }

  /** Replaces the text by one edit of its own, which Ctrl+Z takes back. */
  public writeBody(text: string): boolean {
    if (this.view.composing || this.view.state.readOnly) return false;
    const before = this.view.state.doc.toString();
    let from = 0;
    while (from < before.length && from < text.length && before.charCodeAt(from) === text.charCodeAt(from)) from += 1;
    let end = 0;
    while (end < before.length - from && end < text.length - from && before.charCodeAt(before.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end += 1;
    this.view.dispatch({
      changes: { from, to: before.length - end, insert: text.slice(from, text.length - end) },
      selection: EditorSelection.single(text.length - end),
      annotations: isolateHistory.of("full"),
      userEvent: "input.maginalia.history",
      scrollIntoView: true
    });
    return true;
  }

  /** The whole document was swapped (reload from disk, discard changes, session switch); no change event fires for it. */
  public onDocumentReplaced(listener: () => void): () => void {
    this.replaceListeners.add(listener);
    return () => this.replaceListeners.delete(listener);
  }

  public getText(): string {
    const body = this.view.state.doc.sliceString(0, this.view.state.doc.length, this.eol);
    return this.bom ? `﻿${body}` : body;
  }

  public getLineEnding(): WritingTextLineEnding {
    return this.eol;
  }

  private toText(pos: number): number {
    const line = this.view.state.doc.lineAt(pos).number - 1;
    return posToText(pos, line, this.eol.length, this.bom);
  }

  private toPos(offset: number): number {
    return Math.max(0, Math.min(this.view.state.doc.length, textToPos(offset, { starts: this.starts }, this.eol.length, this.bom)));
  }

  public getSelection(): WritingTextRange {
    const main = this.view.state.selection.main;
    return { start: this.toText(main.from), end: this.toText(main.to) };
  }

  public isComposing(): boolean {
    return this.view.composing;
  }

  public applyEdit(range: WritingTextRange, text: string, selection: WritingTextRange): void {
    const from = this.toPos(range.start);
    const to = this.toPos(range.end);
    const insert = text.replace(/\r\n|\r/gu, "\n");
    this.view.dispatch({
      changes: { from, to, insert },
      annotations: isolateHistory.of("full"),
      userEvent: "input.maginalia",
      scrollIntoView: true
    });
    const anchor = this.toPos(selection.start);
    const head = this.toPos(selection.end);
    this.view.dispatch({ selection: EditorSelection.single(anchor, head), scrollIntoView: true });
  }

  public appendTextForSmoke(text: string): void {
    const end = this.view.state.doc.length;
    this.view.dispatch({ changes: { from: end, insert: text.replace(/\r\n|\r/gu, "\n") } });
  }

  /** Test-only cursor placement used by the real Electron smokes. */
  public setCursorToEndForSmoke(): void {
    const end = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
    this.view.focus();
  }

  /** Test-only: run the post-composition pairing on committed text without an IME. */
  public commitCompositionForSmoke(text: string): void {
    simulateCommittedComposition(this.view, text);
  }

  public onTextChange(listener: (text: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  public onSelectionChange(listener: (range: WritingTextRange) => void): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }

  public focus(): void { this.view.focus(); }
  public undo(): void { undo(this.view); }
  public redo(): void { redo(this.view); }
  public canUndo(): boolean { return undoDepth(this.view.state) > 0; }
  public canRedo(): boolean { return redoDepth(this.view.state) > 0; }
  public find(): void { openSearchPanel(this.view); }
  public findReplace(): void { openSearchPanel(this.view); }

  public setQuotePreview(map: QuotePreviewMap): void {
    this.view.dispatch({ effects: setQuotePreviewEffect.of(map) });
  }

  public setSyncedPreview(map: SyncedPreviewMap): void {
    this.view.dispatch({ effects: setSyncedPreviewEffect.of(map) });
  }

  /** EDT-16: the images the Project can show, drawn in place of their chips. */
  public setMediaPreview(map: MediaPreviewMap): void {
    this.view.dispatch({ effects: setMediaPreviewEffect.of(map) });
  }

  public setLivePreview(enabled: boolean): void {
    this.options = { ...this.options, livePreview: enabled };
    this.view.dispatch({ effects: this.livePreviewCompartment.reconfigure(livePreview(enabled && !this.sourceView, this.options.collectedNotes, this.options.headingNumbers)) });
  }

  /** SYN-12: number the notes as the current 注の置き場所 prints them. */
  public setCollectedNotes(collected: boolean): void {
    if ((this.options.collectedNotes ?? true) === collected) return;
    this.options = { ...this.options, collectedNotes: collected };
    this.setLivePreview(this.options.livePreview);
  }

  public setHeadingNumbers(numbers: HeadingNumberOptions): void {
    const current = this.options.headingNumbers;
    if (current?.enabled === numbers.enabled && current.separator === numbers.separator) return;
    this.options = { ...this.options, headingNumbers: numbers };
    this.setLivePreview(this.options.livePreview);
  }

  public headingNumbers(): HeadingNumberOptions {
    return this.options.headingNumbers ?? { enabled: false, separator: "-" };
  }

  public selectOutlineUnit(): boolean { return selectOutlineUnit(this.view); }
  public moveOutlineUnit(step: -1 | 1): boolean { return moveOutlineUnit(this.view, step); }

  public setOutlineIndent(enabled: boolean): void {
    this.options = { ...this.options, outlineIndent: enabled };
    this.view.dispatch({ effects: this.outlineCompartment.reconfigure(outlineIndent(enabled && !this.sourceView)) });
  }

  /**
   * ソースコードモード (0.2.x): a view switch, not a setting. The saved live-preview and outline-indent
   * choices are left as they are and come back when the mode ends. The document, the selection and the
   * undo history stay; markers are plain text (no widget, no atomic delete), so they can be repaired by hand.
   */
  public setSourceView(enabled: boolean): void {
    if (this.sourceView === enabled) return;
    this.sourceView = enabled;
    this.view.dispatch({
      effects: [
        this.livePreviewCompartment.reconfigure(livePreview(this.options.livePreview && !enabled, this.options.collectedNotes, this.options.headingNumbers)),
        this.outlineCompartment.reconfigure(outlineIndent(this.options.outlineIndent && !enabled)),
        this.pairsCompartment.reconfigure(enabled ? [] : japanesePairs()),
        this.sourceCompartment.reconfigure(sourceViewExtensions(enabled))
      ]
    });
  }

  public isSourceView(): boolean {
    return this.sourceView;
  }

  public dispose(): void {
    this.disposed = true;
    for (const cancel of [...this.pendingBranchCancels]) cancel();
    this.pendingBranchCancels.clear();
    this.view.destroy();
    this.changeListeners.clear();
    this.selectionListeners.clear();
    this.userEditListeners.clear();
    this.replaceListeners.clear();
    this.branchListeners.clear();
  }
}
