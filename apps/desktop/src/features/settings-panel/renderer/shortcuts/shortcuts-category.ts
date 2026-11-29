/**
 * "ショートカット" category of the settings panel (U7a, SET-09 a-g).
 *
 * A panel category provider (panel/category-provider.ts). Commands and chords
 * come from the injected KeybindingService; nothing here owns bindings. File
 * persistence (f) is not this file's job either: every `setBinding` /
 * `resetBinding` fires KeybindingService.onDidChange, which the U3 sync layer
 * mirrors to the user file.
 *
 * Recording model (carried over from the 0.2.0 Shortcuts tab, minus its
 * separate 記録 / 保存 buttons because SET-09 (c) registers on the key press):
 * - Focusing a row's recorder input arms it. The next chord is parsed with
 *   parseKeyboardEvent (IME composition, modifier-only and dead keys yield
 *   null and are ignored) and registered with setBinding. Chords refused as
 *   reserved or unsafe (isSafeUserBinding) show the reason and stay armed.
 * - A chord already owned by another command is not applied: the owners are
 *   named and 置き換える / キャンセル decide (setBinding "cancel" / "replace").
 * - Esc while armed cancels the recording (and a pending conflict) and stops
 *   the event so nothing outside closes. Enter or Space on the input, or a
 *   click, arms it again. Tab and Enter pass through while armed.
 * - Unbinding on its own is not offered: SET-08 does not persist an unbound
 *   default, so it would silently come back after a restart.
 *
 * The recorder inputs carry `data-shortcut-recorder`. While one is armed,
 * `isRecording()` is true; U9 must keep the window key handler and the native
 * menu accelerators from running the chord being recorded (see the report).
 */
import type { CommandContext } from "../../../../renderer/command-context";
import {
  formatKeybinding,
  parseKeyboardEvent,
  type KeybindingChangeResult,
  type KeybindingEntry,
  type KeybindingPlatform,
  type KeybindingService
} from "../../../../renderer/keybinding-service";
import type { PanelCategoryHandle, PanelCategoryMountContext, PanelCategoryProvider } from "../panel/category-provider";
import { safeDomId } from "../panel/view-model";
import { KEYBIND_IO_COMMAND_IDS } from "../keybind-io/keybind-file";
import { createSearchBox, makeElement } from "./shortcuts-dom";
import {
  NO_DEFAULT_TEXT,
  NO_MATCH_TEXT,
  SHORTCUTS_CATEGORY_ID,
  SHORTCUTS_CATEGORY_LABEL,
  UNASSIGNED_TEXT,
  describeCollisionNotice,
  describeConflict,
  describeRejection,
  filterCommandEntries,
  type PendingConflictKind
} from "./shortcuts-model";

/** Attribute (and selector) on every recorder input; U9 uses it to exempt recording from global key handling. */
export const SHORTCUT_RECORDER_ATTRIBUTE = "data-shortcut-recorder";
export const SHORTCUT_RECORDER_SELECTOR = `[${SHORTCUT_RECORDER_ATTRIBUTE}]`;

/**
 * True when `target` is a recorder input that is armed (`data-recording="true"`).
 * The window keydown handler (capture phase) and the native-menu path must not
 * run a command for such an event: the chord is being recorded, not executed.
 * An input that kept focus after Esc is not armed, so its chords run normally.
 */
export function isShortcutRecordingTarget(target: EventTarget | null): boolean {
  const element = target as { getAttribute?: (name: string) => string | null; dataset?: { recording?: string } } | null;
  if (element === null || typeof element.getAttribute !== "function") return false;
  return element.getAttribute(SHORTCUT_RECORDER_ATTRIBUTE) !== null && element.dataset?.recording === "true";
}

/**
 * Keys an armed recorder leaves to the page (moving focus, activating a control). Every other key
 * belongs to the recorder: it records the chord, or ends the recording on Esc.
 */
export function isRecorderPassThroughKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">): boolean {
  if (event.key !== "Tab" && event.key !== "Enter") return false;
  // Ctrl/Alt/Meta+Tab and +Enter are chords to record. Shift alone stays pass-through (Shift+Tab moves focus back).
  return !(event.ctrlKey || event.altKey || event.metaKey);
}

