/**
 * Composition root of the read-only side view (MPV-01, MPV-03, MPV-06): which document is shown, and how its links,
 * pictures and Synced Blocks are found in its own Project. The open Project is never asked and never changed, except by
 * 「この Project に切り替える」, which is the ordinary switch.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { renderMarkdownPreview, type PreviewQuoteMap } from "../../../renderer/markdown-renderer";
import { resolvePreviewInternalLinks, type PreviewProjectLinkApi } from "../../../renderer/preview-links";
import { resolvePreviewMedia, type ProjectMediaApi } from "../../../renderer/project-media";
import { resolveSyncedBlocksForPreview } from "../../../renderer/synced-preview";
import type { SyncedBlockResolveResult } from "../../../renderer/synced-block";
import { REFERENCE_VIEW_CATEGORY, REFERENCE_VIEW_COMMANDS } from "../manifest";
import type { ReferenceDocument } from "../shared/ipc-contract";
import type { ReferenceViewPreloadApi } from "../shared/preload-api";
import { documentNamed, failureWords } from "../shared/words";
import { openReferencePicker } from "./picker";
import { createReferenceFrame, placeReferenceFrame, type ReferenceFrame } from "./view";
import "./reference-view.css";

export interface RegisterReferenceViewDeps {
  readonly document: Document;
  /** Core's editor area; the frame stands in it beside the manuscript. */
  readonly area: HTMLElement;
  readonly commandRegistry: CommandRegistry;
  readonly api: () => ReferenceViewPreloadApi | null;
  /** The registered Project that is open, if one is. */
  readonly currentProject: () => string | null;
  readonly resolveQuotes: (text: string) => Promise<PreviewQuoteMap>;
  readonly openExternal: (url: string) => void;
  /** The ordinary switch, then opening the document to write; false when either did not happen. */
  readonly switchTo: (projectIdentityId: string, fileId: string) => Promise<boolean>;
  /** The frame was opened, closed, or shows another document. */
  readonly onDidChange: () => void;
  readonly focusEditor: () => void;
  readonly reportStatus: (notice: { readonly level: "info" | "error"; readonly message: string }) => void;
}

export interface ReferenceViewFeature {
  /** "Project/name" of the document on screen; null when the frame is closed. */
  shownName(): string | null;
  /** Shows a document by its Project-relative name; false when it could not be found. */
  view(projectIdentityId: string, relativePath: string): Promise<boolean>;
}

interface Shown { readonly projectIdentityId: string; readonly projectTitle: string; readonly document: ReferenceDocument }

/** The viewed Project behind the interfaces the preview already uses for the open one. */
function readers(api: ReferenceViewPreloadApi): { links: PreviewProjectLinkApi; media: ProjectMediaApi; synced: (projectId: string) => (target: string) => Promise<SyncedBlockResolveResult> } {
  return {
    links: {
      resolveInternalLink: async ({ projectId, target }) => {
        const found = await api.link(projectId, target);
        return found.kind === "ok" ? { kind: "resolved", ...found.document } : { kind: "missing", message: failureWords(found.code) };
      }
    },
    media: {
      resolveProjectAsset: async ({ projectId, relativePath }) => {
        const asset = await api.asset(projectId, relativePath);
        return asset.kind === "resolved" ? asset : { kind: "error", code: "missing", message: `画像を表示できません：${relativePath}` };
      }
    },
    synced: (projectId) => async (target) => {
      const found = await api.syncedSource(projectId, target);
      return found.kind === "ok"
        ? { kind: "resolved", target: found.document.displayName, ...found.document, text: found.text }
        : { kind: "missing", message: `同期ブロックの元の文書を表示できません：${target}` };
    }
  };
}

