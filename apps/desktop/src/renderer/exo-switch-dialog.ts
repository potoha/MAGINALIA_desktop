/**
 * 「画面の形を切り替える」chooser: a small modal `<dialog>` with two radio choices (natural / classic).
 *
 * The native modal dialog gives the focus trap and Esc-to-close; this module adds the initial focus, explicit
 * focus restore, and the "current one is marked" label. It only ASKS: it resolves with the chosen id (or null when
 * cancelled) and changes nothing. The confirm step and the reload live in `requestExoSwitch` (exo-selection.ts).
 * DOM only, so it is covered by the Electron smoke rather than the node unit tests.
 */
import type { SelectableExoId } from "@maginalia/exo-protocol";
import { EXO_CHOICES } from "./exo-selection";

export interface ExoSwitchDialogOptions {
  readonly document: Document;
  /** The exo running now: preselected and marked. */
  readonly running: SelectableExoId;
  /** Runs before the dialog is shown (main parks the native Reviewer view, which would paint above a DOM dialog). */
  readonly beforeOpen?: () => void | Promise<void>;
  /** Runs after the dialog is gone, whatever the answer. */
  readonly afterClose?: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export async function openExoSwitchDialog(options: ExoSwitchDialogOptions): Promise<SelectableExoId | null> {
  const doc = options.document;
  const returnFocusTo = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  try { await options.beforeOpen?.(); } catch { /* parking the Reviewer is best effort */ }

  const dialog = el(doc, "dialog", "exo-switch-dialog");
  dialog.setAttribute("aria-labelledby", "exo-switch-dialog-title");
  dialog.setAttribute("aria-describedby", "exo-switch-dialog-note");
  const title = el(doc, "h2", "exo-switch-dialog-title", "画面の形を切り替える");
  title.id = "exo-switch-dialog-title";
  const note = el(doc, "p", "exo-switch-dialog-note", "文書の中身や、PDF・Word の仕上がりは変わりません。切り替えると画面を読み直します。");
  note.id = "exo-switch-dialog-note";

  const form = el(doc, "form", "exo-switch-dialog-form");
  form.method = "dialog";
  const group = el(doc, "fieldset", "exo-switch-dialog-choices");
  group.append(el(doc, "legend", "exo-switch-dialog-legend", "使う画面"));
  const radios: HTMLInputElement[] = [];
  for (const choice of EXO_CHOICES) {
    const row = el(doc, "label", "exo-switch-dialog-choice");
    const radio = el(doc, "input");
    radio.type = "radio";
    radio.name = "exo-switch";
    radio.value = choice.id;
    radio.checked = choice.id === options.running;
    const text = el(doc, "span", "exo-switch-dialog-choice-text");
    const name = choice.id === options.running ? `${choice.label}（いま使っている画面）` : choice.label;
    text.append(el(doc, "strong", undefined, name), el(doc, "span", "exo-switch-dialog-choice-summary", choice.summary));
    row.append(radio, text);
    group.append(row);
    radios.push(radio);
  }

  const actions = el(doc, "div", "exo-switch-dialog-actions");
  const ok = el(doc, "button", "exo-switch-dialog-button exo-switch-dialog-ok", "切り替える");
  ok.type = "submit";
  const cancel = el(doc, "button", "exo-switch-dialog-button", "やめる");
  cancel.type = "button";
  actions.append(ok, cancel);
  form.append(group, actions);
  dialog.append(title, note, form);

  return new Promise<SelectableExoId | null>((resolve) => {
    let settled = false;
    const finish = (value: SelectableExoId | null): void => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      try { options.afterClose?.(); } catch { /* best effort */ }
      if (returnFocusTo?.isConnected === true) returnFocusTo.focus();
      resolve(value);
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const chosen = radios.find((radio) => radio.checked)?.value;
      finish(chosen === "natural" || chosen === "classic" ? chosen : null);
    });
    cancel.addEventListener("click", () => finish(null));
    // Esc: the browser closes the dialog itself; settle the promise.
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("close", () => finish(null));
    doc.body.append(dialog);
    dialog.showModal();
    (radios.find((radio) => radio.checked) ?? radios[0])?.focus();
  });
}