export const RECORDING_PLACEHOLDER ="キーの組み合わせを押してください（Esc で取り消し）";

export type ShortcutsKeybindings = Pick<KeybindingService, "listBindings" | "setBinding" | "resetBinding" | "getCollisionNotices" | "onDidChange">;

export interface ShortcutsCategoryDeps {
  readonly keybindings: ShortcutsKeybindings;
  /** Context used to list commands; commands that are currently disabled are listed too. */
  readonly getContext: () => CommandContext;
  /** Only for tests; defaults to the platform detected by the keybinding service. */
  readonly platform?: KeybindingPlatform;
  /**
   * Runs a command by id (U9: the CommandRegistry's execute). The toolbar's export / import buttons
   * dispatch `maginalia.settings.exportKeybindings` / `importKeybindings` through it (SET-10, SET-15),
   * so they share the palette's implementation. Without it the toolbar is not shown.
   */
  readonly executeCommand?: (commandId: string) => unknown;
}

export interface ShortcutsCategory {
  readonly provider: PanelCategoryProvider;
  /**
   * True while a recorder input is armed (a chord press would be recorded, not run).
   * An armed recorder that is no longer connected, visible and focused is disarmed first.
   */
  isRecording(): boolean;
  /** `isRecording()` and the event target is the armed recorder: the global handler / menu must skip the command. */
  isRecordingTarget(target: EventTarget | null): boolean;
  /** Fires when `isRecording()` changes; U9 feeds it to the native-menu snapshot. Returns an unsubscribe. */
  onRecordingChange(listener: (recording: boolean) => void): () => void;
}

interface PendingConflict {
  readonly commandId: string;
  readonly kind: PendingConflictKind;
  /** Display-ready canonical chord (set: the recorded chord; reset: the default). */
  readonly binding: string;
  readonly commandIds: readonly string[];
}

const FOCUS_KEY_PATTERN = /^shortcut:[a-z-]+:(.*)$/u;

