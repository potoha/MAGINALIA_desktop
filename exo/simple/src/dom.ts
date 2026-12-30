export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className !== undefined) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function button(doc: Document, label: string, press: () => void, className = "exo-simple-button"): HTMLButtonElement {
  const element = el(doc, "button", className, label);
  element.type = "button";
  element.addEventListener("click", press);
  return element;
}

/** Replaces the children and gives the focus back to the element with the same `data-key`. */
export function redraw(host: HTMLElement, children: readonly HTMLElement[]): void {
  const focused = host.ownerDocument.activeElement;
  const key = focused instanceof HTMLElement && host.contains(focused) ? focused.dataset.key : undefined;
  host.replaceChildren(...children);
  if (key === undefined) return;
  for (const candidate of host.querySelectorAll<HTMLElement>("[data-key]")) {
    if (candidate.dataset.key === key) { candidate.focus(); return; }
  }
}
