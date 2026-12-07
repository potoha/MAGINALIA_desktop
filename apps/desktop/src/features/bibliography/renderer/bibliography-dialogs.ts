/**
 * Dialogs of the Project bibliography (0.2.13, #57). Minimal on purpose (UI/UX is renewed later): a list to pick an
 * entry, and one form to correct or enter its fields. Neither writes anything; they resolve with the choice.
 */
import { MISSING_LABEL, type MissingField } from "../shared/apply";
import { BIBLIOGRAPHY_KINDS, type BibliographyFields, type BibliographyKind } from "../shared/schema";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function modal<T>(doc: Document, className: string, titleText: string, build: (dialog: HTMLDialogElement, done: (value: T | null) => void) => HTMLElement | null): Promise<T | null> {
  const dialog = el(doc, "dialog", `bibliography-dialog ${className}`);
  const title = el(doc, "h2", "bibliography-title", titleText);
  title.id = `${className}-title`;
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.append(title);
  let result: T | null = null;
  const done = (value: T | null): void => { result = value; dialog.close(); };
  const focus = build(dialog, done);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    focus?.focus();
  });
}

export interface BibliographyListRow<T> { readonly label: string; readonly detail: string; readonly missing: readonly MissingField[]; readonly value: T }

export function openBibliographyList<T>(doc: Document, titleText: string, summary: string, rows: readonly BibliographyListRow<T>[]): Promise<T | null> {
  return modal<T>(doc, "bibliography-list", titleText, (dialog, done) => {
    const note = el(doc, "p", "bibliography-summary", summary);
    note.setAttribute("role", "status");
    const list = el(doc, "ul", "bibliography-items");
    const buttons: HTMLButtonElement[] = [];
    for (const row of rows) {
      const button = el(doc, "button", "bibliography-row");
      button.type = "button";
      button.append(el(doc, "span", "bibliography-label", row.label), el(doc, "span", "bibliography-detail", row.detail));
      if (row.missing.length > 0) button.append(el(doc, "span", "bibliography-missing", `足りない：${row.missing.map((field) => MISSING_LABEL[field]).join("・")}`));
      button.addEventListener("click", () => done(row.value));
      buttons.push(button);
      const item = el(doc, "li");
      item.append(button);
      list.append(item);
    }
    const close = el(doc, "button", "bibliography-cancel", "閉じる");
    close.type = "button";
    close.addEventListener("click", () => done(null));
    dialog.append(note, list, close);
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      buttons[Math.min(buttons.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]!.focus();
    });
    return buttons[0] ?? close;
  });
}

export interface EntryFormInput {
  readonly title: string;
  readonly help: string;
  /** The value to edit (for a correction: the current correction; for a manual entry: the entry). */
  readonly fields: BibliographyFields;
  /** Shown as placeholders: what the Shelf gave (corrections only). */
  readonly original?: BibliographyFields;
  /** Manual entries only. */
  readonly manual?: { readonly kind: BibliographyKind; readonly include: boolean; readonly removable: boolean };
  /** Corrections only: offer 「Shelf の値に戻す」. */
  readonly resettable?: boolean;
}

export type EntryFormResult =
  | { readonly action: "save"; readonly fields: Record<string, unknown>; readonly kind?: BibliographyKind; readonly include?: boolean }
  | { readonly action: "reset" }
  | { readonly action: "remove" };

const KIND_LABEL: Readonly<Record<BibliographyKind, string>> = Object.freeze({ book: "本", zine: "同人誌・小冊子", web: "Web ページ", other: "その他" });

