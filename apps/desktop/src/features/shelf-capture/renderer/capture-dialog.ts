/**
 * 「選んだ文を Shelf に追加」dialog (0.2.10, #71 A). Minimal on purpose (the UI is renewed once every feature
 * exists). The selected text is shown read-only; the writer types the source (a URL or at least a
 * title, authors, memo). The dialog itself never writes: it returns the validated request, or null when cancelled.
 */
import { type ShelfCaptureForm, validateCapture } from "../shared/capture";
import type { ShelfCaptureRequest } from "../shared/ipc-contract";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export interface CaptureDialogInitial {
  readonly url?: string;
  readonly title?: string;
  readonly authors?: string;
}

export function openCaptureDialog(doc: Document, selection: string, initial: CaptureDialogInitial = {}): Promise<ShelfCaptureRequest | null> {
  const dialog = el(doc, "dialog", "shelf-capture-dialog");
  dialog.setAttribute("aria-labelledby", "shelf-capture-title");
  const title = el(doc, "h2", "shelf-capture-title", "選んだ文を Shelf に追加");
  title.id = "shelf-capture-title";
  const help = el(doc, "p", "shelf-capture-help", "選んだ文だけを Private Shelf の引用として登録します。原稿は変えません。出典は、Web ページなら URL を、本や配布資料なら題を入れてください。");
  const quoteLabel = el(doc, "label", "shelf-capture-label", "登録する文（編集はできません）");
  const quote = el(doc, "textarea", "shelf-capture-quote");
  quote.id = "shelf-capture-quote";
  quote.readOnly = true;
  quote.rows = Math.min(8, Math.max(3, selection.split("\n").length));
  quote.value = selection;
  quoteLabel.htmlFor = quote.id;
  const field = (id: string, label: string, value: string, placeholder: string, multiline = false): HTMLInputElement | HTMLTextAreaElement => {
    const wrapper = el(doc, "div", "shelf-capture-field");
    const labelElement = el(doc, "label", "shelf-capture-label", label);
    const input = multiline ? el(doc, "textarea", "shelf-capture-input") : el(doc, "input", "shelf-capture-input");
    input.id = id;
    input.value = value;
    input.placeholder = placeholder;
    if (input instanceof HTMLTextAreaElement) input.rows = 2;
    labelElement.htmlFor = id;
    wrapper.append(labelElement, input);
    form.append(wrapper);
    return input;
  };
  const form = el(doc, "div", "shelf-capture-form");
  const url = field("shelf-capture-url", "出典の URL（Web ページのとき）", initial.url ?? "", "https://");
  if (url instanceof HTMLInputElement) url.type = "url";
  const sourceTitle = field("shelf-capture-source-title", "題（ページ・記事・本・資料の名前。URL が無いときは必須）", initial.title ?? "", "");
  const authors = field("shelf-capture-authors", "著者（、で区切る）", initial.authors ?? "", "");
  const comment = field("shelf-capture-comment", "メモ", "", "", true);
  const error = el(doc, "p", "shelf-capture-error");
  error.setAttribute("role", "alert");
  const actions = el(doc, "div", "shelf-capture-actions");
  const cancel = el(doc, "button", "shelf-capture-button", "キャンセル");
  cancel.type = "button";
  const submit = el(doc, "button", "shelf-capture-button shelf-capture-submit", "Shelf に追加");
  submit.type = "button";
  actions.append(cancel, submit);
  dialog.append(title, help, quoteLabel, quote, form, error, actions);
  doc.body.append(dialog);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ShelfCaptureRequest | null): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const readForm = (): ShelfCaptureForm => ({ url: url.value, title: sourceTitle.value, authors: authors.value, comment: comment.value });
    const trySubmit = (): void => {
      const result = validateCapture(selection, readForm());
      if (result.kind === "invalid") {
        error.textContent = result.message;
        const target = result.field === "url" ? url : result.field === "title" ? sourceTitle : result.field === "authors" ? authors : result.field === "comment" ? comment : quote;
        target.setAttribute("aria-invalid", "true");
        target.focus();
        return;
      }
      finish(result.request);
    };
    cancel.addEventListener("click", () => finish(null));
    submit.addEventListener("click", trySubmit);
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); trySubmit(); }
    });
    dialog.showModal();
    url.focus();
  });
}
