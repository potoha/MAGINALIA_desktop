/**
 * PRV-05: a synced block's child can be rewritten outside the app, which raises no event here. While the preview is
 * shown, the composed text of the last build is compared with a new composition; only a difference asks for a rebuild.
 * Comparing (not rebuilding) keeps the print view, and its scroll position, as it is when nothing changed.
 */
import type { ComposedMarkdownProjection } from "../../../renderer/synced-block";

type Compose = (text: string, documentId: string) => Promise<ComposedMarkdownProjection>;

export interface SyncedChildWatchOptions {
  readonly compose: Compose;
  readonly getDocument: () => { readonly documentId: string; readonly currentText: string } | null;
  readonly isShown: () => boolean;
  readonly onChanged: () => void;
}

function composedKey(projection: ComposedMarkdownProjection): string {
  return `${projection.kind}\n${projection.kind === "composed" ? projection.text : projection.message}`;
}

export class SyncedChildWatch {
  private readonly options: SyncedChildWatchOptions;
  private last: { readonly documentId: string; readonly text: string; readonly key: string } | null = null;
  private checking = false;

  public constructor(options: SyncedChildWatchOptions) {
    this.options = options;
  }

  /** The preview build composes through this, so that the next check knows what was shown. */
  public readonly compose: Compose = async (text, documentId) => {
    const projection = await this.options.compose(text, documentId);
    this.last = { documentId, text, key: composedKey(projection) };
    return projection;
  };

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
