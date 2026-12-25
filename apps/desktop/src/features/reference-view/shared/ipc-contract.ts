/**
 * IPC of the read-only side view of another Project's document (MPV, specs/multi-project.md).
 * Every channel lists or reads. Requests name a registered Project by its identity and a document by an opaque ID or
 * by the Project-relative name written in a manuscript; no path of this PC crosses in either direction.
 */
import type { ProjectAssetResult } from "../../../project-assets";

export const REFERENCE_VIEW_PROJECTS_CHANNEL = "maginalia:reference-view:projects";
export const REFERENCE_VIEW_DOCUMENTS_CHANNEL = "maginalia:reference-view:documents";
export const REFERENCE_VIEW_READ_CHANNEL = "maginalia:reference-view:read";
export const REFERENCE_VIEW_LINK_CHANNEL = "maginalia:reference-view:link";
export const REFERENCE_VIEW_SYNCED_CHANNEL = "maginalia:reference-view:synced-source";
export const REFERENCE_VIEW_ASSET_CHANNEL = "maginalia:reference-view:asset";

export const REFERENCE_VIEW_CHANNELS = Object.freeze([
  REFERENCE_VIEW_PROJECTS_CHANNEL, REFERENCE_VIEW_DOCUMENTS_CHANNEL, REFERENCE_VIEW_READ_CHANNEL,
  REFERENCE_VIEW_LINK_CHANNEL, REFERENCE_VIEW_SYNCED_CHANNEL, REFERENCE_VIEW_ASSET_CHANNEL
] as const);

export interface ReferenceProject {
  readonly projectIdentityId: string;
  readonly title: string;
  /** False when the folder is not on this PC or cannot be opened. */
  readonly available: boolean;
}

export interface ReferenceDocument {
  readonly fileId: string;
  /** Project-relative, with `/`. */
  readonly displayName: string;
}

export type ReferenceFailureCode = "invalid-request" | "project-unavailable" | "document-missing" | "document-too-large" | "document-unreadable";
export interface ReferenceFailure { readonly kind: "error"; readonly code: ReferenceFailureCode }

export type ReferenceProjectsResult = { readonly kind: "ok"; readonly projects: readonly ReferenceProject[] } | ReferenceFailure;
export type ReferenceDocumentsResult = { readonly kind: "ok"; readonly documents: readonly ReferenceDocument[] } | ReferenceFailure;
export type ReferenceReadResult = { readonly kind: "ok"; readonly document: ReferenceDocument; readonly text: string } | ReferenceFailure;
export type ReferenceLinkResult = { readonly kind: "ok"; readonly document: ReferenceDocument } | ReferenceFailure;
export type ReferenceAssetResult = ProjectAssetResult | ReferenceFailure;
