/**
 * The list dialog of 「この引用を使っている文書を探す」 and 「Project の引用一覧」 (0.2.12, #46). Minimal on purpose
 * (UI/UX is renewed later): headings, one button per place, and a list of problems. Resolves with the picked
 * place, or null when closed. Keyboard: Tab / arrows between places, Enter opens, Escape closes.
 */
export interface CitationRow<T> { readonly label: string; readonly detail: string; readonly value: T }
export interface CitationSection<T> { readonly heading: string; readonly note?: string; readonly rows: readonly CitationRow<T>[] }
export interface CitationDialogContent<T> {
  readonly title: string;
  readonly summary: string;
  readonly sections: readonly CitationSection<T>[];
  readonly problems: readonly string[];
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function openCitationDialog<T>(doc: Document, content: CitationDialogContent<T>): Promise<T | null> {
  const dialog = el(doc, "dialog", "citation-uses-dialog");
  dialog.setAttribute("aria-labelledby", "citation-uses-title");
  const title = el(doc, "h2", "citation-uses-title", content.title);
  title.id = "citation-uses-title";
  const summary = el(doc, "p", "citation-uses-summary", content.summary);
  summary.setAttribute("role", "status");
  const body = el(doc, "div", "citation-uses-body");
  const buttons: HTMLButtonElement[] = [];
  let resolveResult: (value: T | null) => void = () => undefined;
  const result = new Promise<T | null>((resolve) => { resolveResult = resolve; });
  let picked: T | null = null;
  for (const section of content.sections) {
    const block = el(doc, "section", "citation-uses-section");
    block.append(el(doc, "h3", "citation-uses-heading", section.heading));
    if (section.note) block.append(el(doc, "p", "citation-uses-note", section.note));
    const list = el(doc, "ul", "citation-uses-list");
    for (const row of section.rows) {
      const item = el(doc, "li", "citation-uses-item");
      const button = el(doc, "button", "citation-uses-row");
      button.type = "button";
      button.append(el(doc, "span", "citation-uses-label", row.label), el(doc, "span", "citation-uses-detail", row.detail));
      button.addEventListener("click", () => { picked = row.value; dialog.close(); });
      buttons.push(button);
      item.append(button);
      list.append(item);
    }
    block.append(list);
    body.append(block);
  }
  if (content.problems.length > 0) {
    const block = el(doc, "section", "citation-uses-section citation-uses-problems");
    block.append(el(doc, "h3", "citation-uses-heading", "確かめられなかったこと"));
    const list = el(doc, "ul", "citation-uses-list");
    for (const problem of content.problems) list.append(el(doc, "li", "citation-uses-problem", problem));
    block.append(list);
    body.append(block);
  }
  const close = el(doc, "button", "citation-uses-close", "閉じる");
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  dialog.append(title, summary, body, close);
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]!.focus();
  });
  dialog.addEventListener("close", () => { dialog.remove(); resolveResult(picked); }, { once: true });
  doc.body.append(dialog);
  dialog.showModal();
  (buttons[0] ?? close).focus();
  return result;
}
