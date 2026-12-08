/**
 * 「Project の文書の一部を挿入」dialog (0.2.10, #71 B). Minimal on purpose. The writer picks a Project document,
 * reads it in a read-only, scrollable area, selects one continuous range (mouse or Shift+arrows) and inserts it.
 * The dialog never edits either document; it resolves with the text to copy, or null when cancelled.
 */
import { bodyStart, checkExcerpt } from "../shared/excerpt";

export interface ExcerptSource { readonly target: string; readonly label: string }
export type ExcerptReader = (target: string) => Promise<{ readonly kind: "ok"; readonly text: string } | { readonly kind: "error"; readonly message: string }>;

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export interface ExcerptDialogResult { readonly target: string; readonly text: string }

export function openExcerptDialog(doc: Document, sources: readonly ExcerptSource[], read: ExcerptReader): Promise<ExcerptDialogResult | null> {
  const dialog = el(doc, "dialog", "project-excerpt-dialog");
  dialog.setAttribute("aria-labelledby", "project-excerpt-title");
  const title = el(doc, "h2", "project-excerpt-title", "Project の文書の一部を挿入");
  title.id = "project-excerpt-title";
  const help = el(doc, "p", "project-excerpt-help", "文書を選び、下の欄で写したい範囲を選んで「挿入」を押します。写した文は固定で、元の文書を直しても変わりません。");
  const pickLabel = el(doc, "label", "project-excerpt-label", "元の文書");
  const pick = el(doc, "select", "project-excerpt-source-picker");
  pick.id = "project-excerpt-source-picker";
  pickLabel.htmlFor = pick.id;
  const placeholder = el(doc, "option", undefined, "（選んでください）");
  placeholder.value = "";
  pick.append(placeholder);
  for (const source of sources) {
    const option = el(doc, "option", undefined, source.label);
    option.value = source.target;
    pick.append(option);
  }
  const textLabel = el(doc, "label", "project-excerpt-label", "文書の中身（編集はできません）");
  const text = el(doc, "textarea", "project-excerpt-text");
  text.id = "project-excerpt-text";
  text.readOnly = true;
  text.rows = 14;
  textLabel.htmlFor = text.id;
  const modes = el(doc, "fieldset", "project-excerpt-modes");
  const legend = el(doc, "legend", undefined, "挿入のしかた");
  const staticLabel = el(doc, "label", "project-excerpt-mode");
  const staticRadio = el(doc, "input");
  staticRadio.type = "radio";
  staticRadio.name = "project-excerpt-mode";
  staticRadio.value = "static";
  staticRadio.checked = true;
  staticLabel.append(staticRadio, doc.createTextNode(" 固定（Static）：選んだ文をそのまま写す"));
  const syncLabel = el(doc, "label", "project-excerpt-mode");
  const syncRadio = el(doc, "input");
  syncRadio.type = "radio";
  syncRadio.name = "project-excerpt-mode";
  syncRadio.value = "synced";
  syncRadio.disabled = true;
  syncLabel.append(syncRadio, doc.createTextNode(" 部分同期：まだ使えません（同期ブロックの印が文書全体しか指せないため。印の変更を設計中）"));
  modes.append(legend, staticLabel, syncLabel);
  const previewLabel = el(doc, "p", "project-excerpt-label", "挿入される文");
  const preview = el(doc, "blockquote", "project-excerpt-preview");
  const error = el(doc, "p", "project-excerpt-error");
  error.setAttribute("role", "alert");
  const actions = el(doc, "div", "project-excerpt-actions");
  const cancel = el(doc, "button", "project-excerpt-button", "キャンセル");
  cancel.type = "button";
  const submit = el(doc, "button", "project-excerpt-button project-excerpt-submit", "挿入");
  submit.type = "button";
  submit.disabled = true;
  actions.append(cancel, submit);
  dialog.append(title, help, pickLabel, pick, textLabel, text, modes, previewLabel, preview, error, actions);
  doc.body.append(dialog);

  let loaded: { readonly target: string; readonly text: string } | null = null;
  let loadGeneration = 0;
  const current = (): ReturnType<typeof checkExcerpt> | null => loaded === null ? null : checkExcerpt(loaded.text, { start: text.selectionStart, end: text.selectionEnd });
  const refresh = (): void => {
    const check = current();
    if (check === null) { preview.textContent = ""; submit.disabled = true; return; }
    if (check.kind === "ok") { preview.textContent = check.text; error.textContent = ""; submit.disabled = false; }
    else { preview.textContent = ""; submit.disabled = true; if (text.selectionStart !== text.selectionEnd) error.textContent = check.message; }
  };
  pick.addEventListener("change", () => {
    const target = pick.value;
    loaded = null;
    text.value = "";
    refresh();
    if (target === "") return;
    const generation = ++loadGeneration;
    error.textContent = "読み込み中…";
    void read(target).then((result) => {
      if (generation !== loadGeneration) return;
      if (result.kind === "error") { error.textContent = result.message; return; }
      loaded = { target, text: result.text };
      text.value = result.text;
      const start = bodyStart(result.text);
      text.setSelectionRange(start, start);
      error.textContent = "";
      refresh();
    }, () => { if (generation === loadGeneration) error.textContent = "文書を読めませんでした。"; });
  });
  for (const type of ["select", "keyup", "mouseup"]) text.addEventListener(type, refresh);
  doc.addEventListener("selectionchange", refresh);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ExcerptDialogResult | null): void => {
      if (settled) return;
      settled = true;
      doc.removeEventListener("selectionchange", refresh);
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const trySubmit = (): void => {
      const check = current();
      if (loaded === null || check === null) { error.textContent = "元の文書を選んでください。"; pick.focus(); return; }
      if (check.kind === "invalid") { error.textContent = check.message; text.focus(); return; }
      finish({ target: loaded.target, text: check.text });
    };
    cancel.addEventListener("click", () => finish(null));
    submit.addEventListener("click", trySubmit);
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); trySubmit(); }
    });
    dialog.showModal();
    pick.focus();
  });
}
