/**
 * Composition root of 「この文書の前の状態を見る」 (#64). Going back is one ordinary edit: the current text is saved and
 * kept first, Ctrl+Z takes the restore back, and the replaced state is also in the list.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { DOCUMENT_HISTORY_CATEGORY, DOCUMENT_HISTORY_COMMANDS, HISTORY_TREE_JUMP_COMMAND_ID, HISTORY_TREE_MORE_COMMAND_ID, HISTORY_TREE_TOGGLE_COMMAND_ID } from "../manifest";
import type { DocumentHistoryPreloadApi } from "../shared/preload-api";
import { openHistoryDialog } from "./history-dialog";
import type { TreeKeeper } from "./tree-keeper";

export interface HistoryWritingPort {
  getDocumentState(): { readonly documentId: string; readonly displayName: string; readonly currentText: string } | null;
  replaceText(text: string): boolean;
  focus?(): void;
}

export interface RegisterDocumentHistoryDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly writing: HistoryWritingPort;
  readonly api: () => DocumentHistoryPreloadApi | null;
  /** Saves the document now; false when it could not be saved. */
  readonly save: (documentId: string) => Promise<boolean>;
  readonly reportStatus: (notice: { readonly level: "info" | "error"; readonly message: string }) => void;
}

const NOT_SAVED = "今の文書を保存できないため、前の状態は開きませんでした。先に保存の問題を直してください。";
const CHANGED = "文書が変わったため、戻しませんでした。もう一度実行してください。";

export function registerDocumentHistory(deps: RegisterDocumentHistoryDeps): () => void {
  let opened = false;
  const stop = (message: string): void => deps.reportStatus({ level: "error", message });

  async function run(): Promise<void> {
    const api = deps.api();
    const start = deps.writing.getDocumentState();
    if (api === null || start === null) return;
    const { documentId } = start;
    if (!(await deps.save(documentId))) { stop(NOT_SAVED); return; }
    const listed = await api.list(documentId);
    const current = deps.writing.getDocumentState();
    if (current?.documentId !== documentId) return;
    if (listed.kind !== "listed") { stop(listed.message); return; }
    const choice = await openHistoryDialog(deps.document, {
      displayName: current.displayName,
      currentText: current.currentText,
      entries: listed.entries,
      failing: listed.failing,
      read: (entryId) => api.read({ sessionId: documentId, entryId })
    });
    if (choice === null) return;
    // Whatever changed while the dialog was open (another window) is saved, and so kept, too.
    if (!(await deps.save(documentId))) { stop(NOT_SAVED); return; }
    const before = deps.writing.getDocumentState();
    const kept = await api.keepCurrent(documentId);
    if (kept.kind !== "kept") { stop(kept.message); return; }
    const now = deps.writing.getDocumentState();
    if (now?.documentId !== documentId || now.currentText !== before?.currentText || !deps.writing.replaceText(choice.text)) { stop(CHANGED); return; }
    if (!(await deps.save(documentId))) { stop("前の状態に戻しましたが、まだ保存できていません。"); return; }
    deps.reportStatus({ level: "info", message: `${choice.label} の状態に戻しました。取り消し（Ctrl+Z）で元に戻せます。` });
  }

  return deps.commandRegistry.register({ ...DOCUMENT_HISTORY_COMMANDS[0], category: DOCUMENT_HISTORY_CATEGORY }, async () => {
    if (opened) return;
    opened = true;
    try {
      await run();
    } finally {
      opened = false;
      deps.writing.focus?.();
    }
  });
}


export function registerHistoryTree(deps: {
  readonly commandRegistry: CommandRegistry;
  readonly tree: TreeKeeper;
  readonly reportStatus: RegisterDocumentHistoryDeps["reportStatus"];
  readonly focus: () => void;
}): void {
  const nodeOf = (value: unknown): number => Number((value as { readonly node?: unknown } | undefined)?.node);
  deps.commandRegistry.register({ id: HISTORY_TREE_JUMP_COMMAND_ID, title: "履歴ツリーのこの状態にする", category: DOCUMENT_HISTORY_CATEGORY, visibility: "internal", when: "editor.hasDocument" }, (args) => {
    if (deps.tree.jump(nodeOf(args))) deps.reportStatus({ level: "info", message: "選んだ状態にしました。取り消し（Ctrl+Z）で元に戻せます。" });
    deps.focus();
  });
  deps.commandRegistry.register({ id: HISTORY_TREE_TOGGLE_COMMAND_ID, title: "履歴ツリーの分岐を開く・たたむ", category: DOCUMENT_HISTORY_CATEGORY, visibility: "internal" }, (args) => deps.tree.toggle(nodeOf(args)));
  deps.commandRegistry.register({ id: HISTORY_TREE_MORE_COMMAND_ID, title: "履歴ツリーの前の手順を表示", category: DOCUMENT_HISTORY_CATEGORY, visibility: "internal" }, () => deps.tree.showMore());
}
