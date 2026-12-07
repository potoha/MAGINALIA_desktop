/**
 * Actions and notices area of the settings panel (U9, SET-05, SET-06, SET-07).
 *
 * - Three buttons: reset all user settings, reset all project settings, create the project settings
 *   template. Each only dispatches its command (`maginalia.settings.resetUser` ...) through the injected
 *   `executeCommand`; the confirmation dialog lives in the command, so no button can skip it.
 * - The two project buttons are `aria-disabled` (still focusable, so the reason can be read) while the
 *   command is unavailable, and the reason is shown as text: 「プロジェクトが開かれていません」 /
 *   「プロジェクト範囲の設定はまだ登録されていません」 (SET-06).
 * - A notice list shows the persistent sync notices and the recent command notices (settings-notices.ts);
 *   「通知を消す」 clears the command notices only.
 *
 * It owns no state beyond what it was given: `refresh()` re-reads availability and notices.
 * Real rendering is NOT VERIFIED (fake DOM tests only).
 */
import type { PanelNotice } from "../settings-notices";

export const ACTIONS_BAR_COMMAND_IDS = Object.freeze({
  resetUser: "maginalia.settings.resetUser",
  resetProject: "maginalia.settings.resetProject",
  createProjectTemplate: "maginalia.settings.createProjectTemplate"
} as const);

export interface ActionAvailability {
  readonly enabled: boolean;
  /** Japanese reason shown while disabled; null when enabled. */
  readonly reason: string | null;
}

export interface ActionsBarDeps {
  readonly document: Document;
  readonly executeCommand: (commandId: string) => unknown;
  readonly getAvailability: () => { readonly resetProject: ActionAvailability; readonly createProjectTemplate: ActionAvailability };
  readonly getNotices: () => readonly PanelNotice[];
  readonly clearNotices: () => void;
}

export interface ActionsBar {
  readonly element: HTMLElement;
  /** Re-reads availability and notices. Safe to call at any time (also after dispose: no-op). */
  refresh(): void;
  dispose(): void;
}

/** Command notices (settings-notices.ts `createNoticeLog`) can be dismissed; state-derived ones cannot. */
export function isDismissibleNotice(notice: PanelNotice): boolean {
  return notice.id.startsWith("notice:");
}

let sequence = 0;

export function createActionsBar(deps: ActionsBarDeps): ActionsBar {
  const doc = deps.document;
  sequence += 1;
  const idBase = `settings-panel-actions-${sequence}`;
  let disposed = false;

  function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  const root = make("div", "settings-panel-tools");
  const group = make("div", "settings-panel-actions");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "設定の初期化とテンプレート");
  const reason = make("p", "settings-panel-actions-reason");
  reason.id = `${idBase}-reason`;
  reason.hidden = true;

  function makeAction(action: string, label: string, commandId: string, options: { destructive: boolean; describedByReason: boolean }): HTMLButtonElement {
    const button = make("button", "settings-panel-action", label);
    button.type = "button";
    button.dataset.action = action;
    button.dataset.commandId = commandId;
    if (options.destructive) button.dataset.destructive = "true";
    if (options.describedByReason) button.setAttribute("aria-describedby", reason.id);
    let running = false;
    button.addEventListener("click", () => {
      if (disposed || running || button.getAttribute("aria-disabled") === "true") return;
      // Not `disabled`: a focused button that becomes disabled drops focus to the body.
      running = true;
      button.setAttribute("aria-busy", "true");
      const release = (): void => {
        running = false;
        button.removeAttribute("aria-busy");
      };
      try {
        Promise.resolve(deps.executeCommand(commandId)).then(release, release);
      } catch {
        release();
      }
    });
    return button;
  }

  const resetUser = makeAction("reset-user", "ユーザー設定をすべてリセット", ACTIONS_BAR_COMMAND_IDS.resetUser, { destructive: true, describedByReason: false });
  const resetProject = makeAction("reset-project", "プロジェクト設定をすべてリセット", ACTIONS_BAR_COMMAND_IDS.resetProject, { destructive: true, describedByReason: true });
  const createTemplate = makeAction("create-project-template", "プロジェクト設定テンプレートを作成", ACTIONS_BAR_COMMAND_IDS.createProjectTemplate, { destructive: false, describedByReason: true });
  group.append(resetUser, resetProject, createTemplate);

  const noticeArea = make("section", "settings-panel-notices");
  noticeArea.setAttribute("aria-label", "設定の通知");
  noticeArea.hidden = true;
  const noticeList = make("ul", "settings-panel-notices-list");
  noticeList.setAttribute("role", "status");
  noticeList.setAttribute("aria-live", "polite");
  const clear = make("button", "settings-panel-notices-clear", "通知を消す");
  clear.type = "button";
  clear.dataset.action = "clear-notices";
  clear.addEventListener("click", () => {
    if (!disposed) deps.clearNotices();
  });
  noticeArea.append(noticeList, clear);
  root.append(group, reason, noticeArea);

  function applyAvailability(button: HTMLButtonElement, availability: ActionAvailability): void {
    if (availability.enabled) button.removeAttribute("aria-disabled");
    else button.setAttribute("aria-disabled", "true");
  }

  function refresh(): void {
    if (disposed) return;
    const availability = deps.getAvailability();
    applyAvailability(resetProject, availability.resetProject);
    applyAvailability(createTemplate, availability.createProjectTemplate);
    const reasons = [...new Set([availability.resetProject.reason, availability.createProjectTemplate.reason]
      .filter((text): text is string => text !== null))];
    reason.textContent = reasons.join(" / ");
    reason.hidden = reasons.length === 0;

    const notices = deps.getNotices();
    noticeList.replaceChildren();
    for (const notice of notices) {
      const item = make("li", "settings-panel-notice", notice.message);
      item.dataset.level = notice.level;
      item.dataset.noticeId = notice.id;
      noticeList.append(item);
    }
    noticeArea.hidden = notices.length === 0;
    // Persistent notices follow the live state and cannot be dismissed; only command notices can.
    clear.hidden = !notices.some((notice) => isDismissibleNotice(notice));
  }

  refresh();
  return {
    element: root,
    refresh,
    dispose(): void {
      disposed = true;
    }
  };
}
