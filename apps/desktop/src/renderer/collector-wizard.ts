/**
 * Collector wizard: controller and DOM panel (Collector shrink K2 / C5).
 *
 * The controller owns the state and talks to the main process (`runCollectorLink`,
 * `configureCollectorSaveDestination`); the panel renders a `WizardView` into one modal `<dialog>`
 * (the native modal dialog keeps keyboard focus inside it). Escape closes. Every action is a real
 * `<button>` with a text label; the heading takes focus on each step change; results go to
 * `role="status"` / `role="alert"` regions that exist from the start.
 */
import type { CollectorLinkRequest, CollectorLinkResponse } from "../collector-link-ipc";
import type { CollectorSaveDestinationIpcResult } from "../collector-save-destination-ipc";
import {
  connectionResult,
  initialWizardState,
  saveDestinationMessage,
  wizardView,
  type WizardAction,
  type WizardButton,
  type WizardState,
  type WizardStep,
  type WizardView,
} from "./collector-wizard-steps";

export interface CollectorWizardDeps {
  readonly runCollectorLink: (request: CollectorLinkRequest) => Promise<CollectorLinkResponse>;
  readonly configureCollectorSaveDestination: () => Promise<CollectorSaveDestinationIpcResult>;
  readonly now?: () => number;
}

export interface WizardPanel {
  render(view: WizardView, focusHeading: boolean): void;
  dispose(): void;
}

export type WizardPanelFactory = (onAction: (button: WizardButton) => void, onClose: () => void) => WizardPanel;

export interface CollectorWizardController {
  dispatch(button: WizardButton): Promise<void>;
  close(): void;
  state(): WizardState;
}

let openController: CollectorWizardController | null = null;

const FOLDER_PROBLEM = "フォルダーを扱えませんでした。もう一度お試しください。";

export function createCollectorWizardController(deps: CollectorWizardDeps, createPanel: WizardPanelFactory): CollectorWizardController {
  const now = deps.now ?? (() => Date.now());
  let state = initialWizardState();
  let closed = false;
  const panel = createPanel((button) => { void controller.dispatch(button); }, () => controller.close());

  const update = (next: Partial<WizardState>, focusHeading = false): void => {
    if (closed) return;
    state = { ...state, ...next };
    panel.render(wizardView(state), focusHeading);
  };

  const refreshStatus = async (): Promise<boolean> => {
    try {
      const response = await deps.runCollectorLink({ intent: "status" });
      if (response.kind !== "status") return false;
      update({ status: response.status, statusFailed: false });
      return true;
    } catch {
      return false;
    }
  };

  const runBusy = async (work: () => Promise<Partial<WizardState>>): Promise<void> => {
    if (state.busy) return;
    update({ busy: true, message: null, problem: null });
    let result: Partial<WizardState>;
    try {
      result = await work();
    } catch {
      result = { problem: "操作を実行できませんでした。もう一度お試しください。" };
    }
    update({ ...result, busy: false });
  };

  const controller: CollectorWizardController = {
    state: () => state,
    close: () => {
      if (closed) return;
      closed = true;
      panel.dispose();
      if (openController === controller) openController = null;
    },
    dispatch: async (button: WizardButton) => {
      if (closed) return;
      const action: WizardAction = button.action;
      switch (action) {
        case "close":
          controller.close();
          return;
        case "retry-status":
          await runBusy(async () => {
            if (!await refreshStatus()) return { statusFailed: true, problem: "状態を確認できませんでした。もう一度お試しください。" };
            return { statusFailed: false };
          });
          return;
        case "back":
        case "next": {
          if (state.busy) return;
          const step = Math.min(3, Math.max(1, state.step + (action === "next" ? 1 : -1))) as WizardStep;
          update({ step, message: null, problem: null, connection: null }, true);
          return;
        }
        case "choose-browser":
          if (button.browser !== undefined) update({ browser: button.browser, message: null, problem: null });
          return;
        case "configure-destination":
          await runBusy(async () => saveDestinationMessage(await deps.configureCollectorSaveDestination()));
          return;
        case "open-extensions":
          await runBusy(async () => {
            const response = await deps.runCollectorLink({ intent: "openBrowserExtensions", browser: state.browser });
            if (response.kind === "browser-extensions" && response.result === "opened") return { message: "ブラウザーで拡張機能の画面を開きました。" };
            if (response.kind === "browser-extensions" && response.result === "browser-not-found") return { problem: "このブラウザーが見つかりませんでした。別のブラウザーを選ぶか、アドレス欄に入力してください。" };
            return { problem: "拡張機能の画面を開けませんでした。ブラウザーのアドレス欄に入力してください。" };
          });
          return;
        case "copy-folder":
        case "reveal-folder":
        case "reveal-legacy":
          await runBusy(async () => {
            const intent = action === "copy-folder" ? "copyExtensionPath" : action === "reveal-folder" ? "revealExtensionFolder" : "revealLegacyFolder";
            const response = await deps.runCollectorLink({ intent });
            if (response.kind !== "folder" || response.result !== "done") return { problem: FOLDER_PROBLEM };
            return { message: action === "copy-folder" ? "フォルダーの場所をコピーしました。" : "フォルダーを開きました。" };
          });
          return;
        case "check-connection":
          await runBusy(async () => {
            if (!await refreshStatus() || state.status === null) return { problem: "状態を確かめられませんでした。もう一度お試しください。" };
            return { connection: connectionResult(state.status, now()) };
          });
          return;
      }
    },
  };

  panel.render(wizardView(state), true);
  void refreshStatus().then((ok) => {
    if (!ok && state.status === null) {
      update({ statusFailed: true, problem: "状態を確認できませんでした。もう一度お試しください。" });
    }
  });
  return controller;
}

