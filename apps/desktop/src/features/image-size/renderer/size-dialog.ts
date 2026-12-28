/** 「画像の大きさ」dialog (EDT-14). Mouse first: one button per common size; a number field for anything else. */
import { MEDIA_SIZE_PRESETS, type MediaSize } from "../shared/media-size";

export type SizeDialogResult = { readonly size: MediaSize | null } | null;

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function openImageSizeDialog(doc: Document, imageName: string, current: MediaSize | null): Promise<SizeDialogResult> {
  const dialog = el(doc, "dialog", "insertion-dialog image-size-dialog");
  dialog.setAttribute("aria-labelledby", "image-size-dialog-title");
  const title = el(doc, "h2", "insertion-dialog-title", "画像の大きさ");
  title.id = "image-size-dialog-title";
  const lead = el(doc, "p", "insertion-dialog-preview", `${imageName}：行の長さ（本文の幅）に対する割合で決めます。`);
  const presets = el(doc, "div", "insertion-dialog-actions image-size-presets");
  const form = el(doc, "form", "insertion-dialog-form");
  form.method = "dialog";
  const label = el(doc, "label", "insertion-dialog-field");
  label.htmlFor = "image-size-dialog-percent";
  label.append(el(doc, "span", undefined, "数値で指定（1〜100%）"));
  const input = el(doc, "input");
  input.id = "image-size-dialog-percent";
  input.type = "number"; input.min = "1"; input.max = "100"; input.step = "1"; input.inputMode = "numeric";
  input.value = current?.kind === "percent" ? String(current.value) : "";
  const error = el(doc, "p", "insertion-dialog-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const actions = el(doc, "div", "insertion-dialog-actions");
  const ok = el(doc, "button", "insertion-dialog-button insertion-dialog-ok", "この大きさにする"); ok.type = "submit";
  const cancel = el(doc, "button", "insertion-dialog-button", "キャンセル"); cancel.type = "button";
  actions.append(ok, cancel);
  form.append(label, input, error, actions);
  dialog.append(title, lead, presets, form);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: SizeDialogResult): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    for (const value of MEDIA_SIZE_PRESETS) {
      const button = el(doc, "button", "insertion-dialog-button", value === 100 ? "100%（行の幅いっぱい）" : `${value}%`);
      button.type = "button";
      button.dataset.sizePercent = String(value);
      if (current?.kind === "percent" && current.value === value) button.setAttribute("aria-pressed", "true");
      button.addEventListener("click", () => finish({ size: { kind: "percent", value } }));
      presets.append(button);
    }
    const original = el(doc, "button", "insertion-dialog-button", "元の大きさ（指定を外す）");
    original.type = "button";
    original.dataset.sizePercent = "none";
    original.addEventListener("click", () => finish({ size: null }));
    presets.append(original);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        error.textContent = "1 から 100 までの整数で入れてください。";
        error.hidden = false;
        return;
      }
      finish({ size: { kind: "percent", value } });
    });
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    doc.body.append(dialog);
    dialog.showModal();
    (presets.querySelector<HTMLButtonElement>("[aria-pressed=true]") ?? presets.querySelector<HTMLButtonElement>("button"))?.focus();
  });
}
