/**
 * 「引用の誤りを直す」dialog (#174), for a quotation that has no Reviewer record. It never writes: it returns
 * the validated text, or null when cancelled. Styles are shared with the Shelf capture dialog.
 */
import type { QuoteCorrectionText } from "../shared/ipc-contract";
import { validateCorrection, type QuoteCorrectionForm } from "../shared/correction";
import "../../shelf-capture/renderer/shelf-capture.css";

export function openCorrectionDialog(doc: Document, current: QuoteCorrectionText): Promise<QuoteCorrectionText | null> {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const dialog = el("dialog", "shelf-capture-dialog quote-correction-dialog");
  dialog.setAttribute("aria-labelledby", "quote-correction-title");
  const title = el("h2", "shelf-capture-title", "引用の誤りを直す");
  title.id = "quote-correction-title";
  const help = el("p", "shelf-capture-help", "本棚の記録を直します。この引用を使っている原稿すべてに反映されます。一部だけ切り出して使っている所は、範囲の選び直しが必要になることがあります。");
  const form = el("div", "shelf-capture-form");
  const field = <T extends HTMLInputElement | HTMLTextAreaElement>(name: keyof QuoteCorrectionForm, label: string, input: T, value: string): T => {
    const labelElement = el("label", "shelf-capture-label", label);
    input.id = `quote-correction-${name}`;
    input.value = value;
    labelElement.htmlFor = input.id;
    form.append(labelElement, input);
    return input;
  };
  const quote = field("quote", "引用文", el("textarea", "shelf-capture-quote"), current.quote);
  quote.rows = Math.min(12, Math.max(4, current.quote.split("\n").length));
  const page = field("page", "ページ（無ければ空）", el("input", "shelf-capture-input"), current.page === undefined ? "" : String(current.page));
  page.inputMode = "numeric";
  const memo = field("memo", "メモ", el("textarea", "shelf-capture-input"), current.memo);
  memo.rows = 2;
  const error = el("p", "shelf-capture-error");
  error.setAttribute("role", "alert");
  const actions = el("div", "shelf-capture-actions");
  const cancel = el("button", "shelf-capture-button", "キャンセル");
  cancel.type = "button";
  const submit = el("button", "shelf-capture-button shelf-capture-submit", "直す");
  submit.type = "button";
  actions.append(cancel, submit);
  dialog.append(title, help, form, error, actions);
  doc.body.append(dialog);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: QuoteCorrectionText | null): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const inputs = { quote, page, memo };
    const trySubmit = (): void => {
      for (const input of Object.values(inputs)) input.removeAttribute("aria-invalid");
      const result = validateCorrection({ quote: quote.value, page: page.value, memo: memo.value });
      if (result.kind === "valid") { finish(result.text); return; }
      error.textContent = result.message;
      inputs[result.field].setAttribute("aria-invalid", "true");
      inputs[result.field].focus();
    };
    cancel.addEventListener("click", () => finish(null));
    submit.addEventListener("click", trySubmit);
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) { event.preventDefault(); trySubmit(); }
    });
    dialog.showModal();
    quote.focus();
    quote.setSelectionRange(0, 0);
  });
}