/** Opens the wizard, or brings the open one back (one at a time). */
export function openCollectorWizard(deps: CollectorWizardDeps, createPanel: WizardPanelFactory = (onAction, onClose) => createDomWizardPanel(document, onAction, onClose)): CollectorWizardController {
  if (openController !== null) return openController;
  openController = createCollectorWizardController(deps, createPanel);
  return openController;
}

// ----- DOM -------------------------------------------------------------------------------------

export function createDomWizardPanel(doc: Document, onAction: (button: WizardButton) => void, onClose: () => void): WizardPanel {
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const dialog = doc.createElement("dialog");
  dialog.id = "collector-wizard";
  dialog.className = "collector-wizard";
  dialog.setAttribute("aria-labelledby", "collector-wizard-title");
  const shell = doc.createElement("div");
  shell.className = "collector-wizard-shell";
  const progress = doc.createElement("p");
  progress.className = "collector-wizard-progress";
  const heading = doc.createElement("h2");
  heading.id = "collector-wizard-title";
  heading.className = "collector-wizard-title";
  heading.tabIndex = -1;
  const body = doc.createElement("div");
  body.className = "collector-wizard-body";
  const statusRegion = doc.createElement("div");
  statusRegion.className = "collector-wizard-live collector-wizard-live-status";
  statusRegion.setAttribute("role", "status");
  statusRegion.setAttribute("aria-live", "polite");
  const alertRegion = doc.createElement("div");
  alertRegion.className = "collector-wizard-live collector-wizard-live-alert";
  alertRegion.setAttribute("role", "alert");
  const actions = doc.createElement("div");
  actions.className = "collector-wizard-actions";
  shell.append(progress, heading, body, statusRegion, alertRegion, actions);
  dialog.append(shell);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    onClose();
  });
  doc.body.append(dialog);
  dialog.showModal();

  const makeButton = (button: WizardButton): HTMLButtonElement => {
    const element = doc.createElement("button");
    element.type = "button";
    element.className = button.primary === true ? "collector-wizard-button collector-wizard-button-primary" : "collector-wizard-button";
    element.textContent = button.label;
    element.disabled = button.disabled === true;
    if (button.pressed !== undefined) element.setAttribute("aria-pressed", button.pressed ? "true" : "false");
    element.addEventListener("click", () => onAction(button));
    return element;
  };

  let lastStatus = "";
  let lastAlert = "";
  return {
    render(view, focusHeading) {
      const focusedLabel = doc.activeElement instanceof HTMLButtonElement && dialog.contains(doc.activeElement) ? doc.activeElement.textContent : null;
      progress.textContent = view.progress ?? "";
      progress.hidden = view.progress === null;
      heading.textContent = view.title;
      const blocks: HTMLElement[] = [];
      let statusText = "";
      let alertText = "";
      for (const block of view.blocks) {
        if (block.kind === "paragraph") {
          const paragraph = doc.createElement("p");
          paragraph.textContent = block.text;
          if (block.tone === "muted") paragraph.className = "collector-wizard-text-muted";
          if (block.tone === "warning") paragraph.className = "collector-wizard-callout";
          blocks.push(paragraph);
        } else if (block.kind === "steps") {
          const list = doc.createElement("ol");
          for (const item of block.items) {
            const entry = doc.createElement("li");
            entry.textContent = item;
            list.append(entry);
          }
          blocks.push(list);
        } else {
          const group = doc.createElement("div");
          group.className = "collector-wizard-actions-tools";
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", block.label);
          group.append(...block.buttons.map(makeButton));
          blocks.push(group);
        }
      }
      body.replaceChildren(...blocks);
      actions.replaceChildren(...view.actions.map(makeButton));
      // Live regions: only touched when the text changes, so a re-render never re-announces.
      statusText = view.message;
      alertText = view.problem;
      if (statusText !== lastStatus) statusRegion.textContent = lastStatus = statusText;
      if (alertText !== lastAlert) alertRegion.textContent = lastAlert = alertText;
      if (focusHeading) {
        heading.focus();
      } else if (focusedLabel !== null) {
        const again = [...dialog.querySelectorAll("button")].find((element) => element.textContent === focusedLabel);
        (again ?? heading).focus();
      }
    },
    dispose() {
      if (dialog.open) dialog.close();
      dialog.remove();
      if (previousFocus !== null && previousFocus.isConnected) previousFocus.focus();
    },
  };
}
