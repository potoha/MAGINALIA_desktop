/**
 * Resolves QuoteRef markers for the CodeMirror live preview (0.2.5 gate "引用挿入のプレビュー"). It uses the
 * same Reviewer resolution as the Preview pane, debounced, and drops answers for an outdated text.
 */
import type { QuotePreview, QuotePreviewMap } from "./live-preview";
import { findMaginaliaMarkers } from "./live-preview";

export interface QuotePreviewResolution {
  readonly kind: "resolved" | "error";
  readonly map?: QuotePreviewMap;
}

export interface QuotePreviewDeps {
  readonly getText: () => string | null;
  readonly resolve: ((text: string) => Promise<QuotePreviewMap>) | null;
  readonly apply: (map: QuotePreviewMap) => void;
  readonly delayMs?: number;
}

const UNAVAILABLE: QuotePreview = Object.freeze({ state: "unresolved", reason: "Reviewer に接続できないため、引用を確認できません。" });

export class QuotePreviewResolver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private lastMarkers = "";

  public constructor(private readonly deps: QuotePreviewDeps) {}

  /** Call on every text change; resolution runs only when the set of markers changed. */
  public schedule(force = false): void {
    const text = this.deps.getText();
    const markers = text === null ? [] : findMaginaliaMarkers(text).filter((marker) => marker.kind === "quote-ref").map((marker) => marker.marker);
    const key = markers.join("\n");
    if (!force && key === this.lastMarkers) return;
    this.lastMarkers = key;
    if (this.timer !== undefined) clearTimeout(this.timer);
    const generation = ++this.generation;
    if (markers.length === 0 || text === null) { this.deps.apply(new Map()); return; }
    this.timer = setTimeout(() => {
      const resolve = this.deps.resolve;
      if (resolve === null) { this.deps.apply(new Map(markers.map((marker) => [marker, UNAVAILABLE]))); return; }
      void resolve(text).then((map) => {
        // Every marker gets a state: a marker the resolution did not mention is shown as unavailable.
        const complete = new Map(map);
        for (const marker of markers) if (!complete.has(marker)) complete.set(marker, UNAVAILABLE);
        if (generation === this.generation) this.deps.apply(complete);
      }, () => {
        if (generation === this.generation) this.deps.apply(new Map(markers.map((marker) => [marker, UNAVAILABLE])));
      });
    }, this.deps.delayMs ?? 300);
  }

  public dispose(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.generation += 1;
  }
}
