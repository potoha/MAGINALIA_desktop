/**
 * Keeps the read-only preview up to date without typing lag (0.2.x):
 * - nothing is built while no preview is showing (the change is only remembered);
 * - changes are debounced, and an older build that finishes late is discarded (generation number);
 * - switching プレビュー ⇄ 印刷ビュー reuses the built document instead of building again.
 */
import type { ExportPresentationSettings } from "../../../export-presentation-settings";
import type { BuiltPreview } from "../shared/build-preview";

export type PreviewLayout = "flow" | "pages";

export interface PreviewDocumentSnapshot {
  readonly documentId: string;
  readonly revision: number;
  readonly currentText: string;
}

export interface ExportPreviewViewPort {
  /** Show a built document in the given layout. */
  show(built: BuiltPreview, layout: PreviewLayout, settings: ExportPresentationSettings): void;
  showEmpty(message: string): void;
  setBusy(busy: boolean): void;
}

export interface ExportPreviewControllerOptions {
  readonly view: ExportPreviewViewPort;
  readonly getDocument: () => PreviewDocumentSnapshot | null;
  readonly getSettings: () => ExportPresentationSettings;
  readonly build: (snapshot: PreviewDocumentSnapshot, settings: ExportPresentationSettings) => Promise<BuiltPreview>;
  readonly debounceMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export class ExportPreviewController {
  private readonly options: ExportPreviewControllerOptions;
  private readonly debounceMs: number;
  private layout: PreviewLayout | null = null;
  private dirty = true;
  private generation = 0;
  private timer: unknown = null;
  private built: { readonly value: BuiltPreview; readonly settings: ExportPresentationSettings } | null = null;

  public constructor(options: ExportPreviewControllerOptions) {
    this.options = options;
    this.debounceMs = options.debounceMs ?? 700;
  }

  public getLayout(): PreviewLayout | null {
    return this.layout;
  }

  public getBuilt(): BuiltPreview | null {
    return this.built?.value ?? null;
  }

  private inFlight = false;

  /** Show the preview in a layout, or hide it (null). Opening builds at once; switching layout reuses the build. */
  public setLayout(layout: PreviewLayout | null): void {
    const wasActive = this.layout !== null;
    this.layout = layout;
    if (layout === null) {
      this.cancelPending();
      if (this.inFlight) {
        this.dirty = true;
        this.inFlight = false;
      }
      // A build in flight is no longer wanted.
      this.generation += 1;
      this.options.view.setBusy(false);
      return;
    }
    if (this.built !== null && !this.dirty) {
      this.options.view.show(this.built.value, layout, this.built.settings);
      return;
    }
    if (this.built !== null) this.options.view.show(this.built.value, layout, this.built.settings);
    this.schedule(wasActive ? this.debounceMs : 0);
  }

  /** The document, the export settings, the notation, the Shelf or a synced child changed. */
  public invalidate(): void {
    this.dirty = true;
    if (this.layout === null) return;
    this.schedule(this.debounceMs);
  }

  public dispose(): void {
    this.cancelPending();
    this.inFlight = false;
    this.generation += 1;
    this.layout = null;
  }

  private schedule(ms: number): void {
    this.cancelPending();
    const run = (): void => { this.timer = null; void this.run(); };
    if (ms <= 0) run();
    else this.timer = (this.options.setTimer ?? ((callback, delay) => setTimeout(callback, delay)))(run, ms);
  }

  private cancelPending(): void {
    if (this.timer === null) return;
    (this.options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  private async run(): Promise<void> {
    const layout = this.layout;
    if (layout === null) return;
    const document = this.options.getDocument();
    if (document === null) {
      this.generation += 1;
      this.inFlight = false;
      this.dirty = false;
      this.built = null;
      this.options.view.setBusy(false);
      this.options.view.showEmpty("文書を開くと、ここに書き出しのプレビューが出ます。");
      return;
    }
    const settings = this.options.getSettings();
    const generation = ++this.generation;
    this.dirty = false;
    this.inFlight = true;
    this.options.view.setBusy(true);
    let built: BuiltPreview;
    try {
      built = await this.options.build(Object.freeze({ ...document }), settings);
    } catch {
      if (generation !== this.generation) return;
      this.inFlight = false;
      this.dirty = true;
      this.options.view.setBusy(false);
      this.options.view.showEmpty("プレビューを組み立てられませんでした。");
      return;
    }
    // Something newer was requested (or the preview was closed) while this one was being built.
    if (generation !== this.generation || this.layout === null) return;
    this.inFlight = false;
    this.built = { value: built, settings };
    this.options.view.setBusy(false);
    this.options.view.show(built, this.layout, settings);
  }
}