export function openEntryForm(doc: Document, input: EntryFormInput): Promise<EntryFormResult | null> {
  return modal<EntryFormResult>(doc, "bibliography-form", input.title, (dialog, done) => {
    const form = el(doc, "form", "bibliography-fields");
    form.method = "dialog";
    form.append(el(doc, "p", "bibliography-help", input.help));
    const field = (name: string, label: string, value: string | undefined, placeholder: string | undefined, multiline = false): HTMLInputElement | HTMLTextAreaElement => {
      const wrap = el(doc, "label", "bibliography-field");
      wrap.append(el(doc, "span", "bibliography-field-label", label));
      const control = multiline ? el(doc, "textarea", "bibliography-input") : el(doc, "input", "bibliography-input");
      control.name = name;
      control.value = value ?? "";
      if (placeholder) control.placeholder = placeholder;
      wrap.append(control);
      form.append(wrap);
      return control;
    };
    let kind: HTMLSelectElement | null = null;
    let include: HTMLInputElement | null = null;
    if (input.manual !== undefined) {
      const wrap = el(doc, "label", "bibliography-field");
      wrap.append(el(doc, "span", "bibliography-field-label", "種類"));
      kind = el(doc, "select", "bibliography-input");
      kind.name = "kind";
      for (const value of BIBLIOGRAPHY_KINDS) {
        const option = el(doc, "option", undefined, KIND_LABEL[value]);
        option.value = value;
        kind.append(option);
      }
      kind.value = input.manual.kind;
      wrap.append(kind);
      form.append(wrap);
    }
    const original = input.original ?? {};
    const title = field("title", "題名", input.fields.title, original.title);
    const authors = field("authors", "著者（1 行に 1 人）", input.fields.authors?.join("\n"), original.authors?.join("\n"), true);
    const publisher = field("publisher", "出版者", input.fields.publisher, original.publisher);
    const date = field("publishedDate", "発行年（例：2024、2024-05）", input.fields.publishedDate, original.publishedDate);
    const url = field("url", "URL（http・https）", input.fields.url, original.url);
    if (input.manual !== undefined) {
      const wrap = el(doc, "label", "bibliography-check");
      include = el(doc, "input");
      include.type = "checkbox";
      include.name = "include";
      include.checked = input.manual.include;
      wrap.append(include, doc.createTextNode(" 書き出しの参考文献に入れる"));
      form.append(wrap);
    }
    const error = el(doc, "p", "bibliography-error");
    error.setAttribute("role", "alert");
    const actions = el(doc, "div", "bibliography-actions");
    const save = el(doc, "button", "bibliography-save", "保存");
    save.type = "submit";
    actions.append(save);
    if (input.resettable === true) {
      const reset = el(doc, "button", "bibliography-reset", "Shelf の値に戻す");
      reset.type = "button";
      reset.addEventListener("click", () => done({ action: "reset" }));
      actions.append(reset);
    }
    if (input.manual?.removable === true) {
      const remove = el(doc, "button", "bibliography-remove", "この項目を消す");
      remove.type = "button";
      remove.addEventListener("click", () => done({ action: "remove" }));
      actions.append(remove);
    }
    const cancel = el(doc, "button", "bibliography-cancel", "キャンセル");
    cancel.type = "button";
    cancel.addEventListener("click", () => done(null));
    actions.append(cancel);
    form.append(error, actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const fields = {
        title: title.value,
        authors: authors.value.split(/\r?\n|、/u).map((value) => value.trim()).filter((value) => value.length > 0),
        publisher: publisher.value,
        publishedDate: date.value,
        url: url.value
      };
      if (url.value.trim().length > 0 && !/^https?:\/\/\S+$/u.test(url.value.trim())) { error.textContent = "URL は http:// か https:// で始めてください。"; url.focus(); return; }
      if (input.manual !== undefined && title.value.trim().length === 0 && url.value.trim().length === 0) { error.textContent = "題名か URL のどちらかを入れてください。"; title.focus(); return; }
      done({ action: "save", fields, ...(kind === null ? {} : { kind: kind.value as BibliographyKind }), ...(include === null ? {} : { include: include.checked }) });
    });
    form.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); }
    });
    dialog.append(form);
    return kind ?? title;
  });
}
