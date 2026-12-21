/**
 * Fetches the images of the open document for the CodeMirror live preview (EDT-16). Debounced; asks only for images
 * it has not fetched yet; drops an answer for an outdated text. `force` forgets what it fetched (another document or
 * Project).
 */
import { findMediaReferences } from "../../image-size/shared/media-size";
import type { MediaPreviewMap } from "./image-preview";

export interface MediaPreviewDeps {
  readonly getText: () => string | null;
  /** target → data URL, or null when the Project cannot show it. Null when no Project API exists. */
  readonly resolve: ((target: string) => Promise<string | null>) | null;
  readonly apply: (map: MediaPreviewMap) => void;
  readonly delayMs?: number;
}

/** The distinct targets of the images written in `text`. */
export function mediaTargets(text: string): readonly string[] {
  if (!text.includes("![")) return [];
  return [...new Set(findMediaReferences(text).map((reference) => reference.target))];
}

export class MediaPreviewResolver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private readonly known = new Map<string, string | null>();
  private lastKey = "";

  public constructor(private readonly deps: MediaPreviewDeps) {}

  public schedule(force = false): void {
    const text = this.deps.getText();
    const targets = text === null ? [] : mediaTargets(text);
    const key = targets.join("\n");
    if (force) this.known.clear();
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    if (this.timer !== undefined) clearTimeout(this.timer);
    const generation = ++this.generation;
    const resolve = this.deps.resolve;
    if (targets.length === 0 || resolve === null) { this.deps.apply(new Map()); return; }
    this.timer = setTimeout(() => {
      const missing = targets.filter((target) => !this.known.has(target));
      void Promise.all(missing.map(async (target) => {
        try { this.known.set(target, await resolve(target)); } catch { /* not cached: asked again next time */ }
      })).then(() => {
        if (generation !== this.generation) return;
        const map = new Map<string, string>();
        for (const target of targets) {
          const url = this.known.get(target);
          if (typeof url === "string") map.set(target, url);
        }
        this.deps.apply(map);
      });
    }, this.deps.delayMs ?? 300);
  }

  public dispose(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.generation += 1;
  }
}
