/**
 * Import review dialog (U7b, SET-15 / SET-16): shows the difference (command,
 * current chord, chord to load, conflicting command) and returns the command
 * ids the user approved, or null when cancelled.
 *
 * Like the confirmation dialog (commands/confirm-dialog.ts) it is a modal
 * `<dialog>` that works wherever the command was started (the shortcuts
 * toolbar, the palette, the startup prompt), not only while the settings tab
 * is in front. Rows start approved; each has a checkbox. Initial focus is the
 * cancel button (the safe choice). Tab cycles inside the dialog, Esc cancels
 * and is stopped so nothing underneath reacts. Only one is open at a time: a
 * request made while one is open resolves null without showing anything.
 *
 * Real <dialog> rendering, showModal() inertness and native focus are NOT
 * VERIFIED by unit tests (fake DOM only).
 */
import { formatKeybinding, type KeybindingPlatform } from "../../../../renderer/keybinding-service";
import { makeElement } from "../shortcuts/shortcuts-dom";
import { UNASSIGNED_TEXT } from "../shortcuts/shortcuts-model";
import { MAX_DISPLAY_COMMAND_ID_CHARS, describeIgnored, truncateForDisplay } from "./keybind-file";
import type { ImportPlan } from "./keybind-plan";

export interface KeybindReviewRequest {
  readonly title: string;
  /** One or two sentences about where the entries come from. */
  readonly intro: string;
  readonly plan: ImportPlan;
}

export interface KeybindReviewDialog {
  /** The approved command ids (never empty: Apply is disabled with nothing selected), or null when cancelled. */
  review(request: KeybindReviewRequest): Promise<readonly string[] | null>;
  isOpen(): boolean;
  /** Cancels a pending dialog and removes it. */
  dispose(): void;
}

export interface KeybindReviewDialogOptions {
  /** A function is asked for each dialog: the window the person is acting in. */
  readonly document: Document | (() => Document);
  /** Where the dialog is appended. Defaults to `document.body`. */
  readonly mount?: HTMLElement;
  /** Only for tests; defaults to the platform detected by the keybinding service. */
  readonly platform?: KeybindingPlatform;
}

/** At most this many ignored entries are listed; the rest are counted. */
export const MAX_IGNORED_SHOWN = 30;

interface KeyLike {
  readonly key?: string;
  readonly shiftKey?: boolean;
  preventDefault?(): void;
  stopPropagation?(): void;
}

let dialogSequence = 0;

