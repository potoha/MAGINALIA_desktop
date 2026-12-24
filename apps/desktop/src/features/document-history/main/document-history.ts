/**
 * Decides, for every save, whether the state it replaces is kept (#64). It is asked before the file is written,
 * so what is about to be lost is safe first. It never blocks writing: a failure or a slow disk lets the save go on.
 */
import * as path from "node:path";
import type { MarkdownSaveObserver } from "../../../markdown-file-service";
import { reasonToKeep } from "../shared/policy";
import type { HistoryStore } from "./history-store";

const SAVE_WAIT_MS = 2_000;

interface Following {
  /** When a state was last kept (after a start: the time of the newest one); undefined until the store was asked. */
  lastKeptAt: number | null | undefined;
  /** What the app last saved, not kept yet (kept when the app quits). */
  unkept: { readonly text: string; readonly savedAt: number } | null;
  failing: boolean;
}

export class DocumentHistory implements MarkdownSaveObserver {
  private readonly documents = new Map<string, Following>();

  public constructor(private readonly store: HistoryStore, private readonly now: () => number = Date.now, private readonly waitMs = SAVE_WAIT_MS) {}

  public async beforeSave(documentPath: string, previousText: string, previousSavedAt: number, nextText: string): Promise<void> {
    await this.bounded(async () => {
      const document = this.following(documentPath);
      try {
        document.lastKeptAt ??= Date.parse((await this.store.list(documentPath))[0]?.at ?? "") || null;
        const reason = reasonToKeep({ previousText, previousSavedAt, nextText, now: this.now(), lastKeptAt: document.lastKeptAt });
        if (reason !== null) {
          await this.store.keep(documentPath, previousText, previousSavedAt, reason);
          document.lastKeptAt = this.now();
        }
        document.failing = false;
      } catch {
        document.failing = true;
      }
    });
  }

  public saved(documentPath: string, text: string, savedAt: number): void {
    this.following(documentPath).unkept = { text, savedAt };
  }

  /** Another program changed the file; what the app had saved is no longer on disk. */
  public async replacedOutside(documentPath: string, text: string, savedAt: number): Promise<void> {
    if (text.trim() === "") return;
    await this.bounded(() => this.keep(documentPath, text, savedAt, "outside"));
  }

  /** The state a restore is about to replace. Throws when it could not be kept: then nothing may be replaced. */
  public async keepBeforeRestore(documentPath: string, text: string, savedAt: number): Promise<void> {
    if (text.trim() === "") return;
    await this.store.keep(documentPath, text, savedAt, "restore");
    this.following(documentPath).lastKeptAt = this.now();
  }

  public async moved(fromPath: string, toPath: string): Promise<void> {
    await this.store.moved(fromPath, toPath).catch(() => undefined);
    for (const [documentPath, document] of [...this.documents]) {
      if (documentPath !== fromPath && !documentPath.startsWith(`${fromPath}${path.sep}`)) continue;
      this.documents.delete(documentPath);
      this.documents.set(`${toPath}${documentPath.slice(fromPath.length)}`, { ...document, lastKeptAt: undefined });
    }
  }

  public failing(documentPath: string): boolean {
    return this.documents.get(documentPath)?.failing ?? false;
  }

  /** At quit: the last saved state of each document, in case another program overwrites it before the next start. */
  public async flush(): Promise<void> {
    await this.bounded(async () => {
      for (const [documentPath, { unkept }] of this.documents) {
        if (unkept !== null && unkept.text.trim() !== "") await this.keep(documentPath, unkept.text, unkept.savedAt, "auto");
      }
    });
  }

  private async keep(documentPath: string, text: string, savedAt: number, reason: "auto" | "outside"): Promise<void> {
    const document = this.following(documentPath);
    try {
      await this.store.keep(documentPath, text, savedAt, reason);
      document.lastKeptAt = this.now();
      document.failing = false;
    } catch {
      document.failing = true;
    }
  }

  private following(documentPath: string): Following {
    let document = this.documents.get(documentPath);
    if (document === undefined) {
      document = { lastKeptAt: undefined, unkept: null, failing: false };
      this.documents.set(documentPath, document);
    }
    return document;
  }

  private async bounded(work: () => Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, this.waitMs); });
    await Promise.race([work().catch(() => undefined), limit]);
    clearTimeout(timer);
  }
}
