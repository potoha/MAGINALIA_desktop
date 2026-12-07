/**
 * Composition root of 「選んだ文を Shelf に追加」 (0.2.10, #71 A). The renderer entry calls it once. Palette and
 * the selection context menu dispatch the same command id. The selection is read once, before the dialog opens,
 * so a later edit cannot change what is added; the manuscript is never edited.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { SHELF_CAPTURE_CATEGORY, SHELF_CAPTURE_COMMANDS, SHELF_CAPTURE_MENU } from "../manifest";
import type { ShelfCapturePreloadApi } from "../shared/preload-api";
import { openCaptureDialog } from "./capture-dialog";
import "./shelf-capture.css";

export interface ShelfCaptureWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  getSelection(): { readonly start: number; readonly end: number };
  focus?(): void;
}

export interface RegisterShelfCaptureDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: ShelfCaptureWritingPort;
  readonly api: () => ShelfCapturePreloadApi | null;
  /** Refresh the Shelf list after a committed write (best effort). */
  readonly refreshShelf?: () => void | Promise<void>;
}

export function showShelfCaptureNotice(doc: Document, message: string, state: "ok" | "error"): HTMLElement {
  let notice = doc.querySelector<HTMLElement>(".shelf-capture-notice");
  if (notice === null) {
    notice = doc.createElement("div");
    notice.className = "shelf-capture-notice";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    doc.body.append(notice);
  }
  notice.dataset.state = state;
  notice.textContent = message;
  notice.hidden = false;
  const shown = notice;
  const view = doc.defaultView;
  const timer = Number(shown.dataset.timer ?? "0");
  if (timer > 0) view?.clearTimeout(timer);
  shown.dataset.timer = String(view?.setTimeout(() => { shown.hidden = true; delete shown.dataset.timer; }, 8000) ?? 0);
  return shown;
}

export function registerShelfCapture(deps: RegisterShelfCaptureDeps): () => void {
  let running = false;
  const add = async (): Promise<void> => {
    if (running) return;
    const state = deps.writing.getDocumentState();
    if (state === null) return;
    const range = deps.writing.getSelection();
    const selection = state.currentText.slice(Math.min(range.start, range.end), Math.max(range.start, range.end));
    if (selection.trim().length === 0) throw new Error("文を選んでから実行してください（空白だけの選択は追加できません）。");
    const api = deps.api();
    if (api === null) throw new Error("この環境では Shelf に追加できません。");
    running = true;
    try {
      const request = await openCaptureDialog(deps.document, selection);
      deps.writing.focus?.();
      if (request === null) return;
      const result = await api.add(request).catch(() => null);
      if (result === null) {
        showShelfCaptureNotice(deps.document, "Shelf に追加できませんでした。", "error");
        return;
      }
      if (result.kind === "error") {
        showShelfCaptureNotice(deps.document, result.message, "error");
        return;
      }
      showShelfCaptureNotice(deps.document, result.kind === "added" ? "Shelf に追加しました。" : "同じ内容はすでに追加されています（二重には登録していません）。", "ok");
      try { await deps.refreshShelf?.(); } catch { /* the write is committed either way */ }
    } finally {
      running = false;
    }
  };
  const disposers = [
    ...SHELF_CAPTURE_COMMANDS.map((command) => deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: SHELF_CAPTURE_CATEGORY,
      keywords: command.keywords,
      when: command.when
    }, add)),
    ...SHELF_CAPTURE_MENU.map((entry) => deps.contextMenuRegistry.register(entry))
  ];
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
