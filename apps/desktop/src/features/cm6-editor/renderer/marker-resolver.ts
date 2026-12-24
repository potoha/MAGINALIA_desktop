/**
 * Resolves one kind of MAGINALIA marker (QuoteRef, Synced Block) for the CodeMirror live preview. Debounced; drops answers for
 * an outdated text; resolves again when the marker set changed, when asked to (`force`) and after a failure.
 */
import { findMaginaliaMarkers, type MarkerRange } from "./live-preview";

export interface MarkerResolverDeps<V> {
  readonly kind: MarkerRange["kind"];
  readonly getText: () => string | null;
  /** Rejects when the answer cannot be had right now; a marker the answer leaves out gets `notFound`. */
  readonly resolve: ((text: string) => Promise<ReadonlyMap<string, V>>) | null;
  readonly apply: (map: ReadonlyMap<string, V>) => void;
  /** Shown for every marker while resolution is impossible. */
  readonly unavailable: V;
  /** Shown for a marker a successful answer did not mention. */
  readonly notFound: V;
  readonly delayMs?: number;
  /** Waits before each automatic retry after a failed resolution (default 2 s, 5 s, 15 s). Never retries forever. */
  readonly retryDelaysMs?: readonly number[];
}

const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [2000, 5000, 15000];

export class MarkerPreviewResolver<V> {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private lastMarkers = "";
  /** The last resolution failed (Reviewer or Private Shelf not ready); the next schedule() tries again. */
  private failed = false;
  private retries = 0;

  public constructor(private readonly deps: MarkerResolverDeps<V>) {}

  /**
   * Call on every text change: resolution runs only when the set of markers changed or the last attempt failed.
   * `force` resolves again regardless (Shelf refresh, a replaced document, a changed child document).
   */
  public schedule(force = false): void {
    const text = this.deps.getText();
    const markers = text === null ? [] : findMaginaliaMarkers(text).filter((marker) => marker.kind === this.deps.kind).map((marker) => marker.marker);
    const key = markers.join("\n");
    if (!force && !this.failed && key === this.lastMarkers) return;
    if (!force && this.failed && key === this.lastMarkers && this.retryTimer !== undefined) return;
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
        const complete = new Map<string, V>(map);
        for (const marker of markers) if (!complete.has(marker)) complete.set(marker, this.deps.notFound);
        this.failed = false;
        this.deps.apply(complete);
      }, () => this.fail(generation, markers));
    }, this.deps.delayMs ?? 300);
  }

  private fail(generation: number, markers: readonly string[]): void {
    if (generation !== this.generation) return;
    this.failed = this.deps.resolve !== null;
    this.deps.apply(new Map(markers.map((marker) => [marker, this.deps.unavailable])));
    const delays = this.deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    const delay = delays[this.retries];
    if (delay === undefined || this.deps.resolve === null) return;
    this.retries += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (generation === this.generation) this.schedule();
    }, delay);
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
