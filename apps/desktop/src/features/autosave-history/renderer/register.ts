/**
 * Renderer side of fine-grained local History (#64 layer 2). Minimal UI by
 * PO decision (2026-12-07): two Command Palette entries and a small list
 * dialog. DOM is built with textContent only.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { AutosaveHistoryPreloadApi } from "../shared/preload-api";
import type { AutosaveListEntry } from "../shared/ipc-contract";

export const AUTOSAVE_COMMAND_IDS = Object.freeze({
  list: "maginalia.history.autosave.list",
  recordNow: "maginalia.history.autosave.recordNow"
} as const);

export const AUTOSAVE_COMMANDS = Object.freeze([
  { id: AUTOSAVE_COMMAND_IDS.list, title: "細かい履歴を見る", description: "数分ごとに自動で残した、このプロジェクトの細かい履歴を一覧で見ます。その時点のファイルを別のフォルダに書き出せます。", keywords: ["history", "autosave", "履歴", "細かい履歴", "差分", "自動保存"] },
  { id: AUTOSAVE_COMMAND_IDS.recordNow, title: "細かい履歴に今すぐ記録", description: "保存済みの内容を、細かい履歴に今すぐ記録します。", keywords: ["history", "autosave", "履歴", "記録"] }
] as const);

export interface RegisterAutosaveHistoryDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: AutosaveHistoryPreloadApi | undefined;
  readonly getProjectId: () => string | null;
  readonly flushAll: () => Promise<unknown>;
  readonly reportStatus: (message: string) => void;
}

export interface AutosaveHistoryRendererRegistration {
  /** Call after Autosave saved a document of the current project. */
  noteSaved(): void;
  dispose(): void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function registerAutosaveHistory(deps: RegisterAutosaveHistoryDeps): AutosaveHistoryRendererRegistration {
  const { document: doc, api } = deps;
  const disposers: Array<() => void> = [];
  const dialog = doc.createElement("dialog");
  dialog.id = "autosave-history-dialog";
  dialog.className = "backup-dialog autosave-history-dialog";
  dialog.setAttribute("aria-labelledby", "autosave-history-title");
  doc.body.append(dialog);
  let busy = false;

  function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className?: string): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function render(entries: readonly AutosaveListEntry[] | null, message: string | null, intervalMinutes = 3): void {
    dialog.replaceChildren();
    const title = text("h2", "細かい履歴");
    title.id = "autosave-history-title";
    dialog.append(title);
    dialog.append(text("p", `保存した内容を、約 ${intervalMinutes} 分ごとにこの端末の中だけに記録しています。バックアップ先には送りません。`, "backup-muted"));
    if (entries === null) dialog.append(text("p", "読み込んでいます…"));
    else if (entries.length === 0) dialog.append(text("p", "まだ記録はありません。保存すると、数分後に記録されます。"));
    else {
      const list = doc.createElement("ul");
      list.className = "backup-list autosave-history-list";
      for (const entry of entries) {
        const item = doc.createElement("li");
        item.append(text("span", entry.autosave ? formatTime(entry.at) : `${formatTime(entry.at)}（記録した履歴）`));
        const button = text("button", "この時点を書き出す");
        button.type = "button";
        button.disabled = busy;
        button.setAttribute("aria-label", `${formatTime(entry.at)} の時点のファイルを、空のフォルダに書き出す`);
        button.addEventListener("click", () => void exportEntry(entry.index));
        item.append(button);
        list.append(item);
      }
      dialog.append(list);
    }
    if (message) {
      const status = text("p", message, "backup-message");
      status.setAttribute("role", "status");
      dialog.append(status);
    }
    const footer = doc.createElement("div");
    footer.className = "backup-footer";
    const close = text("button", "閉じる");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    footer.append(close);
    dialog.append(footer);
  }

  let lastEntries: readonly AutosaveListEntry[] | null = null;
  let lastInterval = 3;

  async function openList(message: string | null = null): Promise<void> {
    if (!api) return;
    lastEntries = null;
    render(null, message);
    if (!dialog.open) dialog.showModal();
    const listed = await api.list(deps.getProjectId());
    if (listed.kind === "listed") {
      lastEntries = listed.entries;
      lastInterval = listed.intervalMinutes;
      render(lastEntries, message, lastInterval);
    } else {
      lastEntries = [];
      render(lastEntries, listed.message, lastInterval);
    }
  }

  async function exportEntry(index: number): Promise<void> {
    if (!api || busy) return;
    busy = true;
    render(lastEntries, "書き出し先の空のフォルダを選んでください…", lastInterval);
    const result = await api.exportCheckpoint(deps.getProjectId(), index);
    busy = false;
    render(lastEntries, result.message, lastInterval);
  }

  async function recordNow(): Promise<void> {
    if (!api || busy) return;
    busy = true;
    await deps.flushAll();
    const result = await api.recordNow(deps.getProjectId());
    busy = false;
    deps.reportStatus(result.message);
    if (dialog.open) await openList(result.message);
  }

  if (api) {
    const handlers: Record<string, () => Promise<void>> = {
      [AUTOSAVE_COMMAND_IDS.list]: () => openList(),
      [AUTOSAVE_COMMAND_IDS.recordNow]: () => recordNow()
    };
    for (const command of AUTOSAVE_COMMANDS) {
      disposers.push(deps.commandRegistry.register({
        id: command.id,
        title: command.title,
        description: command.description,
        category: "履歴",
        keywords: command.keywords
      }, handlers[command.id]));
    }
  }

  return {
    noteSaved() {
      void api?.noteSaved(deps.getProjectId()).catch(() => undefined);
    },
    dispose() {
      for (const dispose of disposers.splice(0)) dispose();
      dialog.remove();
    }
  };
}
