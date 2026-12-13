/**
 * Resolves QuoteRef markers for the CodeMirror live preview (0.2.5 gate "引用挿入のプレビュー"). It uses the
 * same Reviewer resolution as the Preview pane, debounced, and drops answers for an outdated text.
 */
import type { QuotePreview, QuotePreviewMap } from "./live-preview";
import { findMaginaliaMarkers } from "./live-preview";

export interface QuotePreviewDeps {
  readonly getText: () => string | null;
  /** Rejects when the Reviewer cannot answer; a marker the answer leaves out is shown as unresolved. */
  readonly resolve: ((text: string) => Promise<QuotePreviewMap>) | null;
  readonly apply: (map: QuotePreviewMap) => void;
  readonly delayMs?: number;
  /** Waits before each automatic retry after a failed resolution (default 2 s, 5 s, 15 s). Never retries forever. */
  readonly retryDelaysMs?: readonly number[];
}

const UNAVAILABLE: QuotePreview = Object.freeze({ state: "unresolved", reason: "Reviewer に接続できないため、引用を確認できません。" });
const NOT_FOUND: QuotePreview = Object.freeze({ state: "unresolved", reason: "Quotation unresolved." });
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [2000, 5000, 15000];

export class QuotePreviewResolver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private lastMarkers = "";
  /** The last resolution failed (Reviewer or Private Shelf not ready); the next schedule() tries again. */
  private failed = false;
  private retries = 0;

  public constructor(private readonly deps: QuotePreviewDeps) {}

  /**
   * Call on every text change: resolution runs only when the set of markers changed or the last attempt failed.
   * `force` resolves again regardless (Shelf refresh, Refresh References, a replaced document, a Private Shelf switch).
   */
  public schedule(force = false): void {
    const text = this.deps.getText();
    const markers = text === null ? [] : findMaginaliaMarkers(text).filter((marker) => marker.kind === "quote-ref").map((marker) => marker.marker);
    const key = markers.join("\n");
    if (!force && !this.failed && key === this.lastMarkers) return;
    if (force || key !== this.lastMarkers) this.retries = 0;
    this.lastMarkers = key;
    this.clearTimers();
    const generation = ++this.generation;
    if (markers.length === 0 || text === null) { this.failed = false; this.deps.apply(new Map()); return; }
    this.timer = setTimeout(() => {
      const resolve = this.deps.resolve;
      if (resolve === null) { this.fail(generation, markers); return; }
      void resolve(text).then((map) => {
        if (generation !== this.generation) return;
        // Every marker gets a state: a marker the resolution did not mention is shown as unresolved.
        const complete = new Map(map);
        for (const marker of markers) if (!complete.has(marker)) complete.set(marker, NOT_FOUND);
        this.failed = false;
        this.deps.apply(complete);
      }, () => this.fail(generation, markers));
    }, this.deps.delayMs ?? 300);
  }

  private fail(generation: number, markers: readonly string[]): void {
    if (generation !== this.generation) return;
    this.failed = this.deps.resolve !== null;
    this.deps.apply(new Map(markers.map((marker) => [marker, UNAVAILABLE])));
    const delays = this.deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    const delay = delays[this.retries];
    if (delay === undefined || this.deps.resolve === null) return;
    this.retries += 1;
    this.retryTimer = setTimeout(() => { if (generation === this.generation) this.schedule(); }, delay);
  }

  private clearTimers(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.timer = undefined;
    this.retryTimer = undefined;
  }

  public dispose(): void {
    this.clearTimers();
    this.generation += 1;
  }
}