/** `dismissIn`: the window of `doc` is going away, so a dialog open in it has to settle. */
export function createKeybindReviewDialog(options: KeybindReviewDialogOptions): KeybindReviewDialog & { dismissIn(doc: Document): void } {
  let active: { readonly doc: Document; readonly close: (result: readonly string[] | null) => void } | null = null;
  const chord = (binding: string | null): string => (binding === null ? UNASSIGNED_TEXT : formatKeybinding(binding, options.platform));

  function review(request: KeybindReviewRequest): Promise<readonly string[] | null> {
    if (active !== null) return Promise.resolve(null);
    const doc = typeof options.document === "function" ? options.document() : options.document;
    const mount = options.mount ?? doc.body;
    const previousFocus = doc.activeElement as HTMLElement | null;
    dialogSequence += 1;
    const idBase = `keybind-review-${dialogSequence}`;
    const { plan } = request;

    const dialog = doc.createElement("dialog");
    dialog.className = "keybind-review-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", `${idBase}-title`);
    dialog.setAttribute("aria-describedby", `${idBase}-intro`);

    const title = makeElement(doc, "h2", "keybind-review-title", request.title);
    title.id = `${idBase}-title`;
    const intro = makeElement(doc, "p", "keybind-review-intro", request.intro);
    intro.id = `${idBase}-intro`;

    const summaryParts = [`変更される項目: ${plan.items.length} 件`];
    if (plan.unchanged > 0) summaryParts.push(`すでに同じ: ${plan.unchanged} 件`);
    if (plan.ignored.length > 0) summaryParts.push(`無視する項目: ${plan.ignored.length} 件`);
    const summary = makeElement(doc, "p", "keybind-review-summary", `${summaryParts.join("、")}。チェックした項目だけが適用されます。`);

    const list = makeElement(doc, "ul", "keybind-review-list");
    list.setAttribute("aria-label", "適用するショートカットの変更");
    const checkboxes: HTMLInputElement[] = [];
    plan.items.forEach((item, index) => {
      const row = makeElement(doc, "li", "keybind-review-row");
      row.dataset.commandId = item.commandId;
      const box = makeElement(doc, "input", "keybind-review-check");
      box.type = "checkbox";
      box.id = `${idBase}-item-${index}`;
      box.checked = true;
      box.dataset.commandId = item.commandId;
      const label = makeElement(doc, "label", "keybind-review-label");
      label.htmlFor = box.id;
      const idText = truncateForDisplay(item.commandId, MAX_DISPLAY_COMMAND_ID_CHARS);
      const currentText = `現在: ${chord(item.current)}`;
      const nextText = `読み込み: ${chord(item.next)}`;
      const conflictText = item.conflicts.length > 0
        ? (() => {
          const others = item.conflicts.map((conflict) => `「${conflict.title}」`).join("、");
          return `衝突: ${chord(item.next)} は ${others} に割り当て済みです。適用すると ${others} の割り当てが解除されます。`;
        })()
        : "";
      label.append(
        makeElement(doc, "span", "keybind-review-command", item.title),
        makeElement(doc, "code", "keybind-review-id", idText),
        makeElement(doc, "span", "keybind-review-current", currentText),
        makeElement(doc, "span", "keybind-review-next", nextText)
      );
      if (conflictText !== "") label.append(makeElement(doc, "span", "keybind-review-conflict", conflictText));
      // The label's child spans have no whitespace between them, so the computed name would run together.
      box.setAttribute("aria-label", [item.title, idText, currentText, nextText, conflictText].filter((part) => part !== "").join(" "));
      row.append(box, label);
      list.append(row);
      checkboxes.push(box);
    });

    const ignoredBlock = makeElement(doc, "section", "keybind-review-ignored");
    if (plan.ignored.length > 0 || plan.unbound > 0) {
      ignoredBlock.append(makeElement(doc, "h3", "keybind-review-ignored-title", "適用しない項目"));
      const ignoredList = makeElement(doc, "ul", "keybind-review-ignored-list");
      for (const entry of plan.ignored.slice(0, MAX_IGNORED_SHOWN)) ignoredList.append(makeElement(doc, "li", undefined, describeIgnored(entry)));
      if (plan.ignored.length > MAX_IGNORED_SHOWN) {
        ignoredList.append(makeElement(doc, "li", undefined, `ほか ${plan.ignored.length - MAX_IGNORED_SHOWN} 件`));
      }
      if (plan.unbound > 0) ignoredList.append(makeElement(doc, "li", undefined, `割り当てを解除していたコマンド ${plan.unbound} 件は引き継がれません（解除の状態は保存されません）。`));
      ignoredBlock.append(ignoredList);
    }

    const bulk = makeElement(doc, "div", "keybind-review-bulk");
    const selectAll = makeElement(doc, "button", "keybind-review-select-all", "すべて選択");
    selectAll.type = "button";
    selectAll.dataset.action = "select-all";
    const selectNone = makeElement(doc, "button", "keybind-review-select-none", "すべて解除");
    selectNone.type = "button";
    selectNone.dataset.action = "select-none";
    bulk.append(selectAll, selectNone);

    const actions = makeElement(doc, "div", "keybind-review-actions");
    const cancel = makeElement(doc, "button", "keybind-review-cancel", "キャンセル");
    cancel.type = "button";
    cancel.dataset.action = "cancel";
    const apply = makeElement(doc, "button", "keybind-review-apply");
    apply.type = "button";
    apply.dataset.action = "apply";
    actions.append(cancel, apply);

    const selected = (): string[] => checkboxes.filter((box) => box.checked).map((box) => box.dataset.commandId as string);
    function refreshApply(): void {
      const count = selected().length;
      apply.textContent = `選択した ${count} 件を適用`;
      apply.disabled = count === 0;
    }
    refreshApply();

    dialog.append(title, intro, summary);
    if (plan.items.length > 0) dialog.append(bulk, list);
    dialog.append(ignoredBlock, actions);

    return new Promise<readonly string[] | null>((resolve) => {
      let finished = false;

      function close(result: readonly string[] | null): void {
        if (finished) return;
        finished = true;
        active = null;
        try {
          (dialog as HTMLDialogElement).close?.();
        } catch {
          // A dialog that was never opened modally has nothing to close.
        }
        dialog.remove();
        if (previousFocus !== null && previousFocus !== undefined && previousFocus.isConnected !== false) previousFocus.focus();
        resolve(result);
      }
      active = { doc, close };

      for (const box of checkboxes) box.addEventListener("change", refreshApply);
      selectAll.addEventListener("click", () => {
        for (const box of checkboxes) box.checked = true;
        refreshApply();
      });
      selectNone.addEventListener("click", () => {
        for (const box of checkboxes) box.checked = false;
        refreshApply();
      });
      cancel.addEventListener("click", () => close(null));
      apply.addEventListener("click", () => {
        const approved = selected();
        if (approved.length === 0) return;
        close(approved);
      });
      // The platform fires `cancel` for Esc on a modal dialog; keep it from closing without our cleanup.
      dialog.addEventListener("cancel", (event: Event) => {
        (event as KeyLike).preventDefault?.();
        close(null);
      });
      dialog.addEventListener("keydown", (raw: Event) => {
        const event = raw as unknown as KeyLike;
        if (event.key === "Escape") {
          event.preventDefault?.();
          event.stopPropagation?.();
          close(null);
          return;
        }
        if (event.key !== "Tab") return;
        // DOM order: bulk buttons and list only exist when there are items.
        const order = [...(plan.items.length > 0 ? [selectAll, selectNone, ...checkboxes] : []), cancel, apply].filter((element) => element.disabled !== true);
        const index = order.findIndex((element) => element === (doc.activeElement as unknown));
        const next = event.shiftKey === true
          ? order[index <= 0 ? order.length - 1 : index - 1]
          : order[index < 0 || index === order.length - 1 ? 0 : index + 1];
        event.preventDefault?.();
        event.stopPropagation?.();
        next?.focus();
      });

      mount.append(dialog);
      const modal = dialog as HTMLDialogElement;
      if (typeof modal.showModal === "function") modal.showModal();
      else dialog.setAttribute("open", "");
      cancel.focus();
    });
  }

  return {
    review,
    isOpen: () => active !== null,
    dismissIn(doc): void {
      if (active?.doc === doc) active.close(null);
    },
    dispose(): void {
      active?.close(null);
    }
  };
}
