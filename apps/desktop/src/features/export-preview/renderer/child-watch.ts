/**
 * PRV-05: a synced block's child can be rewritten outside the app, which raises no event here. While the preview is
 * shown, the composed text of the last build is compared with a new composition; only a difference asks for a rebuild.
 * Comparing (not rebuilding) keeps the print view, and its scroll position, as it is when nothing changed.
 * Each marker is read over IPC, so the next look waits ten times as long as the last one took, at least 2 s.
 */
import type { ComposedMarkdownProjection } from "../../../renderer/synced-block";

type Compose = (text: string, documentId: string) => Promise<ComposedMarkdownProjection>;

export interface SyncedChildWatchOptions {
  readonly compose: Compose;
  readonly getDocument: () => { readonly documentId: string; readonly currentText: string } | null;
  readonly isShown: () => boolean;
  readonly onChanged: () => void;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
}

const MIN_DELAY_MS = 2_000;
const DELAY_PER_DURATION = 10;

function composedKey(projection: ComposedMarkdownProjection): string {
  return `${projection.kind}\n${projection.kind === "composed" ? projection.text : projection.message}`;
}

export class SyncedChildWatch {
  private readonly options: SyncedChildWatchOptions;
  private last: { readonly documentId: string; readonly text: string; readonly key: string } | null = null;
  private checking = false;
  private sequence = 0;

  public constructor(options: SyncedChildWatchOptions) {
    this.options = options;
  }

  /** The preview build composes through this, so that the next check knows what was shown. */
  public readonly compose: Compose = async (text, documentId) => {
    // Only the newest composition is what gets shown; an older one finishing late must not replace it.
    const sequence = ++this.sequence;
    const record = (key: string): void => {
      if (sequence === this.sequence) this.last = { documentId, text, key };
    };
    try {
      const projection = await this.options.compose(text, documentId);
      record(composedKey(projection));
      return projection;
    } catch (error) {
      // Matches no composition, so the first one that works asks for a rebuild.
      record("failed");
      throw error;
    }
  };

  /** Look again and again, one at a time. */
  public start(delay = MIN_DELAY_MS): void {
    const now = this.options.now ?? (() => performance.now());
    const setTimer = this.options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    setTimer(() => {
      const began = now();
      void this.check().finally(() => this.start(Math.max(MIN_DELAY_MS, DELAY_PER_DURATION * (now() - began))));
    }, delay);
  }

  public async check(): Promise<void> {
    const last = this.last;
    if (last === null || this.checking || !this.options.isShown()) return;
    const document = this.options.getDocument();
    // A changed or switched parent has its own triggers.
    if (document === null || document.documentId !== last.documentId || document.currentText !== last.text) return;
    this.checking = true;
    try {
      const key = composedKey(await this.options.compose(last.text, last.documentId));
      if (this.last !== last || key === last.key) return;
      this.last = null;
      this.options.onChanged();
    } catch {
      // Unreadable just now: the next check looks again.
    } finally {
      this.checking = false;
    }
  }
}
