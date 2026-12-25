/**
 * Main-process side of the read-only side view (MPV-04, MPV-05).
 *
 * - It has a `DocumentWorkspaceService` of its own and a private owner per Project. The window therefore never owns the
 *   viewed Project: the write channels (save, image import, rename, trash) refuse its IDs, and viewing never replaces
 *   the Project the window has open.
 * - No document session is opened, nothing is remembered as "the last Project", and no function here writes.
 * - Only Projects registered with the Research Table are reachable, by identity. Paths stay in main.
 * - Every channel checks the sender (fail-closed).
 */
import { lstat, readFile } from "node:fs/promises";
import { DocumentWorkspaceService } from "../../../document-workspace";
import { MAX_MARKDOWN_BYTES } from "../../../markdown-ipc";
import { ProjectAssetService } from "../../../project-assets";
import { validateInternalLinkTarget } from "../../../project-links";
import {
  REFERENCE_VIEW_ASSET_CHANNEL,
  REFERENCE_VIEW_DOCUMENTS_CHANNEL,
  REFERENCE_VIEW_LINK_CHANNEL,
  REFERENCE_VIEW_PROJECTS_CHANNEL,
  REFERENCE_VIEW_READ_CHANNEL,
  REFERENCE_VIEW_SYNCED_CHANNEL,
  type ReferenceAssetResult,
  type ReferenceDocument,
  type ReferenceDocumentsResult,
  type ReferenceFailure,
  type ReferenceFailureCode,
  type ReferenceLinkResult,
  type ReferenceProject,
  type ReferenceProjectsResult,
  type ReferenceReadResult
} from "../shared/ipc-contract";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MAX_TARGET_CHARS = 1_024;

export interface ReferenceViewSources {
  /** The Projects registered with the active Research Table (empty without one). */
  readonly registeredProjects: () => Promise<readonly ReferenceProject[]>;
  /** The validated folder of one registered Project; null when it is not registered or not on this PC. */
  readonly resolveProjectRoot: (projectIdentityId: string) => Promise<string | null>;
}

interface OpenedProject { readonly owner: object; readonly documentId: string }
type Located = { readonly document: ReferenceDocument; readonly canonicalPath: string };

const failure = (code: ReferenceFailureCode): ReferenceFailure => ({ kind: "error", code });
const isMissing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "ENOENT";

export class ReferenceViewService {
  private readonly workspace = new DocumentWorkspaceService();
  private readonly assets = new ProjectAssetService(this.workspace);
  private readonly opened = new Map<string, OpenedProject>();

  public constructor(private readonly sources: ReferenceViewSources) {}

  public async projects(): Promise<ReferenceProjectsResult> {
    const projects = await this.sources.registeredProjects();
    return { kind: "ok", projects: projects.map(({ projectIdentityId, title, available }) => ({ projectIdentityId, title, available })) };
  }

  /** Looks the Project up again, so a moved or unregistered Project is noticed when the list is asked for. */
  public async documents(projectIdentityId: string): Promise<ReferenceDocumentsResult> {
    const project = await this.open(projectIdentityId);
    if (project === null) return failure("project-unavailable");
    const records = await this.workspace.listProjectMarkdownForOwner(project.owner, project.documentId);
    if ("kind" in records) return failure("project-unavailable");
    return { kind: "ok", documents: records.map(({ manuscriptId, displayName }) => ({ fileId: manuscriptId, displayName })) };
  }

  public async read(projectIdentityId: string, fileId: string): Promise<ReferenceReadResult> {
    const project = await this.open(projectIdentityId);
    if (project === null) return failure("project-unavailable");
    const found = await this.workspace.resolveProjectManuscriptPath(project.owner, project.documentId, fileId);
    return found.kind === "resolved"
      ? this.readText({ document: { fileId: found.manuscriptId, displayName: found.displayName }, canonicalPath: found.canonicalPath })
      : failure("document-missing");
  }

  public async link(projectIdentityId: string, target: string): Promise<ReferenceLinkResult> {
    const found = await this.locate(projectIdentityId, target);
    return "kind" in found ? found : { kind: "ok", document: found.document };
  }

  public async syncedSource(projectIdentityId: string, target: string): Promise<ReferenceReadResult> {
    if (!/\.(?:md|markdown)$/iu.test(target)) return failure("invalid-request");
    const found = await this.locate(projectIdentityId, target);
    return "kind" in found ? found : this.readText(found);
  }

