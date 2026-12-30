/**
 * 「ルビを付ける」dialog (0.2.8, #160, INS-02). The writer types the base and reading in plain fields, so the
 * IME never turns the `[` of `(親)[るび]` into 「. Validation matches the #120 parser (see shared/insertion).
 */
import { normaliseReading, validateRuby } from "../shared/insertion";

export interface RubyDialogResult { readonly base: string; readonly reading: string; readonly mono: boolean }

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function openRubyDialog(doc: Document, initialBase: string): Promise<RubyDialogResult | null> {
  const dialog = el(doc, "dialog", "insertion-dialog ruby-dialog");
  dialog.setAttribute("aria-labelledby", "ruby-dialog-title");
  const title = el(doc, "h2", "insertion-dialog-title", "ルビを付ける");
  title.id = "ruby-dialog-title";
  const form = el(doc, "form", "insertion-dialog-form");
  form.method = "dialog";
  const field = (id: string, label: string, value: string): HTMLInputElement => {
    const wrapper = el(doc, "label", "insertion-dialog-field");
    wrapper.htmlFor = id;
    wrapper.append(el(doc, "span", undefined, label));
    const input = el(doc, "input");
    input.id = id; input.type = "text"; input.value = value; input.autocomplete = "off";
    form.append(wrapper, input);
    return input;
  };
  const base = field("ruby-dialog-base", "親文字", initialBase);
  const reading = field("ruby-dialog-reading", "読み（一字ずつなら | で区切る。例: かん|じ）", "");
  const monoWrapper = el(doc, "label", "insertion-dialog-check");
  const mono = el(doc, "input"); mono.type = "checkbox"; mono.id = "ruby-dialog-mono";
  monoWrapper.htmlFor = mono.id;
  monoWrapper.append(mono, el(doc, "span", undefined, "一字ずつのルビ（モノルビ）"));
  const preview = el(doc, "p", "insertion-dialog-preview");
  preview.setAttribute("aria-live", "polite");
  const error = el(doc, "p", "insertion-dialog-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const actions = el(doc, "div", "insertion-dialog-actions");
  const ok = el(doc, "button", "insertion-dialog-button insertion-dialog-ok", "付ける"); ok.type = "submit";
  const cancel = el(doc, "button", "insertion-dialog-button", "キャンセル"); cancel.type = "button";
  actions.append(ok, cancel);
  form.append(monoWrapper, preview, error, actions);
  dialog.append(title, form);

  const refresh = (): void => {
    // Typing | in a reading switches mono on, the common intent.
    if (/[|｜]/u.test(reading.value) && !mono.dataset.touched) mono.checked = true;
    const text = normaliseReading(reading.value, mono.checked);
    preview.textContent = base.value.length > 0 && text.length > 0 ? `記法: (${base.value})[${text}]` : "";
  };
  base.addEventListener("input", refresh);
  reading.addEventListener("input", refresh);
  mono.addEventListener("change", () => { mono.dataset.touched = "1"; refresh(); });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: RubyDialogResult | null): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const check = validateRuby(base.value, reading.value, mono.checked);
      if (!check.ok) { error.textContent = check.message; error.hidden = false; return; }
      finish({ base: base.value, reading: reading.value, mono: mono.checked });
    });
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    doc.body.append(dialog);
    refresh();
    dialog.showModal();
    (initialBase.length > 0 ? reading : base).focus();
  });
}
