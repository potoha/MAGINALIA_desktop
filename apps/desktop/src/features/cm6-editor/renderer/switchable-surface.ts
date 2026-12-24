/**
 * One WritingSurface for the controller whose engine can change at run time (0.2.5): CodeMirror 6 (default since
 * 0.2.6) or Monaco. Switching carries the text and selection over, keeps the listeners, and starts a
 * fresh undo history in the new engine. The controller and every command keep talking to this object only.
 */
import type { WritingSurface, WritingTextLineEnding, WritingTextRange } from "../../../renderer/controller";

export type EditorEngine = "monaco" | "codemirror";

export interface EngineSurface extends WritingSurface {
  dispose(): void;
  /** 0.2.14 (#76): text a person typed or deleted (CodeMirror only; Monaco does not report it). */
  onUserEdit?(listener: (edit: { readonly inserted: string; readonly deleted: string; readonly pasted?: boolean }) => void): () => void;
  appendTextForSmoke?(text: string): void;
  setCursorToEndForSmoke?(): void;
}

export type EngineFactory = (engine: EditorEngine, container: HTMLElement) => EngineSurface;

export class SwitchableWritingSurface implements WritingSurface {
  private inner: EngineSurface;
  private innerContainer: HTMLElement;
  private engine: EditorEngine;
  private readonly changeListeners = new Set<(text: string) => void>();
  private readonly selectionListeners = new Set<(range: WritingTextRange) => void>();
  private readonly engineListeners = new Set<(engine: EditorEngine) => void>();
  private readonly replaceListeners = new Set<() => void>();
  private readonly userEditListeners = new Set<(edit: { readonly inserted: string; readonly deleted: string; readonly pasted?: boolean }) => void>();
  private unsubscribe: (() => void)[] = [];

  public constructor(private readonly host: HTMLElement, private readonly factory: EngineFactory, engine: EditorEngine) {
    this.engine = engine;
    this.innerContainer = this.createContainer(engine);
    this.inner = factory(engine, this.innerContainer);
    this.subscribe();
  }

  private createContainer(engine: EditorEngine): HTMLElement {
    const element = this.host.ownerDocument.createElement("div");
    element.className = "editor-engine";
    element.dataset.engine = engine;
    this.host.dataset.editorEngine = engine;
    this.host.append(element);
    return element;
  }

  private subscribe(): void {
    this.unsubscribe = [
      this.inner.onTextChange((text) => { for (const listener of this.changeListeners) listener(text); }),
      ...(this.inner.onSelectionChange === undefined ? [] : [
        this.inner.onSelectionChange((range) => { for (const listener of this.selectionListeners) listener(range); })
      ]),
      ...(this.inner.onUserEdit === undefined ? [] : [
        this.inner.onUserEdit((edit) => { for (const listener of this.userEditListeners) listener(edit); })
      ])
    ];
  }

  public getEngine(): EditorEngine { return this.engine; }
  public getInner(): EngineSurface { return this.inner; }

  public onEngineChange(listener: (engine: EditorEngine) => void): () => void {
    this.engineListeners.add(listener);
    return () => this.engineListeners.delete(listener);
  }

  /** Replace the engine; the document text and selection are carried over unchanged. */
  public setEngine(engine: EditorEngine): void {
    if (engine === this.engine) return;
    const text = this.inner.getText();
    const selection = this.inner.getSelection();
    const hadFocus = this.innerContainer.contains(this.host.ownerDocument.activeElement);
    for (const dispose of this.unsubscribe.splice(0)) dispose();
    this.inner.dispose();
    this.innerContainer.remove();
    this.engine = engine;
    this.innerContainer = this.createContainer(engine);
    this.inner = this.factory(engine, this.innerContainer);
    this.inner.replaceDocument(text);
    this.subscribe();
    const length = this.inner.getText().length;
    const clamp = (value: number): number => Math.max(0, Math.min(length, value));
    // A zero-length edit only places the selection.
    try { this.inner.applyEdit({ start: 0, end: 0 }, "", { start: clamp(selection.start), end: clamp(selection.end) }); } catch { /* selection is best effort */ }
    if (hadFocus) this.inner.focus();
    for (const listener of this.engineListeners) listener(engine);
  }

  /** The whole document was swapped (reload from disk, discard changes, session switch); no change event fires for it. */
  public onDocumentReplaced(listener: () => void): () => void {
    this.replaceListeners.add(listener);
    return () => this.replaceListeners.delete(listener);
  }

  public replaceDocument(text: string): void {
    this.inner.replaceDocument(text);
    for (const listener of this.replaceListeners) listener();
  }
  public getText(): string { return this.inner.getText(); }
  public getLineEnding(): WritingTextLineEnding { return this.inner.getLineEnding?.() ?? "\n"; }
  public getSelection(): WritingTextRange { return this.inner.getSelection(); }
  public applyEdit(range: WritingTextRange, text: string, selection: WritingTextRange): void { this.inner.applyEdit(range, text, selection); }
  public onTextChange(listener: (text: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }
  public onSelectionChange(listener: (range: WritingTextRange) => void): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }
  /** 0.2.14 (#76): kept across engine switches, like the other listeners. */
  public onUserEdit(listener: (edit: { readonly inserted: string; readonly deleted: string; readonly pasted?: boolean }) => void): () => void {
    this.userEditListeners.add(listener);
    return () => this.userEditListeners.delete(listener);
  }
  public focus(): void { this.inner.focus(); }
  public undo(): void { this.inner.undo?.(); }
  public redo(): void { this.inner.redo?.(); }
  public canUndo(): boolean { return this.inner.canUndo?.() ?? true; }
  public canRedo(): boolean { return this.inner.canRedo?.() ?? true; }
  public find(): void { this.inner.find?.(); }
  public findReplace(): void { this.inner.findReplace?.(); }
  public appendTextForSmoke(text: string): void { this.inner.appendTextForSmoke?.(text); }
  public setCursorToEndForSmoke(): void { this.inner.setCursorToEndForSmoke?.(); }
}
