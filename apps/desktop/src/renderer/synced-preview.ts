/**
 * Synced Blocks made ready to draw: composition, then each child's own links, pictures and quotations. Used for the
 * open Project's documents and for a document of another Project shown read-only.
 */
import type { PreviewQuoteMap, PreviewSyncedBlock } from "./markdown-renderer";
import { resolvePreviewInternalLinks, type PreviewProjectLinkApi } from "./preview-links";
import { resolvePreviewMedia, type ProjectMediaApi } from "./project-media";
import { stripDerivedReferenceList } from "./reference-list";
import { resolveProjectComposition, type ComposedSyncedBlock, type SyncedBlockResolveResult } from "./synced-block";

export interface SyncedPreviewSource {
  readonly projectId: string;
  /** Project-relative name of the document that holds the blocks. */
  readonly rootTarget: string;
  readonly resolve: (target: string) => Promise<SyncedBlockResolveResult>;
  readonly links: PreviewProjectLinkApi | null;
  readonly media: ProjectMediaApi | null;
  readonly quotes: (text: string) => Promise<PreviewQuoteMap>;
}

export async function resolveSyncedBlocksForPreview(text: string, source: SyncedPreviewSource): Promise<ReadonlyMap<string, PreviewSyncedBlock>> {
  const composition = await resolveProjectComposition(text, { rootTarget: source.rootTarget, resolve: source.resolve });
  const hydrate = async (block: ComposedSyncedBlock): Promise<PreviewSyncedBlock> => {
    if (block.kind !== "resolved" || block.markdown === undefined) return block;
    // A child may carry its own previously generated list, but composition
    // presents one parent-derived result. Keep source unchanged and fail
    // closed rather than rendering ambiguous generated markers as prose.
    const stripped = stripDerivedReferenceList(block.markdown);
    if (stripped.kind === "conflict") {
      return { kind: "unresolved", marker: block.marker, target: block.target, message: "Synced document has an invalid derived reference list." };
    }
    const markdown = stripped.text;
    const children = new Map<string, PreviewSyncedBlock>();
    for (const [key, child] of block.children ?? []) children.set(key, await hydrate(child));
    const [internalLinks, media, quotes] = await Promise.all([
      resolvePreviewInternalLinks(source.links, source.projectId, markdown),
      resolvePreviewMedia(source.media, source.projectId, markdown),
      source.quotes(markdown)
    ]);
    return { ...block, markdown, children, internalLinks, media, quotes };
  };
  const blocks = new Map<string, PreviewSyncedBlock>();
  for (const [key, block] of composition.blocks) blocks.set(key, await hydrate(block));
  return blocks;
}
