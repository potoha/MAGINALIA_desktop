/**
 * Core side of the exo native windows (exo protocol 1.3 `windows`): opens the exo's child page and lends a child
 * document core's styles, theme attributes and shortcuts. The window itself is main's (features/exo-windows).
 * Everything is injected, so this is unit-testable without a DOM.
 */
import type { ExoDisposer, ExoId, ExoWindowBounds, ExoWindows } from "@maginalia/exo-protocol";
import type { ExoWindowsPreloadApi } from "../features/exo-windows/shared/preload-api";
import { EXO_MAIN_WINDOW_ID, EXO_WINDOW_ID_PATTERN, exoWindowFrameName } from "../features/exo-windows/shared/ipc-contract";

export interface RendererExoWindowsDeps {
  readonly exoId: ExoId;
  readonly api: ExoWindowsPreloadApi;
  /** The main window (opens the children). */
  readonly view: Pick<Window, "open" | "getComputedStyle">;
  readonly document: Document;
  /** The application's global shortcut handler. */
  readonly onKeydown: (event: KeyboardEvent) => void;
  /** Listeners that must run before it (the shortcut recorder of the settings panel). */
  readonly attachKeyClaims?: (target: Window) => ExoDisposer;
  /** The key is the current binding of `maginalia.document.closeView`. */
  readonly isCloseChord: (event: KeyboardEvent) => boolean;
  readonly isPaletteOpen: () => boolean;
  readonly observe?: (target: Node, options: MutationObserverInit, callback: () => void) => ExoDisposer;
}

/** Adopted child windows of every exo host, for dialogs that belong to the window the person is in. */
const adopted = new Set<Window>();
/** Window id of each child this renderer opened, for core features that need main to act on that window. */
const childIds = new WeakMap<Window, string>();

export function exoChildIdOf(view: Window): string | null {
  return childIds.get(view) ?? null;
}

export function focusedExoChild(): Window | null {
  for (const child of adopted) {
    try {
      if (!child.closed && child.document.hasFocus()) return child;
    } catch {
      // gone
    }
  }
  return null;
}

const observeDom = (target: Node, options: MutationObserverInit, callback: () => void): ExoDisposer => {
  const observer = new MutationObserver(callback);
  observer.observe(target, options);
  return () => observer.disconnect();
};

const attempt = (action: () => void): void => {
  try { action(); } catch { /* the child window is gone */ }
};

const isStyleNode = (node: Element): boolean =>
  node.tagName === "STYLE" || (node.tagName === "LINK" && (node.getAttribute("rel") ?? "").toLowerCase() === "stylesheet");

/** Copies the main head's styles in front of the child's own, and keeps them in step. */
function mirrorStyles(source: Document, target: Document, observe: NonNullable<RendererExoWindowsDeps["observe"]>): ExoDisposer {
  const head = target.head;
  const marker = target.createElement("meta");
  marker.setAttribute("name", "maginalia-adopted-styles");
  head.insertBefore(marker, Array.from(head.children).find(isStyleNode) ?? null);
  const copies = new Map<Element, Element>();

  const update = (original: Element, copy: Element): void => {
    for (const name of original.getAttributeNames()) {
      // A link's href is taken resolved: the child page lives in another folder.
      const value = name === "href" ? (original as HTMLLinkElement).href : original.getAttribute(name)!;
      if (copy.getAttribute(name) !== value) copy.setAttribute(name, value);
    }
    if (original.tagName === "STYLE" && copy.textContent !== original.textContent) copy.textContent = original.textContent;
  };
  const sync = (): void => {
    const originals = Array.from(source.head.children).filter(isStyleNode);
    for (const [original, copy] of copies) {
      if (originals.includes(original)) continue;
      copy.remove();
      copies.delete(original);
    }
    let next: Element = marker;
    for (let index = originals.length - 1; index >= 0; index -= 1) {
      const original = originals[index]!;
      let copy = copies.get(original);
      if (copy === undefined) {
        copy = target.createElement(original.tagName.toLowerCase());
        copies.set(original, copy);
      }
      update(original, copy);
      // Moving a stylesheet reloads it, so only when the order is wrong.
      if (copy.parentNode !== head || copy.nextSibling !== next) head.insertBefore(copy, next);
      next = copy;
    }
  };

  sync();
  const stop = observe(source.head, { childList: true, characterData: true, subtree: true, attributes: true }, () => attempt(sync));
  return () => {
    stop();
    attempt(() => {
      for (const copy of copies.values()) copy.remove();
      marker.remove();
    });
    copies.clear();
  };
}

const isMirroredAttribute = (name: string): boolean =>
  name === "dir" || name === "class" || name === "style" || name.startsWith("data-");

/** Theme, scheme, size setting: everything core writes on `<html>`. `lang` is left as the child page has it. */
function mirrorRootAttributes(source: Document, target: Document, observe: NonNullable<RendererExoWindowsDeps["observe"]>): ExoDisposer {
  const from = source.documentElement;
  const to = target.documentElement;
  let copied: readonly string[] = [];
  const sync = (): void => {
    const names = from.getAttributeNames().filter(isMirroredAttribute);
    for (const name of copied) if (!names.includes(name)) to.removeAttribute(name);
    for (const name of names) {
      const value = from.getAttribute(name)!;
      if (to.getAttribute(name) !== value) to.setAttribute(name, value);
    }
    copied = names;
  };
  sync();
  return observe(from, { attributes: true }, () => attempt(sync));
}

