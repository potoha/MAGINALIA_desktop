/**
 * Adapts the Preview pane's composed Synced Blocks (`PreviewSyncedBlock`) to the CodeMirror live preview cards (0.2.16).
 * Rendering is the Preview's own `renderMarkdownPreview` (same projection rules: no front matter, no first H1, nested blocks);
 * the card is read only and opens its source through the callbacks the host passes in.
 */
import { renderMarkdownPreview, type PreviewSyncedBlock } from "../../../renderer/markdown-renderer";
import type { SyncedBlockPreview, SyncedPreviewMap } from "./live-preview";

export interface SyncedCardHost {
  readonly onOpenSyncedBlock: (block: { readonly fileId: string; readonly target: string }) => void;
  readonly onOpenInternal: (link: { readonly target: string; readonly fileId: string }) => void;
  readonly onOpenExternal: (url: string) => void;
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item instanceof Map ? [...item.entries()] : item);
}

/** Everything that changes what a block shows; an equal signature keeps the rendered card (no flicker while typing). */
export function syncedBlockSignature(block: PreviewSyncedBlock): string {
  return stableJson([block.kind, block.fileId, block.displayName, block.target, block.markdown, block.message, block.internalLinks, block.media, block.quotes, block.children]);
}

export function createSyncedPreviewMap(blocks: ReadonlyMap<string, PreviewSyncedBlock>, host: SyncedCardHost): SyncedPreviewMap {
  const result = new Map<string, SyncedBlockPreview>();
  for (const [marker, block] of blocks) {
    const open = block.kind === "resolved" && block.fileId !== undefined && block.target !== undefined
      ? () => host.onOpenSyncedBlock({ fileId: block.fileId!, target: block.target! })
      : undefined;
    if (block.kind === "resolved" && block.markdown !== undefined) {
      result.set(marker, Object.freeze({
        state: "resolved" as const,
        label: block.displayName ?? block.target ?? "",
        signature: syncedBlockSignature(block),
        open,
        renderBody: (container: HTMLElement) => {
          // Read only: the child never receives parent source maps, editable ranges or table targets.
          renderMarkdownPreview(container, block.markdown!, block.quotes ?? new Map(), "horizontal", {
            sourceMode: "already-projected",
            onOpenExternal: host.onOpenExternal,
            onOpenInternal: host.onOpenInternal,
            onOpenSyncedBlock: host.onOpenSyncedBlock,
            syncedBlocks: block.children
          }, block.internalLinks, block.media);
        }
      }));
    } else {
      result.set(marker, Object.freeze({
        state: "unresolved" as const,
        label: block.displayName ?? block.target ?? "",
        message: block.message ?? "同期ブロックを表示できません。",
        signature: syncedBlockSignature(block)
      }));
    }
  }
  return result;
}
