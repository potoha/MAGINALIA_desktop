/**
 * Resolves Synced Block markers for the CodeMirror live preview (0.2.16). The composition itself is the Preview pane's
 * (`resolveSyncedPreviewBlocks`), handed in through `resolve`; this class only schedules it, drops outdated answers and retries
 * after a failure. The parent's marker text is never touched.
 */
import type { SyncedBlockPreview, SyncedPreviewMap } from "./live-preview";
import { MarkerPreviewResolver } from "./marker-resolver";

export interface SyncedPreviewDeps {
  readonly getText: () => string | null;
  readonly resolve: ((text: string) => Promise<SyncedPreviewMap>) | null;
  readonly apply: (map: SyncedPreviewMap) => void;
  readonly delayMs?: number;
  readonly retryDelaysMs?: readonly number[];
}

const UNAVAILABLE: SyncedBlockPreview = Object.freeze({ state: "unresolved", label: "", message: "同期ブロックを読み込めません。参照先を開けるか確認してください。", signature: "unavailable" });
const NOT_FOUND: SyncedBlockPreview = Object.freeze({ state: "unresolved", label: "", message: "同期ブロックを表示できません。Project の文書として開いているときに表示します。", signature: "not-found" });

export class SyncedPreviewResolver extends MarkerPreviewResolver<SyncedBlockPreview> {
  public constructor(deps: SyncedPreviewDeps) {
    super({ delayMs: 400, ...deps, kind: "synced-block", unavailable: UNAVAILABLE, notFound: NOT_FOUND });
  }
}
