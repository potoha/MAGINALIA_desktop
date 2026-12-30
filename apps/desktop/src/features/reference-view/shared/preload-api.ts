/** Preload exposure of the read-only side view: `window.maginalia.referenceView` (MPV). Nothing here writes. */
import {
  REFERENCE_VIEW_ASSET_CHANNEL,
  REFERENCE_VIEW_DOCUMENTS_CHANNEL,
  REFERENCE_VIEW_LINK_CHANNEL,
  REFERENCE_VIEW_PROJECTS_CHANNEL,
  REFERENCE_VIEW_READ_CHANNEL,
  REFERENCE_VIEW_SYNCED_CHANNEL,
  type ReferenceAssetResult,
  type ReferenceDocumentsResult,
  type ReferenceLinkResult,
  type ReferenceProjectsResult,
  type ReferenceReadResult
} from "./ipc-contract";

export interface ReferenceViewPreloadApi {
  projects(): Promise<ReferenceProjectsResult>;
  documents(projectIdentityId: string): Promise<ReferenceDocumentsResult>;
  read(projectIdentityId: string, fileId: string): Promise<ReferenceReadResult>;
  /** The document a `[[link]]` of that Project names. */
  link(projectIdentityId: string, target: string): Promise<ReferenceLinkResult>;
  /** The saved text a Synced Block of that Project shows. */
  syncedSource(projectIdentityId: string, target: string): Promise<ReferenceReadResult>;
  asset(projectIdentityId: string, relativePath: string): Promise<ReferenceAssetResult>;
}

export type ReferenceViewInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createReferenceViewPreloadApi(invoke: ReferenceViewInvoke): ReferenceViewPreloadApi {
  return {
    projects: () => invoke(REFERENCE_VIEW_PROJECTS_CHANNEL) as Promise<ReferenceProjectsResult>,
    documents: (projectIdentityId) => invoke(REFERENCE_VIEW_DOCUMENTS_CHANNEL, { projectIdentityId }) as Promise<ReferenceDocumentsResult>,
    read: (projectIdentityId, fileId) => invoke(REFERENCE_VIEW_READ_CHANNEL, { projectIdentityId, fileId }) as Promise<ReferenceReadResult>,
    link: (projectIdentityId, target) => invoke(REFERENCE_VIEW_LINK_CHANNEL, { projectIdentityId, target }) as Promise<ReferenceLinkResult>,
    syncedSource: (projectIdentityId, target) => invoke(REFERENCE_VIEW_SYNCED_CHANNEL, { projectIdentityId, target }) as Promise<ReferenceReadResult>,
    asset: (projectIdentityId, relativePath) => invoke(REFERENCE_VIEW_ASSET_CHANNEL, { projectIdentityId, relativePath }) as Promise<ReferenceAssetResult>
  };
}