export function registerReferenceView(deps: RegisterReferenceViewDeps): ReferenceViewFeature {
  let frame: ReferenceFrame | null = null;
  let remove: (() => void) | null = null;
  let shown: Shown | null = null;
  /** The last asked-for document wins over slower earlier ones. */
  let serial = 0;

  const requireApi = (): ReferenceViewPreloadApi => {
    const api = deps.api();
    if (api === null) throw new Error("この画面では別の Project の文書を見られません。");
    return api;
  };

  function ensureFrame(): ReferenceFrame {
    if (frame !== null) return frame;
    frame = createReferenceFrame(deps.document, {
      choose: () => { void choose(); },
      reload: () => { void reload(); },
      switchProject: () => { void switchProject(); },
      close,
      openLink: (target) => { void follow(target); }
    });
    remove = placeReferenceFrame(deps.area, frame.element);
    return frame;
  }

  function close(): void {
    if (frame === null) return;
    serial += 1;
    const hadFocus = frame.element.contains(deps.document.activeElement);
    remove?.();
    frame = null;
    remove = null;
    shown = null;
    deps.onDidChange();
    if (hadFocus) deps.focusEditor();
  }

  async function show(next: Shown, keepPosition = false): Promise<void> {
    const api = requireApi();
    const mine = (serial += 1);
    const { projectIdentityId: projectId } = next;
    const words = { project: next.projectTitle, document: next.document.displayName };
    const read = await api.read(projectId, next.document.fileId).catch(() => ({ kind: "error", code: "document-unreadable" }) as const);
    if (mine !== serial) return;
    if (read.kind === "error") {
      shown = next;
      ensureFrame().fail(words, read.code);
      deps.onDidChange();
      return;
    }
    const text = read.text.replace(/^\uFEFF/u, "");
    const { links, media, synced } = readers(api);
    const [linkMap, mediaMap, quotes, syncedBlocks] = await Promise.all([
      resolvePreviewInternalLinks(links, projectId, text),
      resolvePreviewMedia(media, projectId, text),
      deps.resolveQuotes(text),
      resolveSyncedBlocksForPreview(text, { projectId, rootTarget: read.document.displayName, resolve: synced(projectId), links, media, quotes: deps.resolveQuotes })
    ]);
    if (mine !== serial) return;
    shown = next;
    ensureFrame().show(words, (body) => renderMarkdownPreview(body, text, quotes, "horizontal", {
      onOpenExternal: deps.openExternal,
      syncedBlocks,
      onOpenSyncedBlock: ({ fileId, target }) => { void show({ ...next, document: { fileId, displayName: target } }); }
    }, linkMap, mediaMap), keepPosition);
    deps.onDidChange();
  }

  async function follow(target: string): Promise<void> {
    const from = shown;
    if (from === null) return;
    const found = await requireApi().link(from.projectIdentityId, target);
    if (shown !== from) return;
    if (found.kind === "error") { frame?.notice(failureWords(found.code)); return; }
    await show({ ...from, document: found.document });
    frame?.focus();
  }

  async function choose(): Promise<void> {
    const api = requireApi();
    const listed = await api.projects();
    if (listed.kind === "error") { deps.reportStatus({ level: "error", message: failureWords(listed.code) }); return; }
    const open = deps.currentProject()?.toLowerCase();
    const projects = listed.projects.filter((project) => project.projectIdentityId.toLowerCase() !== open);
    if (!projects.some((project) => project.available)) {
      deps.reportStatus({ level: "error", message: projects.length === 0
        ? "見られる別の Project がありません。Research Table に戻り、「今ある Project を加える…」で登録すると、ここから見られます。"
        : "登録した別の Project が、この PC では見つかりません。フォルダーが移動していないか確かめてください。" });
      return;
    }
    const choice = await openReferencePicker(deps.document, { projects, initial: shown?.projectIdentityId, documents: (id) => api.documents(id) });
    if (choice === null) return;
    await show({ projectIdentityId: choice.project.projectIdentityId, projectTitle: choice.project.title, document: choice.document });
    frame?.focus();
  }

  async function reload(): Promise<void> {
    if (shown === null) return;
    await show(shown, true);
    if (frame?.element.querySelector(".reference-view-failure") === null) frame.notice("読み直しました。");
  }

  async function switchProject(): Promise<void> {
    const target = shown;
    if (target === null) return;
    if (await deps.switchTo(target.projectIdentityId, target.document.fileId)) close();
    else frame?.notice("切り替えられませんでした。画面の下の知らせを確かめてください。");
  }

  const handlers: Readonly<Record<(typeof REFERENCE_VIEW_COMMANDS)[number]["id"], () => void | Promise<void>>> = {
    "maginalia.referenceView.open": choose,
    "maginalia.referenceView.reload": reload,
    "maginalia.referenceView.switchProject": switchProject,
    "maginalia.referenceView.close": close
  };
  for (const command of REFERENCE_VIEW_COMMANDS) deps.commandRegistry.register({ ...command, category: REFERENCE_VIEW_CATEGORY }, () => handlers[command.id]());

  return {
    shownName: () => (shown === null ? null : `${shown.projectTitle}/${shown.document.displayName}`),
    async view(projectIdentityId, relativePath) {
      const api = requireApi();
      const projects = await api.projects();
      const project = projects.kind === "ok" ? projects.projects.find((entry) => entry.projectIdentityId.toLowerCase() === projectIdentityId.toLowerCase()) : undefined;
      if (project === undefined) return false;
      const listed = await api.documents(project.projectIdentityId);
      const document = listed.kind === "ok" ? documentNamed(listed.documents, relativePath) : undefined;
      if (document === undefined) return false;
      await show({ projectIdentityId: project.projectIdentityId, projectTitle: project.title, document });
      frame?.focus();
      return true;
    }
  };
}