export function createShortcutsCategory(deps: ShortcutsCategoryDeps): ShortcutsCategory {
  /** Armed mounts, each with a check that disarms it when it is no longer really recording. */
  const armedInstances = new Map<object, () => void>();
  const listeners = new Set<(recording: boolean) => void>();

  function report(token: object, armed: boolean, verify: () => void): void {
    const before = armedInstances.size > 0;
    if (armed) armedInstances.set(token, verify);
    else armedInstances.delete(token);
    const after = armedInstances.size > 0;
    if (before === after) return;
    for (const listener of [...listeners]) {
      try { listener(after); } catch { /* an observer cannot break recording */ }
    }
  }

  function isRecording(): boolean {
    for (const verify of [...armedInstances.values()]) verify();
    return armedInstances.size > 0;
  }

  return {
    provider: {
      id: SHORTCUTS_CATEGORY_ID,
      label: SHORTCUTS_CATEGORY_LABEL,
      mount: (context) => mountShortcuts(context, deps, report)
    },
    isRecording,
    isRecordingTarget: (target) => isRecording() && isShortcutRecordingTarget(target),
    onRecordingChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

function mountShortcuts(
  context: PanelCategoryMountContext,
  deps: ShortcutsCategoryDeps,
  report: (token: object, armed: boolean, verify: () => void) => void
): PanelCategoryHandle {
  const { document: doc, container } = context;
  const token = {};
  const format = (binding: string): string => formatKeybinding(binding, deps.platform);
  const bindingText = (binding: string | null): string => (binding === null ? UNASSIGNED_TEXT : format(binding));

  let query = "";
  let armedId: string | null = null;
  let pending: PendingConflict | null = null;
  let rowMessage: { readonly commandId: string; readonly text: string } | null = null;
  let entries = new Map<string, KeybindingEntry>();
  let rendering = false;
  let suppressArm = false;
  let batching = false;
  let disposed = false;
  const inputs = new Map<string, HTMLInputElement>();
  const focusTargets = new Map<string, HTMLElement>();

  const help = makeElement(doc, "p", "shortcuts-help", "入力欄を選んでキーの組み合わせを押すと登録されます。Esc で取り消します。");
  const listId = "shortcuts-list";
  const search = createSearchBox(doc, {
    id: "shortcuts-search",
    label: "ショートカットを検索",
    placeholder: "コマンド名・コマンド ID・キーで検索",
    controls: listId,
    onQuery: (next) => {
      query = next;
      pending = null;
      rowMessage = null;
      setArmed(null);
      render();
      const shown = filterCommandEntries([...entries.values()], query, format).length;
      setStatus(shown === 0 ? NO_MATCH_TEXT : `${shown} 件のコマンドを表示しています。`);
    }
  });
  const toolbar = deps.executeCommand === undefined ? null : buildToolbar(deps.executeCommand);
  const status = makeElement(doc, "p", "shortcuts-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const notices = makeElement(doc, "div", "shortcuts-notices-host");
  const list = makeElement(doc, "div", "shortcuts-list");
  list.id = listId;
  if (toolbar !== null) container.append(toolbar);
  container.append(help, search.element, status, notices, list);

  function setStatus(text: string): void {
    status.textContent = text;
  }

  /** 書き出し / 読み込み (SET-15). Each button dispatches the shared command and is aria-disabled (still focusable) until it settles. */
  function buildToolbar(execute: (commandId: string) => unknown): HTMLElement {
    const bar = makeElement(doc, "div", "shortcuts-toolbar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "ショートカットのファイル操作");
    const make = (action: string, label: string, commandId: string): HTMLButtonElement => {
      const button = makeElement(doc, "button", "shortcuts-toolbar-button", label);
      button.type = "button";
      button.dataset.action = action;
      button.dataset.commandId = commandId;
      // Not `disabled`: a focused button that becomes disabled drops focus to the body. `aria-disabled`
      // plus this flag stops a second start while the command runs and keeps focus on the button.
      let running = false;
      button.addEventListener("click", () => {
        if (disposed || running) return;
        running = true;
        button.setAttribute("aria-disabled", "true");
        const release = (): void => {
          running = false;
          button.removeAttribute("aria-disabled");
        };
        try {
          Promise.resolve(execute(commandId)).then(release, release);
        } catch {
          release();
        }
      });
      return button;
    };
    bar.append(
      make("export-keybindings", "ショートカットを書き出す", KEYBIND_IO_COMMAND_IDS.exportKeybindings),
      make("import-keybindings", "ショートカットを読み込む", KEYBIND_IO_COMMAND_IDS.importKeybindings)
    );
    return bar;
  }

  function applyRecorderState(input: HTMLInputElement, entry: KeybindingEntry, armed: boolean): void {
    input.dataset.recording = armed ? "true" : "false";
    input.value = armed ? "" : bindingText(entry.keybinding);
    input.placeholder = armed ? RECORDING_PLACEHOLDER : "";
  }

  function syncRecorder(commandId: string): void {
    const input = inputs.get(commandId);
    const entry = entries.get(commandId);
    if (input !== undefined && entry !== undefined) applyRecorderState(input, entry, armedId === commandId);
  }

  function setArmed(next: string | null): void {
    if (armedId === next) return;
    const previous = armedId;
    armedId = next;
    if (previous !== null) syncRecorder(previous);
    if (next !== null) syncRecorder(next);
    report(token, next !== null, verifyArmed);
  }

  /** Disarms when the armed input is gone, hidden or not focused (a blur that never fired). */
  function verifyArmed(): void {
    if (armedId === null) return;
    const input = inputs.get(armedId);
    if (input !== undefined && isLiveAndFocused(input)) return;
    setArmed(null);
  }

  function isLiveAndFocused(input: HTMLInputElement): boolean {
    if (doc.activeElement !== input) return false;
    if ((input as { isConnected?: boolean }).isConnected === false) return false;
    for (let node = input as HTMLElement | null; node !== null && node !== undefined; node = node.parentElement) {
      if (node.hidden === true) return false;
    }
    return true;
  }

  function titleOf(commandId: string): string {
    return entries.get(commandId)?.title ?? commandId;
  }

  function trackFocus(kind: string, commandId: string, element: HTMLElement): void {
    const key = `shortcut:${kind}:${commandId}`;
    element.dataset.focusKey = key;
    focusTargets.set(key, element);
  }

  function renderNotices(): void {
    notices.replaceChildren();
    const found = deps.keybindings.getCollisionNotices();
    if (found.length === 0) return;
    const section = makeElement(doc, "section", "shortcuts-notices");
    section.setAttribute("role", "status");
    const heading = makeElement(doc, "h4", "shortcuts-notices-title", "ショートカットの重複を解決しました");
    heading.id = "shortcuts-notices-title";
    section.setAttribute("aria-labelledby", heading.id);
    const items = makeElement(doc, "ul", "shortcuts-notices-list");
    for (const notice of found) {
      const item = makeElement(doc, "li", undefined, describeCollisionNotice(notice, titleOf, format));
      item.dataset.commandId = notice.commandId;
      item.dataset.noticeKind = notice.kind;
      items.append(item);
    }
    section.append(heading, items);
    notices.append(section);
  }

  function buildRow(entry: KeybindingEntry, index: number): HTMLElement {
    // The index keeps ids unique when two command ids sanitize alike (a.b-c / a-b.c).
    const safe = `${safeDomId(entry.commandId)}-${index}`;
    const row = makeElement(doc, "article", "shortcuts-row");
    row.dataset.commandId = entry.commandId;

    const title = makeElement(doc, "h4", "shortcuts-row-title", entry.title);
    title.id = `shortcuts-row-title-${safe}`;
    const meta = makeElement(doc, "div", "shortcuts-row-meta");
    if (entry.category !== undefined) meta.append(makeElement(doc, "span", "shortcuts-row-category", entry.category));
    meta.append(makeElement(doc, "code", "shortcuts-row-id", entry.commandId));
    if (!entry.enabled) meta.append(makeElement(doc, "span", "shortcuts-row-disabled", "現在利用できません"));
    const summary = makeElement(doc, "p", "shortcuts-row-summary");
    summary.id = `shortcuts-row-summary-${safe}`;
    summary.append(
      makeElement(doc, "span", "shortcuts-row-current", `現在: ${bindingText(entry.keybinding)}`),
      makeElement(doc, "span", "shortcuts-row-default", `既定: ${entry.defaultKeybinding === null ? NO_DEFAULT_TEXT : format(entry.defaultKeybinding)}`)
    );

    const message = rowMessage !== null && rowMessage.commandId === entry.commandId ? rowMessage.text : null;
    const conflict = pending !== null && pending.commandId === entry.commandId ? pending : null;
    const messageId = `shortcuts-row-message-${safe}`;
    const conflictId = `shortcuts-row-conflict-${safe}`;

    const armed = armedId === entry.commandId;
    const input = makeElement(doc, "input", "shortcuts-recorder");
    input.type = "text";
    input.readOnly = true;
    input.id = `shortcuts-recorder-${safe}`;
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    input.setAttribute(SHORTCUT_RECORDER_ATTRIBUTE, "true");
    input.setAttribute("aria-labelledby", title.id);
    input.setAttribute("aria-describedby", [summary.id, message === null ? null : messageId, conflict === null ? null : conflictId].filter((id) => id !== null).join(" "));
    if (message !== null) input.setAttribute("aria-invalid", "true");
    input.dataset.commandId = entry.commandId;
    applyRecorderState(input, entry, armed);
    input.addEventListener("focus", () => {
      if (rendering || suppressArm || disposed) return;
      arm(entry.commandId);
    });
    input.addEventListener("blur", () => {
      if (rendering || disposed) return;
      if (armedId === entry.commandId) setArmed(null);
    });
    input.addEventListener("click", () => {
      if (!disposed && armedId !== entry.commandId) arm(entry.commandId);
    });
    input.addEventListener("keydown", (raw: Event) => onRecorderKeyDown(entry.commandId, raw as KeyboardEvent));
    inputs.set(entry.commandId, input);
    trackFocus("recorder", entry.commandId, input);

    const reset = makeElement(doc, "button", "shortcuts-reset", "既定値に戻す");
    reset.type = "button";
    reset.dataset.action = "reset-binding";
    reset.dataset.commandId = entry.commandId;
    reset.setAttribute("aria-label", `${entry.title}のショートカットを既定値に戻す`);
    reset.disabled = entry.keybinding === entry.defaultKeybinding && conflict === null;
    reset.addEventListener("click", () => resetBinding(entry.commandId));
    trackFocus("reset", entry.commandId, reset);

    row.append(title, meta, summary, input, reset);

    if (message !== null) {
      const text = makeElement(doc, "p", "shortcuts-row-message", message);
      text.id = messageId;
      text.setAttribute("role", "alert");
      row.append(text);
    }
    if (conflict !== null) row.append(buildConflict(entry, conflict, conflictId));
    return row;
  }

  function buildConflict(entry: KeybindingEntry, conflict: PendingConflict, id: string): HTMLElement {
    const block = makeElement(doc, "div", "shortcuts-conflict");
    block.id = id;
    block.setAttribute("role", "alert");
    block.dataset.commandId = entry.commandId;
    block.append(makeElement(doc, "p", "shortcuts-conflict-message", describeConflict({
      kind: conflict.kind,
      targetTitle: entry.title,
      binding: format(conflict.binding),
      otherTitles: conflict.commandIds.map(titleOf)
    })));
    const replace = makeElement(doc, "button", "shortcuts-conflict-replace", "置き換える");
    replace.type = "button";
    replace.dataset.action = "replace-binding";
    replace.dataset.commandId = entry.commandId;
    replace.addEventListener("click", () => replaceBinding());
    trackFocus("replace", entry.commandId, replace);
    const cancel = makeElement(doc, "button", "shortcuts-conflict-cancel", "キャンセル");
    cancel.type = "button";
    cancel.dataset.action = "cancel-binding";
    cancel.dataset.commandId = entry.commandId;
    cancel.addEventListener("click", () => cancelConflict());
    trackFocus("cancel", entry.commandId, cancel);
    block.append(replace, cancel);
    // Esc also dismisses a pending conflict while focus is on its buttons.
    block.addEventListener("keydown", (raw: Event) => {
      const event = raw as KeyboardEvent;
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelConflict();
    });
    return block;
  }

  function restoreFocus(key: string | undefined): void {
    if (key === undefined) return;
    let target = focusTargets.get(key);
    if (target === undefined || (target as HTMLButtonElement).disabled === true) {
      // The control is gone (a resolved conflict) or disabled (a reset that reached the default): fall back to the row's input.
      const match = FOCUS_KEY_PATTERN.exec(key);
      target = match === null ? undefined : focusTargets.get(`shortcut:recorder:${match[1]}`);
    }
    if (target === undefined) return;
    suppressArm = true;
    try { target.focus(); } finally { suppressArm = false; }
  }

  function render(): void {
    if (disposed) return;
    const active = doc.activeElement as HTMLElement | null;
    const activeKey = active?.dataset?.focusKey;
    const ownKey = activeKey !== undefined && FOCUS_KEY_PATTERN.test(activeKey) ? activeKey : undefined;
    rendering = true;
    try {
      entries = new Map(deps.keybindings.listBindings(deps.getContext(), true).map((entry) => [entry.commandId, entry] as const));
      if (armedId !== null && !entries.has(armedId)) setArmed(null);
      if (pending !== null && !entries.has(pending.commandId)) pending = null;
      if (rowMessage !== null && !entries.has(rowMessage.commandId)) rowMessage = null;
      renderNotices();
      list.replaceChildren();
      inputs.clear();
      focusTargets.clear();
      const visible = filterCommandEntries([...entries.values()], query, format);
      const order = new Map([...entries.keys()].map((id, index) => [id, index] as const));
      for (const entry of visible) list.append(buildRow(entry, order.get(entry.commandId) ?? 0));
      if (visible.length === 0) list.append(makeElement(doc, "p", "shortcuts-empty", NO_MATCH_TEXT));
    } finally {
      rendering = false;
    }
    restoreFocus(ownKey);
  }

  function arm(commandId: string): void {
    setArmed(commandId);
    setStatus(`「${titleOf(commandId)}」のショートカットを記録します。キーの組み合わせを押してください。Esc で取り消します。`);
  }

  function onRecorderKeyDown(commandId: string, event: KeyboardEvent): void {
    if (disposed) return;
    if (armedId !== commandId) {
      // Esc cancelled the recording but left focus here: Enter or Space starts it again.
      const plain = event.ctrlKey !== true && event.altKey !== true && event.metaKey !== true && event.shiftKey !== true;
      if (plain && (event.key === "Enter" || event.key === " " || event.key === "Spacebar")) {
        event.preventDefault();
        event.stopPropagation();
        arm(commandId);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      pending = null;
      rowMessage = null;
      setArmed(null);
      setStatus("記録をキャンセルしました。Enter で記録を再開できます。");
      render();
      return;
    }
    if (isRecorderPassThroughKey(event)) return;
    const binding = parseKeyboardEvent(event, deps.platform);
    if (binding === null) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    applyResult(commandId, "set", binding, runBatched(() => deps.keybindings.setBinding(commandId, binding, "cancel")));
  }

  /** Runs one service call; its onDidChange render is skipped because the caller renders once afterwards. */
  function runBatched(call: () => KeybindingChangeResult): KeybindingChangeResult {
    batching = true;
    try { return call(); } finally { batching = false; }
  }

  function applyResult(commandId: string, kind: PendingConflictKind, binding: string | null, result: KeybindingChangeResult): void {
    const title = titleOf(commandId);
    switch (result.kind) {
      case "updated":
        pending = null;
        rowMessage = null;
        setArmed(null);
        setStatus(kind === "set"
          ? `「${title}」に ${bindingText(result.keybinding)} を登録しました。`
          : `「${title}」を既定の割り当て（${bindingText(result.keybinding)}）に戻しました。`);
        break;
      case "conflict":
        rowMessage = null;
        pending = { commandId, kind, binding: binding ?? "", commandIds: result.commandIds };
        setStatus("");
        break;
      case "rejected":
        pending = null;
        rowMessage = { commandId, text: describeRejection(result.reason) };
        break;
    }
    render();
  }

  function resetBinding(commandId: string): void {
    const entry = entries.get(commandId);
    applyResult(commandId, "reset", entry?.defaultKeybinding ?? null, runBatched(() => deps.keybindings.resetBinding(commandId)));
  }

  function sameOwners(a: readonly string[], b: readonly string[]): boolean {
    const left = [...a].sort();
    const right = [...b].sort();
    return left.length === right.length && left.every((id, index) => id === right[index]);
  }

  function replaceBinding(): void {
    const conflict = pending;
    if (conflict === null) return;
    // The owners may have changed since the conflict was shown: confirm again before replacing anything.
    const recheck = runBatched(() => conflict.kind === "set"
      ? deps.keybindings.setBinding(conflict.commandId, conflict.binding, "cancel")
      : deps.keybindings.resetBinding(conflict.commandId, "cancel"));
    if (recheck.kind !== "conflict" || !sameOwners(recheck.commandIds, conflict.commandIds)) {
      applyResult(conflict.commandId, conflict.kind, conflict.binding, recheck);
      return;
    }
    pending = null;
    applyResult(
      conflict.commandId,
      conflict.kind,
      conflict.binding,
      runBatched(() => conflict.kind === "set"
        ? deps.keybindings.setBinding(conflict.commandId, conflict.binding, "replace")
        : deps.keybindings.resetBinding(conflict.commandId, "replace"))
    );
  }

  function cancelConflict(): void {
    pending = null;
    setArmed(null);
    setStatus("割り当ての変更をキャンセルしました。");
    render();
  }

  // Render first: if it throws, no subscription is left behind.
  render();
  const unsubscribe = deps.keybindings.onDidChange(() => {
    if (!batching && !rendering) render();
  });

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      armedId = null;
      report(token, false, verifyArmed);
    }
  };
}