  public async asset(projectIdentityId: string, relativePath: string): Promise<ReferenceAssetResult> {
    const project = await this.known(projectIdentityId);
    return project === null ? failure("project-unavailable") : this.assets.resolveForOwner(project.owner, project.documentId, relativePath);
  }

  private async locate(projectIdentityId: string, target: string): Promise<Located | ReferenceFailure> {
    if (validateInternalLinkTarget(target).kind !== "valid") return failure("invalid-request");
    const project = await this.known(projectIdentityId);
    if (project === null) return failure("project-unavailable");
    const found = await this.workspace.resolveProjectManuscriptByRelativeName(project.owner, project.documentId, target);
    return found.kind === "resolved"
      ? { document: { fileId: found.manuscriptId, displayName: found.displayName }, canonicalPath: found.canonicalPath }
      : failure("document-missing");
  }

  private async readText({ document, canonicalPath }: Located): Promise<ReferenceReadResult> {
    try {
      const stats = await lstat(canonicalPath);
      if (!stats.isFile()) return failure("document-missing");
      if (stats.size > MAX_MARKDOWN_BYTES) return failure("document-too-large");
      return { kind: "ok", document, text: await readFile(canonicalPath, "utf8") };
    } catch (error: unknown) {
      return failure(isMissing(error) ? "document-missing" : "document-unreadable");
    }
  }

  /** The Project as last opened here: the pictures and links of one document do not each look it up again. */
  private async known(projectIdentityId: string): Promise<OpenedProject | null> {
    return this.opened.get(projectIdentityId.toLowerCase()) ?? this.open(projectIdentityId);
  }

  private async open(projectIdentityId: string): Promise<OpenedProject | null> {
    const key = projectIdentityId.toLowerCase();
    const root = await this.sources.resolveProjectRoot(projectIdentityId).catch(() => null);
    const owner = this.opened.get(key)?.owner ?? Object.freeze({});
    const result = root === null ? null : await this.workspace.openForOwner(owner, root);
    if (result === null || result.kind !== "opened") {
      this.opened.delete(key);
      return null;
    }
    const project = { owner, documentId: result.document.documentId };
    this.opened.set(key, project);
    return project;
  }
}

export interface ReferenceViewIpcMain {
  handle(channel: string, listener: (event: { readonly sender: object }, ...args: unknown[]) => unknown): void;
}

/** The request's string fields, or null when it holds anything else. */
function fields(request: unknown, names: readonly string[]): readonly string[] | null {
  if (request === null || typeof request !== "object" || Reflect.ownKeys(request).length !== names.length) return null;
  const values = names.map((name) => (request as Record<string, unknown>)[name]);
  if (!values.every((value): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_TARGET_CHARS)) return null;
  return UUID.test(values[0]!) ? values : null;
}

export function registerReferenceViewMain(options: ReferenceViewSources & {
  readonly ipcMain: ReferenceViewIpcMain;
  /** Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
}): void {
  const service = new ReferenceViewService(options);
  const handle = (channel: string, names: readonly string[], run: (values: readonly string[]) => Promise<unknown>): void => {
    options.ipcMain.handle(channel, async (event, ...args) => {
      const values = names.length === 0 ? (args.length === 0 ? [] : null) : args.length === 1 ? fields(args[0], names) : null;
      if (values === null || options.isTrustedSender?.(event.sender) !== true) return failure("invalid-request");
      try {
        return await run(values);
      } catch {
        return failure("project-unavailable");
      }
    });
  };
  handle(REFERENCE_VIEW_PROJECTS_CHANNEL, [], () => service.projects());
  handle(REFERENCE_VIEW_DOCUMENTS_CHANNEL, ["projectIdentityId"], ([id]) => service.documents(id!));
  handle(REFERENCE_VIEW_READ_CHANNEL, ["projectIdentityId", "fileId"], ([id, fileId]) => service.read(id!, fileId!));
  handle(REFERENCE_VIEW_LINK_CHANNEL, ["projectIdentityId", "target"], ([id, target]) => service.link(id!, target!));
  handle(REFERENCE_VIEW_SYNCED_CHANNEL, ["projectIdentityId", "target"], ([id, target]) => service.syncedSource(id!, target!));
  handle(REFERENCE_VIEW_ASSET_CHANNEL, ["projectIdentityId", "relativePath"], ([id, relativePath]) => service.asset(id!, relativePath!));
}
