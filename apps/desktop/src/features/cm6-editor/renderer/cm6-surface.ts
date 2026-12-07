/**
 * CodeMirror 6 Markdown surface (0.2.5, opt-in). Implements the same WritingSurface contract as the Monaco
 * adapter: UTF-16 offsets over the file text (real line endings, BOM kept as metadata like Monaco does),
 * revision-checked edits through `applyEdit`, and one undo step per applied edit.
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import { standardKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type Extension, type Text } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import type { WritingSurface, WritingTextLineEnding, WritingTextRange } from "../../../renderer/controller";
import { ASCII_PAIRS } from "../shared/japanese-pairs";
import { detectLineEnding, posToText, textToPos, type LineEnding } from "../shared/offsets";
import { japanesePairs, simulateCommittedComposition } from "./japanese-pairs-extension";
import { livePreview, quotePreviewField, setQuotePreviewEffect, type QuotePreviewMap } from "./live-preview";
import { outlineIndent } from "./outline-indent-extension";

export interface CodeMirrorSurfaceOptions {
  readonly livePreview: boolean;
  readonly outlineIndent: boolean;
}

const SEARCH_KEYS = new Set(["Escape", "F3", "Shift-F3", "Enter", "Shift-Enter"]);

function lineStarts(doc: Text): number[] {
  const starts: number[] = [];
  for (let number = 1; number <= doc.lines; number += 1) starts.push(doc.line(number).from);
  return starts;
}

export class CodeMirrorMarkdownSurface implements WritingSurface {
  public readonly view: EditorView;
  private readonly changeListeners = new Set<(text: string) => void>();
  private readonly selectionListeners = new Set<(range: WritingTextRange) => void>();
  private readonly livePreviewCompartment = new Compartment();
  private readonly outlineCompartment = new Compartment();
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
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      indentUnit.of("  "),
      markdown({ base: markdownLanguage }),
      closeBrackets(),
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: [...ASCII_PAIRS] } }]),
      japanesePairs(),
      search({ top: true }),
      keymap.of([
        ...closeBracketsKeymap,
        ...standardKeymap,
        ...searchKeymap.filter((binding) => binding.key !== undefined && SEARCH_KEYS.has(binding.key))
      ]),
      placeholder("ここに書きます"),
      quotePreviewField,
      this.livePreviewCompartment.of(livePreview(this.options.livePreview)),
      this.outlineCompartment.of(outlineIndent(this.options.outlineIndent)),
      EditorView.editorAttributes.of({ class: "maginalia-cm6" }),
      EditorView.contentAttributes.of({ "aria-label": "Markdown エディタ（CodeMirror）", spellcheck: "false" }),
      EditorView.updateListener.of((update) => {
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

  private createState(text: string): EditorState {
    this.bom = text.startsWith("﻿");
    const body = this.bom ? text.slice(1) : text;
    this.eol = detectLineEnding(body);
    const state = EditorState.create({ doc: body, extensions: this.extensions() });
    this.starts = lineStarts(state.doc);
    return state;
  }

  public replaceDocument(text: string): void {
    // Like Monaco's setModel: no change event, fresh undo history.
    this.view.setState(this.createState(text));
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
  public find(): void { openSearchPanel(this.view); }
  public findReplace(): void { openSearchPanel(this.view); }

  public setQuotePreview(map: QuotePreviewMap): void {
    this.view.dispatch({ effects: setQuotePreviewEffect.of(map) });
  }

  public setLivePreview(enabled: boolean): void {
    this.options = { ...this.options, livePreview: enabled };
    this.view.dispatch({ effects: this.livePreviewCompartment.reconfigure(livePreview(enabled)) });
  }

  public setOutlineIndent(enabled: boolean): void {
    this.options = { ...this.options, outlineIndent: enabled };
    this.view.dispatch({ effects: this.outlineCompartment.reconfigure(outlineIndent(enabled)) });
  }

  public dispose(): void {
    this.view.destroy();
    this.changeListeners.clear();
    this.selectionListeners.clear();
  }
}
