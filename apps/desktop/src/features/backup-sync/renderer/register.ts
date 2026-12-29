/**
 * Renderer composition of backup / Sync (#65 S9: SYNC-11, SYNC-12, SYNC-13, SYNC-18).
 *
 * - Registers the Sync Command IDs; the status button, the dialog buttons and
 *   the Command Palette all dispatch the same IDs.
 * - Shows a footer that is always visible: the cloud button with the open project's
 *   status in words, and the send setting. The wording contains no
 *   developer vocabulary. Only the setup part of the dialog names GitHub.
 * - Builds DOM with textContent only; nothing from the main process is parsed
 *   as HTML.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { SYNC_COMMAND_IDS } from "../../../sync/sync-commands";
import type { BackupPreloadApi } from "../shared/preload-api";
import type { BackupActionResult, BackupStatusView, BackupTarget, BackupWorkdeskProjectsView } from "../shared/ipc-contract";
import type { SyncSendMode } from "../../../sync/sync-remotes-schema";
import "./backup-sync.css";
import { BACKUP_ICONS, type BackupIcon } from "./icons";

export const BACKUP_COMMAND_CATEGORY = "バックアップ";

export const BACKUP_COMMANDS = Object.freeze([
  { id: SYNC_COMMAND_IDS.setup, title: "バックアップ・共有を始める", description: "GitHub のアカウントと接続し、このプロジェクトのバックアップ先を作成します。", keywords: ["backup", "sync", "github", "バックアップ", "共有", "同期"] },
  { id: SYNC_COMMAND_IDS.syncNow, title: "今すぐ同期", description: "保存済みの変更を履歴に記録し、バックアップ先と同期します。", keywords: ["sync", "backup", "同期", "バックアップ"] },
  { id: SYNC_COMMAND_IDS.reconnect, title: "再接続", description: "バックアップ先との接続をやり直します。", keywords: ["reconnect", "再接続", "バックアップ"] },
  { id: SYNC_COMMAND_IDS.disconnect, title: "バックアップの接続を解除", description: "この端末の接続情報を削除します。バックアップ先のデータは削除しません。", keywords: ["disconnect", "接続解除", "バックアップ"] },
  { id: SYNC_COMMAND_IDS.showStatus, title: "同期の状態を見る", description: "バックアップと同期の状態を表示します。", keywords: ["status", "sync", "状態", "同期", "バックアップ"] },
  { id: SYNC_COMMAND_IDS.sendMode, title: "バックアップの送り方を変える", description: "手動で送るか、自動で送る頻度を選びます。", keywords: ["backup", "sync", "バックアップ", "自動", "手動", "頻度"] },
  { id: SYNC_COMMAND_IDS.workdeskAll, title: "プロジェクトをまとめてバックアップ", description: "Workdesk の画面を開きます。中のプロジェクトも Workdesk のバックアップに含めるかを選べます。", keywords: ["backup", "all", "workdesk", "projects", "バックアップ", "まとめて", "すべて", "子プロジェクト"] },
  { id: SYNC_COMMAND_IDS.restore, title: "別の端末・以前のバックアップから復元", description: "バックアップを空のフォルダに復元します。", keywords: ["restore", "復元", "バックアップ"] }
] as const);

export interface RegisterBackupSyncDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  /** `window.maginalia.backup`; undefined with an older preload (the feature stays hidden). */
  readonly api: BackupPreloadApi | undefined;
  readonly getProjectId: () => string | null;
  /** The application's `executeCommand` (context-aware dispatch through the Command Registry). */
  readonly executeCommand: (id: string) => unknown;
  /** The shell element the footer is appended to; each screen layout passes its own. */
  readonly footerHost: HTMLElement | null;
  /** Flush Autosave for every open document; returns true when nothing is left unsaved. */
  readonly flushAll: () => Promise<boolean>;
  readonly reportStatus: (message: string) => void;
  /** Show received text in an open document; false when it has unsaved edits. */
  readonly replaceDocument?: (documentId: string, text: string) => boolean;
  /** True when the document is currently open in the renderer. */
  readonly isDocumentOpen?: (documentId: string) => boolean;
  /** Re-check interval for the status button, ms. */
  readonly refreshMs?: number;
}