export function createRendererExoWindows(deps: RendererExoWindowsDeps): ExoWindows {
  const { exoId, api } = deps;
  const observe = deps.observe ?? observeDom;
  const children = new Map<string, Window>();
  const opening = new Map<string, Promise<void>>();
  const closedListeners = new Set<(id: string) => void>();
  const boundsListeners = new Set<(id: string, bounds: ExoWindowBounds) => void>();
  const ownUrl = new RegExp(`^(?:\\./)?exo/${exoId}/window\\.html(?:\\?[^#]*)?$`, "u");

  api.onClosed((event) => {
    if (event.exoId !== exoId) return;
    children.delete(event.id);
    for (const listener of closedListeners) listener(event.id);
  });
  api.onBounds((event) => {
    if (event.exoId !== exoId) return;
    for (const listener of boundsListeners) listener(event.id, event.bounds);
  });

  async function openNow(id: string, url: string, bounds?: ExoWindowBounds): Promise<void> {
    const existing = children.get(id);
    if (existing !== undefined && !existing.closed) {
      await api.focus(id);
      return;
    }
    const backgroundColor = deps.view.getComputedStyle(deps.document.documentElement).getPropertyValue("--color-canvas").trim();
    const granted = await api.prepare({
      exoId,
      id,
      ...(bounds === undefined ? {} : { bounds }),
      ...(backgroundColor === "" ? {} : { backgroundColor })
    });
    if (granted.kind === "open") return;
    if (granted.kind !== "granted") throw new Error("ウィンドウを開けませんでした。");
    const child = deps.view.open(new URL(url, deps.document.baseURI).href, exoWindowFrameName(exoId, id));
    if (child === null) throw new Error("ウィンドウを開けませんでした。");
    children.set(id, child);
    childIds.set(child, id);
  }

  return {
    supported: true,
    open({ id, url, bounds }) {
      if (id === EXO_MAIN_WINDOW_ID || !EXO_WINDOW_ID_PATTERN.test(id) || !ownUrl.test(url)) {
        return Promise.reject(new Error(`exo ${exoId} cannot open this window: ${id} ${url}`));
      }
      const running = opening.get(id);
      if (running !== undefined) return running;
      const next = openNow(id, url, bounds).finally(() => { opening.delete(id); });
      opening.set(id, next);
      return next;
    },
    close: (id) => api.close(id),
    focus: (id) => api.focus(id),
    clampBounds: (bounds) => api.clamp(bounds),
    onDidClose(listener) {
      closedListeners.add(listener);
      return () => { closedListeners.delete(listener); };
    },
    onDidChangeBounds(listener) {
      boundsListeners.add(listener);
      return () => { boundsListeners.delete(listener); };
    },
    setTitleBar: (colors) => { void api.setTitleBar(colors); },
    adopt(doc, options) {
      const child = doc.defaultView;
      if (child === null) return () => undefined;
      const disposers: ExoDisposer[] = [
        mirrorStyles(deps.document, doc, observe),
        mirrorRootAttributes(deps.document, doc, observe)
      ];
      if (deps.attachKeyClaims !== undefined) disposers.push(deps.attachKeyClaims(child));

      // The child closes when the key is released, so auto-repeat cannot reach the main window and close a document.
      let closingKey: string | null = null;
      const onKeydown = (event: KeyboardEvent): void => {
        // A fresh press means the release was lost; a later keyup must not close the window.
        if (!event.repeat) closingKey = null;
        if (event.defaultPrevented || event.isComposing) return;
        // A plain Escape belongs to the child: it must not leave the main window's editor-only mode.
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return;
        if (deps.isCloseChord(event)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          // Inside a dialog the chord does nothing: the question has to be answered first.
          const target = event.target as { closest?: (selector: string) => unknown } | null;
          if (typeof target?.closest !== "function" || !target.closest("dialog")) closingKey = event.code;
          return;
        }
        const paletteWasOpen = deps.isPaletteOpen();
        deps.onKeydown(event);
        // The command may open the palette a tick later; it lives in the main window.
        if (!paletteWasOpen) setTimeout(() => { if (deps.isPaletteOpen()) void api.focus(EXO_MAIN_WINDOW_ID); }, 0);
      };
      const onKeyup = (event: KeyboardEvent): void => {
        if (closingKey === null || event.code !== closingKey) return;
        closingKey = null;
        options.close();
      };
      const onBlur = (): void => { closingKey = null; };
      child.addEventListener("blur", onBlur);
      child.addEventListener("keydown", onKeydown, { capture: true });
      child.addEventListener("keyup", onKeyup, { capture: true });
      adopted.add(child);

      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        adopted.delete(child);
        attempt(() => child.removeEventListener("blur", onBlur));
        attempt(() => child.removeEventListener("keydown", onKeydown, { capture: true }));
        attempt(() => child.removeEventListener("keyup", onKeyup, { capture: true }));
        for (const dispose of disposers) attempt(dispose);
      };
    }
  };
}
