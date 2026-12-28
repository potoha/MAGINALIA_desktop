/** Small DOM helpers. Every element is made in the document it is shown in (Spectrum's constructed stylesheets). */
import { iconElement } from "./icons";

export interface MenuEntry {
  readonly label: string;
  readonly run?: () => void;
  readonly disabled?: boolean;
  /** Name in icons.ts; always beside the label. */
  readonly icon?: string;
  /** The command `run` calls, for tests. */
  readonly command?: string;
  /** Shown with a check mark (the 表示 menu). */
  readonly checked?: boolean;
  /** Opens to the side (配置 in the 表示 menu); `run` is not used then. */
  readonly children?: readonly MenuEntry[];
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
    if (entry.command !== undefined) item.setAttribute("data-command", entry.command);
    if (entry.icon !== undefined) {
      const icon = iconElement(doc, entry.icon);
      icon.setAttribute("slot", "icon");
      item.append(icon);
    }
    if (entry.children !== undefined) {
      const submenu = doc.createElement("sp-menu");
      submenu.setAttribute("slot", "submenu");
      submenu.setAttribute("label", entry.label);
      submenu.append(...menuItems(doc, entry.children, after));
      item.append(submenu);
    } else {
      if (entry.disabled === true || entry.run === undefined) item.setAttribute("disabled", "");
      item.addEventListener("click", () => {
        if (entry.disabled === true) return;
        after?.();
        entry.run?.();
      });
    }
    return entry.divider === true ? [doc.createElement("sp-menu-divider"), item] : [item];
  });
}

/**
 * A worded drop-down (menu bar, 操作, ほか). The entries are made when the pointer or the focus first comes to it, and
 * again only after their text changed: the menu bar holds every function, and a menu nobody opens should cost nothing.
 */
export function actionMenu(doc: Document, label: string, className?: string): { element: HTMLElement; set(entries: readonly MenuEntry[]): void } {
  const element = doc.createElement("sp-action-menu");
  element.setAttribute("label", label);
  element.setAttribute("quiet", "");
  if (className !== undefined) element.className = className;
  const title = el(doc, "span", undefined, label);
  // Its own element: a narrow header leaves the mark out.
  title.append(el(doc, "span", "exo-natural-menu-caret", " ▾"));
  // "label-only" drops Spectrum's ••• icon: the menu is named in words.
  title.setAttribute("slot", "label-only");
  let signature = "";
  let current: readonly MenuEntry[] = [];
  let build: (() => void) | null = null;
  const ready = (): void => { build?.(); build = null; };
  for (const type of ["pointerenter", "pointerdown", "focusin", "keydown"]) element.addEventListener(type, ready, { capture: true });
  element.append(title);
  return {
    element,
    set(entries) {
      current = entries;
      const shape = (list: readonly MenuEntry[]): unknown => list.map((entry) => [entry.label, entry.disabled === true, entry.checked, entry.divider, entry.children === undefined ? null : shape(entry.children)]);
      const next = JSON.stringify(shape(entries));
      if (next === signature) return;
      signature = next;
      // Run through `current` so a rebuilt handler is never stale.
      const stable = (list: readonly MenuEntry[], latest: () => readonly MenuEntry[] | undefined, nested = false): MenuEntry[] => list.map((entry, index) => ({
        ...entry,
        ...(entry.run === undefined ? {} : { run: () => {
          // Spectrum closes the menu itself only for a choice in its first level.
          if (nested) (element as HTMLElement & { open: boolean }).open = false;
          latest()?.[index]?.run?.();
        } }),
        ...(entry.children === undefined ? {} : { children: stable(entry.children, () => latest()?.[index]?.children, true) })
      }));
      build = () => { element.replaceChildren(title, ...menuItems(doc, stable(entries, () => current))); };
      if ((element as HTMLElement & { open?: boolean }).open === true) ready();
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
  // Escape goes back to where the person was: the button, or the manuscript when the mouse opened it.
  const before = doc.activeElement as HTMLElement | null;
  const escape = (event: KeyboardEvent): void => { if (event.key === "Escape") { event.preventDefault(); close(); before?.focus?.({ preventScroll: true }); } };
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