export interface BackupSyncRegistration {
  refresh(): Promise<void>;
  /** Call after Autosave saved a document of the current project. */
  noteSaved(chars: number, fileAddedOrRemoved: boolean): void;
  /** Call when the open project changes. */
  projectChanged(): void;
  dispose(): void;
}

type DialogMode = "status" | "setup" | "restore";

/** Fixed wording per folder kind (no developer vocabulary outside setup). */
const TARGET_TEXT: Readonly<Record<BackupTarget, { tab: string; create: string; scope: string; noFolder: string }>> = Object.freeze({
  project: {
    tab: "プロジェクト",
    create: "このプロジェクトのバックアップ先を作成",
    scope: "開いているプロジェクトの原稿・メモを送ります。assets フォルダ（図版など）は送りません。",
    noFolder: "バックアップするプロジェクトを開いてから、もう一度実行してください。"
  },
  workdesk: {
    tab: "Workdesk",
    create: "Workdesk のバックアップ先を作成",
    scope: "Workdesk のメモとプロジェクトの一覧を送ります。中のプロジェクトは、下の設定を選んだときだけ含めます。",
    noFolder: "Workdesk を開いてから、もう一度実行してください。"
  },
  shelf: {
    tab: "書架",
    create: "書架のバックアップ先を作成",
    scope: "書架の記録（本・引用・書架の設定のデータ）だけを送ります。画像・PDF などの原本は送りません。画像は取得元の URL を記録に残し、別の端末ではそこから取り直します。",
    noFolder: "書架を設定してから、もう一度実行してください。"
  }
});
const SEND_CHOICES: ReadonlyArray<{ value: SyncSendMode; text: string }> = Object.freeze([
  { value: "manual", text: "手動（「今すぐ同期」を押したときだけ）" },
  { value: "every-10", text: "自動（10 分ごとと、アプリを閉じるとき）" },
  { value: "every-30", text: "自動（30 分ごとと、アプリを閉じるとき）" },
  { value: "every-60", text: "自動（60 分ごとと、アプリを閉じるとき）" },
  { value: "on-close", text: "自動（アプリを閉じるときだけ）" }
]);
/** Short names for the footer's setting. */
const FOOTER_SEND_CHOICES: ReadonlyArray<{ value: SyncSendMode; text: string }> = Object.freeze([
  { value: "manual", text: "手動同期" },
  { value: "every-10", text: "自動同期（10分）" },
  { value: "every-30", text: "自動同期（30分）" },
  { value: "every-60", text: "自動同期（60分）" },
  { value: "on-close", text: "終了するときに同期" }
]);

/** While the Workdesk holds its Projects, a switch and quitting always send: "manual" and "on-close" mean the same. */
const INCLUDED_MANUAL = { long: "自動（別のプロジェクトを開いたときと、アプリを閉じるとき）", short: "切り替え・終了時に同期" };
function fillSendChoices(doc: Document, select: HTMLSelectElement, choices: typeof SEND_CHOICES, value: SyncSendMode, includedManual: string | null): void {
  select.replaceChildren();
  for (const choice of choices) {
    if (includedManual && choice.value === "on-close") continue;
    const text = includedManual && choice.value === "manual" ? includedManual : choice.text;
    select.append(el(doc, "option", { text, attrs: { value: choice.value } }));
  }
  select.value = includedManual && value === "on-close" ? "manual" : value;
}

/** "HH:MM", with the date in front when it was not today. */
function clockTime(iso: string, now: Date): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const clock = date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return date.toDateString() === now.toDateString() ? clock : `${date.getMonth() + 1}/${date.getDate()} ${clock}`;
}

