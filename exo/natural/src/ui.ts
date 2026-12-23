/** Small DOM helpers. Every element is made in the document it is shown in (Spectrum's constructed stylesheets). */
export interface MenuEntry {
  readonly label: string;
  readonly run?: () => void;
  readonly disabled?: boolean;
  /** Shown with a check mark (the 表示 menu). */
  readonly checked?: boolean;
  /** A line before this entry. */
  readonly divider?: boolean;
}

export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className !== undefined) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function button(doc: Document, label: string, run: () => void, options: { title?: string; className?: string; tag?: string } = {}): HTMLElement {
  const element = doc.createElement(options.tag ?? "sp-action-button");
  if (options.className !== undefined) element.className = options.className;
  element.textContent = label;
  if (options.title !== undefined) {
    element.setAttribute("title", options.title);
    element.setAttribute("aria-label", options.title);
  }
  element.addEventListener("click", run);
  return element;
}

export function menuItems(doc: Document, entries: readonly MenuEntry[], after?: () => void): HTMLElement[] {
  return entries.flatMap((entry) => {
    const item = doc.createElement("sp-menu-item");
    item.textContent = entry.checked === undefined ? entry.label : `${entry.checked ? "✓" : "　"} ${entry.label}`;
    if (entry.disabled === true || entry.run === undefined) item.setAttribute("disabled", "");
    item.addEventListener("click", () => {
      if (entry.disabled === true) return;
      after?.();
      entry.run?.();
    });
    return entry.divider === true ? [doc.createElement("sp-menu-divider"), item] : [item];
  });
}

/** A worded drop-down (menu bar, 操作, ほか). The entries are rebuilt only when their text changes. */
export function actionMenu(doc: Document, label: string, className?: string): { element: HTMLElement; set(entries: readonly MenuEntry[]): void } {
  const element = doc.createElement("sp-action-menu");
  element.setAttribute("label", label);
  element.setAttribute("quiet", "");
  if (className !== undefined) element.className = className;
  const title = el(doc, "span", undefined, `${label} ▾`);
  // "label-only" drops Spectrum's ••• icon: the menu is named in words.
  title.setAttribute("slot", "label-only");
  let signature = "";
  let current: readonly MenuEntry[] = [];
  element.append(title);
  return {
    element,
    set(entries) {
      current = entries;
      const next = JSON.stringify(entries.map((entry) => [entry.label, entry.disabled === true, entry.checked, entry.divider]));
      if (next === signature) return;
      signature = next;
      // Run through `current` so a rebuilt handler is never stale.
      const stable = entries.map((entry, index) => ({ ...entry, ...(entry.run === undefined ? {} : { run: () => current[index]?.run?.() }) }));
      element.replaceChildren(title, ...menuItems(doc, stable));
    }
  };
}

/** A menu at a point (right click, pickers). Closes on a choice, Escape or a click elsewhere. */
export function popupMenu(doc: Document, host: HTMLElement, x: number, y: number, label: string, entries: readonly MenuEntry[]): () => void {
  host.querySelector(":scope > .exo-natural-popup")?.remove();
  const popup = el(doc, "div", "exo-natural-popup");
  const menu = doc.createElement("sp-menu");
  menu.setAttribute("label", label);
  const close = (): void => {
    popup.remove();
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", escape, true);
  };
  const outside = (event: Event): void => { if (!event.composedPath().includes(popup)) close(); };
  const escape = (event: KeyboardEvent): void => { if (event.key === "Escape") { event.preventDefault(); close(); } };
  menu.append(...menuItems(doc, entries, close));
  popup.append(menu);
  host.append(popup);
  const view = doc.defaultView!;
  const place = (): void => {
    const rect = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(x, view.innerWidth - rect.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(y, view.innerHeight - rect.height - 8))}px`;
  };
  place();
  // The items are custom elements that size themselves a frame later.
  view.requestAnimationFrame(() => view.requestAnimationFrame(place));
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("keydown", escape, true);
  queueMicrotask(() => (menu as HTMLElement).focus());
  return close;
}