/** The one sentence the footer shows for the open project. */
export function footerText(status: BackupStatusView | null, now = new Date()): string {
  if (!status || status.state === "NOT_CONFIGURED") return "バックアップは未設定です";
  if (status.state === "SYNCING") return status.send && status.send !== "manual" ? "同期しています（自動同期オン）" : "同期しています";
  if (status.state === "RECONNECT" || status.state === "NEEDS_REVIEW") return status.label;
  if (status.unsent) return "未同期のコンテンツがあります";
  const time = status.lastSyncAt ? clockTime(status.lastSyncAt, now) : null;
  return time ? `${time} 同期しました` : status.label;
}

/** The footer's cloud follows the sentence beside it. */
export function footerIcon(status: BackupStatusView | null): BackupIcon {
  if (!status || status.state === "NOT_CONFIGURED") return "cloud";
  if (status.state === "SYNCING") return "sync";
  if (status.state === "RECONNECT" || status.state === "NEEDS_REVIEW") return "alert";
  if (status.unsent) return "upload";
  return status.lastSyncAt ? "done" : "cloud";
}

function svgIcon(doc: Document): { svg: Element; path: Element } {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "backup-cloud");
  svg.setAttribute("viewBox", "0 -960 960 960");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.append(path);
  return { svg, path };
}

const TARGET_ORDER: readonly BackupTarget[] = ["project", "workdesk", "shelf"];

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, options: { className?: string; text?: string; attrs?: Record<string, string> } = {}): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [key, value] of Object.entries(options.attrs ?? {})) node.setAttribute(key, value);
  return node;
}

function formatTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function registerBackupSync(deps: RegisterBackupSyncDeps): BackupSyncRegistration {
  const { document: doc, api } = deps;
  const disposers: Array<() => void> = [];
  let status: BackupStatusView | null = null;
  /** Folder the dialog is about; the toolbar button always shows the project. */
  let target: BackupTarget = "project";
  let busy = false;
  let message: string | null = null;
  let signInCode: string | null = null;
  let restoreCandidates: ReadonlyArray<{ index: number; label: string }> | null = null;
  let mode: DialogMode = "status";
  let lastProjectId: string | null = null;
  let confirmingDisconnect = false;
  /** Choice on the creation screen; every new destination starts as manual. */
  let newSend: SyncSendMode = "manual";
  /** The same for "hold the child Projects too"; off unless chosen. */
  let newInclude = false;

  // Footer: ☁ button with the status in words, the send setting, and a small panel.
  // Not a <footer>: an exo may stand it inside its own status line (natural).
  const footer = el(doc, "div", { className: "backup-bar", attrs: { role: "group", "aria-label": "バックアップ" } });
  footer.hidden = api === undefined;
  const panel = el(doc, "div", { className: "backup-panel", attrs: { id: "backup-panel", role: "group", "aria-label": "バックアップ" } });
  panel.hidden = true;
  const button = el(doc, "button", {
    className: "backup-status",
    attrs: { type: "button", id: "backup-status", "aria-expanded": "false", "aria-controls": "backup-panel", "data-state": "NOT_CONFIGURED" }
  });
  const cloud = svgIcon(doc);
  const statusText = el(doc, "span", { attrs: { role: "status" } });
  button.append(cloud.svg, statusText);
  const footerSend = el(doc, "select", { className: "backup-bar-send", attrs: { "aria-label": "自動同期の設定" } });
  footerSend.hidden = true;
  footerSend.addEventListener("change", () => void setFooterSend(footerSend.value as SyncSendMode));
  footer.append(button, footerSend, panel);
  deps.footerHost?.append(footer);
  let projectStatus: BackupStatusView | null = null;

  function renderPanel(): void {
    if (panel.hidden) return;
    const time = projectStatus?.lastSyncAt ? formatTime(projectStatus.lastSyncAt) : null;
    panel.replaceChildren(
      el(doc, "p", { text: `最後に同期した時刻：${time ?? "まだありません"}` }),
      el(doc, "p", { text: footerText(projectStatus) })
    );
    if (projectStatus?.heldByWorkdesk) panel.append(el(doc, "p", { text: "Workdesk のバックアップに含まれています。" }));
    if (projectStatus?.send) panel.append(actionButton("今すぐ同期", SYNC_COMMAND_IDS.syncNow, undefined, true));
    panel.append(actionButton(projectStatus?.send ? "くわしく見る" : "バックアップを設定", SYNC_COMMAND_IDS.showStatus, undefined));
  }

  function showPanel(open: boolean): void {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    renderPanel();
  }

  const closePanelOutside = (event: Event): void => {
    if (!panel.hidden && !footer.contains(event.target as Node)) showPanel(false);
  };
  const closePanelOnEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !panel.hidden) {
      showPanel(false);
      button.focus();
    }
  };
  doc.addEventListener("pointerdown", closePanelOutside);
  footer.addEventListener("keydown", closePanelOnEscape);
  disposers.push(() => doc.removeEventListener("pointerdown", closePanelOutside));
  // Before the button's own handler, so that a dialog it opens returns focus to ☁.
  panel.addEventListener("click", (event) => {
    if (!(event.target as HTMLElement).closest("button")) return;
    button.focus();
    showPanel(false);
  }, true);

  async function setFooterSend(next: SyncSendMode): Promise<void> {
    if (!api || busy) {
      footerSend.value = projectStatus?.send ?? "manual";
      return;
    }
    const result = await api.setSend(deps.getProjectId(), next, "project");
    deps.reportStatus(result.message);
    if (result.status) setStatus(result.status, "project");
    else await refresh();
  }

  // Dialog.
  const dialog = el(doc, "dialog", { className: "backup-dialog", attrs: { id: "backup-dialog", "aria-labelledby": "backup-dialog-title" } });
  dialog.addEventListener("close", () => { confirmingDisconnect = false; });
  doc.body.append(dialog);

  function setButton(next: BackupStatusView | null): void {
    projectStatus = next;
    const text = footerText(next);
    statusText.textContent = text;
    cloud.path.setAttribute("d", BACKUP_ICONS[footerIcon(next)]);
    button.dataset.state = next?.state ?? "NOT_CONFIGURED";
    button.dataset.unsent = String(next?.unsent ?? false);
    button.title = next?.note ?? text;
    footerSend.hidden = !next?.send;
    fillSendChoices(doc, footerSend, FOOTER_SEND_CHOICES, next?.send ?? "manual", next?.heldByWorkdesk || next?.projects?.include ? INCLUDED_MANUAL.short : null);
    renderPanel();
  }

  /** Status of the dialog's folder; the button follows only when it is the project. */
  function setStatus(next: BackupStatusView | null, about: BackupTarget = target): void {
    if (about === "project") setButton(next);
    if (about !== target) return;
    status = next;
    if (dialog.open) render();
  }

  async function refresh(): Promise<void> {
    if (!api) return;
    try {
      const projectStatus = await api.status(deps.getProjectId());
      setStatus(projectStatus, "project");
      if (target !== "project" && dialog.open) setStatus(await api.status(deps.getProjectId(), target), target);
    } catch {
      // Status is informational; never interrupt writing.
    }
  }

  function selectTarget(next: BackupTarget): void {
    if (busy || next === target) return;
    target = next;
    newSend = "manual";
    newInclude = false;
    status = null;
    message = null;
    confirmingDisconnect = false;
    render();
    void refresh();
  }

  function actionButton(text: string, commandId: string | null, onClick?: () => void, primary = false): HTMLButtonElement {
    const node = el(doc, "button", { text, attrs: { type: "button" } });
    if (primary) node.className = "backup-primary";
    if (commandId) node.dataset.commandId = commandId;
    node.disabled = busy;
    node.addEventListener("click", () => {
      if (commandId) void deps.executeCommand(commandId);
      else onClick?.();
    });
    return node;
  }

  function sendPicker(value: SyncSendMode, included: boolean, onChange: (next: SyncSendMode) => void): HTMLElement {
    const label = el(doc, "label", { className: "backup-send", text: "バックアップの送り方：" });
    const select = el(doc, "select", { attrs: { "data-backup-send": "" } });
    fillSendChoices(doc, select, SEND_CHOICES, value, included ? INCLUDED_MANUAL.long : null);
    select.disabled = busy;
    select.addEventListener("change", () => onChange(select.value as SyncSendMode));
    label.append(select);
    return label;
  }

  function includePicker(projects: BackupWorkdeskProjectsView, value: boolean, onChange: (next: boolean) => void): HTMLElement {
    const box = el(doc, "div", { className: "backup-include" });
    const label = el(doc, "label");
    const input = el(doc, "input", { attrs: { type: "checkbox", "data-backup-include": "", "aria-describedby": "backup-include-note" } });
    input.checked = value;
    input.disabled = busy;
    input.addEventListener("change", () => onChange(input.checked));
    label.append(input, `中のプロジェクトも含める（${projects.included} 件）`);
    const notes = ["Workdesk とプロジェクトをまとめて、1 つの保存先に送ります。別のプロジェクトを開いたときと、アプリを閉じるときに自動で送ります。新しいプロジェクトも自動で入ります。あとからプロジェクトだけの保存先を作ると、そのプロジェクトは自動で外れます。"];
    if (projects.independent > 0) notes.push(`${projects.independent} 件は自分の保存先があるため、含めません。`);
    if (projects.outside > 0) notes.push(`${projects.outside} 件は Workdesk のフォルダの中に見つからないため、含められません。`);
    box.append(label, el(doc, "p", { className: "backup-muted", text: notes.join(""), attrs: { id: "backup-include-note" } }));
    return box;
  }

  /** A Project its Workdesk already backs up can still be given a destination of its own. */
  function heldControls(into: HTMLElement): void {
    into.append(el(doc, "p", { text: "このプロジェクトは Workdesk のバックアップに含まれています。" }));
    const own = el(doc, "details", { className: "backup-own" });
    own.append(
      el(doc, "summary", { text: "このプロジェクトだけの保存先を作る" }),
      el(doc, "p", { className: "backup-muted", text: "独立した保存先を作ると、Workdesk のバックアップからは自動で外れます。" })
    );
    createControls(own, TARGET_TEXT.project.create);
    into.append(own);
  }

  function createControls(into: HTMLElement, createText: string): void {
    into.append(sendPicker(newSend, target === "workdesk" && newInclude, (next) => { newSend = next; }));
    if (target === "workdesk" && status?.projects) into.append(includePicker(status.projects, newInclude, (next) => {
      newInclude = next;
      render();
      dialog.querySelector<HTMLElement>("[data-backup-include]")?.focus();
    }));
    into.append(actionButton(createText, null, () => void createDestination(), true));
  }

  function render(): void {
    dialog.replaceChildren();
    const title = el(doc, "h2", { text: mode === "restore" ? "バックアップから復元" : "バックアップと同期", attrs: { id: "backup-dialog-title" } });
    dialog.append(title);
    if (mode !== "restore") {
      const tabs = el(doc, "div", { className: "backup-targets", attrs: { role: "group", "aria-label": "バックアップする場所" } });
      for (const option of TARGET_ORDER) {
        const tab = el(doc, "button", { text: TARGET_TEXT[option].tab, attrs: { type: "button", "aria-pressed": String(option === target), "data-target": option } });
        tab.disabled = busy;
        tab.addEventListener("click", () => selectTarget(option));
        tabs.append(tab);
      }
      dialog.append(tabs);
    }
    const body = el(doc, "div", { className: "backup-body" });
    dialog.append(body);
    const s = status;
    const words = TARGET_TEXT[target];

    if (!s || !s.available) {
      body.append(el(doc, "p", {
        text: s?.unavailableReason === "encryption-unavailable"
          ? "この環境では接続情報を安全に保存できないため、バックアップを始められません。"
          : "このビルドではバックアップを利用できません。"
      }));
    } else if (mode === "restore") {
      body.append(el(doc, "p", { text: "復元するバックアップを選び、次に復元先の空のフォルダを選んでください。" }));
      if (!s.connected) body.append(el(doc, "p", { text: "先に「バックアップ・共有を始める」から接続してください。" }));
      else if (restoreCandidates === null) body.append(el(doc, "p", { text: "一覧を読み込んでいます…" }));
      else if (restoreCandidates.length === 0) body.append(el(doc, "p", { text: "復元できるバックアップはありません。" }));
      else {
        const list = el(doc, "ul", { className: "backup-list" });
        for (const candidate of restoreCandidates) {
          const item = el(doc, "li");
          item.append(actionButton(candidate.label, null, () => void restore(candidate.index)));
          list.append(item);
        }
        body.append(list);
      }
    } else if (!s.connected || mode === "setup") {
      body.append(el(doc, "p", { text: "研究のフォルダを、あなたの GitHub アカウントの非公開の保存先にバックアップします。GitHub のアカウントが必要です（無料で作成できます）。" }));
      body.append(el(doc, "p", { className: "backup-muted", text: "接続すると、MAGINALIA はあなたのアカウントの非公開リポジトリを作成・更新できるようになります（GitHub の「repo」権限）。この権限は広めのため、接続中のアカウント名をここに表示し、いつでも接続を解除できます。" }));
      if (signInCode) {
        body.append(el(doc, "p", { text: "ブラウザで GitHub の確認ページを開きました。次のコードを入力して承認してください。" }));
        body.append(el(doc, "p", { className: "backup-code", text: signInCode, attrs: { "aria-label": `確認コード ${signInCode.split("").join(" ")}` } }));
        body.append(actionButton("コードをコピー", null, () => void navigator.clipboard?.writeText(signInCode ?? "").catch(() => undefined)));
        body.append(actionButton("中止", null, () => void cancelSignIn()));
      } else if (!s.connected) {
        body.append(actionButton("GitHub と接続する", null, () => void startSignIn(), true));
      } else {
        body.append(el(doc, "p", { text: `接続中のアカウント：${s.accountLogin ?? ""}` }));
      }
      if (s.connected) body.append(el(doc, "p", { className: "backup-muted", text: words.scope }));
      if (s.connected && s.hasFolder && s.state === "NOT_CONFIGURED") {
        createControls(body, words.create);
      } else if (s.connected && s.heldByWorkdesk) {
        heldControls(body);
      } else if (s.connected && !s.hasFolder) {
        body.append(el(doc, "p", { text: words.noFolder }));
      }
    } else {
      const stateLine = el(doc, "p", { className: "backup-state", text: s.label });
      stateLine.dataset.state = s.state;
      body.append(stateLine);
      if (s.note) body.append(el(doc, "p", { text: s.note }));
      const time = formatTime(s.lastSyncAt);
      if (time && s.state === "SYNCED") body.append(el(doc, "p", { className: "backup-muted", text: `最終同期：${time}` }));
      if (s.detail) body.append(el(doc, "p", { text: s.detail }));
      if (s.findings.length > 0) {
        body.append(el(doc, "p", { text: "次のファイルが原因です（バックアップには送っていません）：" }));
        const list = el(doc, "ul", { className: "backup-findings" });
        for (const path of s.findings) list.append(el(doc, "li", { text: path }));
        body.append(list);
      }
      if (!s.hasFolder) body.append(el(doc, "p", { text: words.noFolder }));
      else if (s.state === "NOT_CONFIGURED") body.append(el(doc, "p", { className: "backup-muted", text: words.scope }));
      if (s.heldByWorkdesk) heldControls(body);
      else if (s.send) body.append(sendPicker(s.send, s.projects?.include === true, (next) => void setSend(next)));
      if (s.send && target === "workdesk" && s.projects) body.append(includePicker(s.projects, s.projects.include, (next) => void setInclude(next)));
      const actions = el(doc, "div", { className: "backup-actions" });
      if (s.hasFolder && s.state === "NOT_CONFIGURED") createControls(actions, words.create);
      if (s.state === "RECONNECT") actions.append(actionButton("再接続", SYNC_COMMAND_IDS.reconnect, undefined, true));
      if (s.hasFolder && s.state !== "NOT_CONFIGURED" && s.state !== "RECONNECT") actions.append(actionButton("今すぐ同期", SYNC_COMMAND_IDS.syncNow, undefined, true));
      if (!confirmingDisconnect) actions.append(actionButton("接続を解除", SYNC_COMMAND_IDS.disconnect));
      body.append(actions);
      if (confirmingDisconnect) {
        const confirmBox = el(doc, "div", { className: "backup-confirm", attrs: { role: "group", "aria-label": "接続解除の確認" } });
        confirmBox.append(el(doc, "p", { text: "この端末のバックアップの接続を解除しますか？ バックアップ先のデータは削除されません。" }));
        const confirmActions = el(doc, "div", { className: "backup-actions" });
        confirmActions.append(actionButton("解除する", null, () => void performDisconnect(), true));
        confirmActions.append(actionButton("キャンセル", null, () => { confirmingDisconnect = false; render(); }));
        confirmBox.append(confirmActions);
        body.append(confirmBox);
      }
    }
    if (message) body.append(el(doc, "p", { className: "backup-message", text: message, attrs: { role: "status" } }));
    const footer = el(doc, "div", { className: "backup-footer" });
    footer.append(actionButton("閉じる", null, () => dialog.close()));
    dialog.append(footer);
  }

  function open(nextMode: DialogMode): void {
    mode = nextMode;
    message = null;
    confirmingDisconnect = false;
    render();
    if (!dialog.open) dialog.showModal();
    void refresh();
  }

  async function startSignIn(): Promise<void> {
    if (!api || busy) return;
    busy = true;
    message = null;
    mode = "setup";
    render();
    const begun = await api.beginSignIn();
    busy = false;
    if (begun.kind === "error") {
      message = begun.message;
      render();
      return;
    }
    signInCode = begun.userCode;
    render();
    const done = await api.waitForSignIn();
    signInCode = null;
    message = done.kind === "connected"
      ? (done.accountChanged ? `別のアカウント（${done.accountLogin}）で接続しました。以前の保存先には送りません。` : `${done.accountLogin} として接続しました。`)
      : done.message;
    await refresh();
    render();
  }

  async function cancelSignIn(): Promise<void> {
    signInCode = null;
    await api?.cancelSignIn();
    render();
  }

  async function createDestination(): Promise<void> {
    if (!api || busy) return;
    busy = true;
    message = "バックアップ先を作成しています…";
    render();
    await deps.flushAll();
    const about = target;
    const result = await api.createDestination(deps.getProjectId(), newSend, about, about === "workdesk" && newInclude);
    busy = false;
    message = result.message;
    if (result.status) setStatus(result.status, about);
    mode = "status";
    render();
  }

  async function setInclude(next: boolean): Promise<void> {
    if (!api || busy) return;
    const result = await api.setIncludeProjects(next);
    message = result.message;
    if (result.status) setStatus(result.status, "workdesk");
    render();
    dialog.querySelector<HTMLElement>("[data-backup-include]")?.focus();
  }

  async function setSend(next: SyncSendMode): Promise<void> {
    if (!api || busy) return;
    const about = target;
    const result = await api.setSend(deps.getProjectId(), next, about);
    message = result.message;
    if (result.status) setStatus(result.status, about);
    render();
  }

  async function showReceived(ids: readonly string[]): Promise<void> {
    if (!api) return;
    let keptUnsaved = false;
    let missing = false;
    for (const id of ids) {
      const text = await api.peekDocument(id);
      if (text === null) {
        if (deps.isDocumentOpen?.(id)) missing = true;
        continue;
      }
      // The editor changes first: until the baseline moves, a save is refused
      // rather than overwriting what was received.
      if (deps.replaceDocument?.(id, text)) await api.acceptDocument(id, text);
      else if (deps.replaceDocument) keptUnsaved = true;
    }
    if (keptUnsaved) deps.reportStatus("別の端末の変更を受け取りましたが、編集中の文書は上書きせず残しました。");
    else if (missing) deps.reportStatus("別の端末で削除された文書が開いたままになっています。");
  }

  async function syncNow(): Promise<void> {
    if (!api || busy) return;
    busy = true;
    // From the palette (dialog closed) "今すぐ同期" means the open project.
    const about: BackupTarget = dialog.open ? target : "project";
    if (about === target) setStatus(status ? { ...status, state: "SYNCING", label: "同期中", note: null } : status, about);
    const allSaved = await deps.flushAll();
    const result = await api.syncNow(deps.getProjectId(), about !== "shelf" && !allSaved, about);
    busy = false;
    if (result.status) setStatus(result.status, about);
    deps.reportStatus(result.message);
    message = result.message;
    if (dialog.open) render();
  }

  function disconnect(): void {
    if (!api || busy) return;
    if (!dialog.open) open("status");
    confirmingDisconnect = true;
    message = null;
    render();
  }

  async function performDisconnect(): Promise<void> {
    if (!api || busy) return;
    busy = true;
    confirmingDisconnect = false;
    render();
    try {
      const result = await api.disconnect();
      message = result.message;
    } finally {
      busy = false;
    }
    render();
    await refresh();
  }

  async function loadRestore(): Promise<void> {
    if (!api) return;
    restoreCandidates = null;
    open("restore");
    const listed = await api.listRestoreCandidates();
    restoreCandidates = listed.kind === "listed" ? listed.candidates : [];
    if (listed.kind === "error") message = listed.message;
    render();
  }

  async function restore(index: number): Promise<void> {
    if (!api || busy) return;
    busy = true;
    message = "復元しています…";
    render();
    const result = await api.restore(index);
    busy = false;
    message = result.message;
    render();
  }

  // Commands: every surface dispatches these IDs.
  const handlers: Record<string, () => void | Promise<void>> = {
    [SYNC_COMMAND_IDS.setup]: () => open("setup"),
    [SYNC_COMMAND_IDS.syncNow]: () => syncNow(),
    [SYNC_COMMAND_IDS.reconnect]: () => { open("setup"); return startSignIn(); },
    [SYNC_COMMAND_IDS.disconnect]: () => disconnect(),
    [SYNC_COMMAND_IDS.showStatus]: () => open("status"),
    [SYNC_COMMAND_IDS.sendMode]: () => open("status"),
    [SYNC_COMMAND_IDS.workdeskAll]: () => { selectTarget("workdesk"); open("status"); },
    [SYNC_COMMAND_IDS.restore]: () => loadRestore()
  };
  if (api) {
    disposers.push(api.onReceived((ids) => void showReceived(ids)));
    disposers.push(api.onChanged(() => void refresh()));
    for (const command of BACKUP_COMMANDS) {
      disposers.push(deps.commandRegistry.register({
        id: command.id,
        title: command.title,
        description: command.description,
        category: BACKUP_COMMAND_CATEGORY,
        keywords: command.keywords
      }, handlers[command.id]));
    }
  }
  button.addEventListener("click", () => showPanel(Boolean(panel.hidden)));

  const timer = api ? setInterval(() => void refresh(), deps.refreshMs ?? 60_000) : null;
  void refresh();

  return {
    refresh,
    noteSaved(chars, fileAddedOrRemoved) {
      void api?.noteSaved(deps.getProjectId(), chars, fileAddedOrRemoved).catch(() => undefined);
      // Say so at once; the next status read confirms it from the files.
      if (projectStatus?.send) setButton({ ...projectStatus, unsent: true });
    },
    projectChanged() {
      const current = deps.getProjectId();
      if (current === lastProjectId) return;
      lastProjectId = current;
      // What was written in the Project left behind is on disk before it is sent.
      if (current !== null) void deps.flushAll().catch(() => false).then(() => api?.folderOpened(current)).catch(() => undefined);
      void refresh();
    },
    dispose() {
      if (timer) clearInterval(timer);
      for (const dispose of disposers.splice(0)) dispose();
      footer.remove();
      dialog.remove();
    }
  };
}
