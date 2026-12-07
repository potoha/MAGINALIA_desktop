/**
 * Central tab host (U5, plan A). This is the only file of the settings-panel
 * module that knows how the central pane's tab strip is built. It hides that
 * knowledge behind the `CentralTabHost` interface so the 0.3.0 refactor can
 * replace the DOM implementation with a real extension point without touching
 * the settings host (boundary-tested in settings-tab-host.test.ts).
 *
 * Plan A means: no existing file is changed. The DOM implementation inserts its
 * own tab into `#document-tabs` and its own panel into `.editor-area`, then
 * follows the existing `renderDocumentTabs`, which rebuilds the strip with
 * `replaceChildren()` on every session change (renderer/main.ts:2702-2778).
 *
 * Existing DOM contract that is mirrored (renderer/main.ts:2708-2776):
 *   nav#document-tabs[role=tablist] > div.document-tab[role=presentation]
 *     > button.document-tab-label[role=tab][aria-selected] + button.document-tab-close
 * The existing strip has no roving tabindex and no arrow-key handling; native
 * button focus and activation are the whole keyboard contract, and so they are here.
 *
 * Reviewer is NOT handled here: it is a native WebContentsView laid over the
 * slot bounds by the main process (renderer/main.ts:824-840), which a DOM class
 * cannot hide. See `dismissServiceView` in settings-tab-host.ts.
 */

export interface CentralTabSpec {
  /** Lowercase id; derives `#<id>-panel-host`, `[data-<id>-panel-tab]` and `.editor-area[data-<id>-open]`. */
  readonly id: string;
  readonly label: string;
  readonly closeLabel: string;
  readonly panel: HTMLElement;
}

export interface CentralTabCallbacks {
  /** The tab became (un)selected by something other than a direct select() call, or by select() itself. */
  onSelectedChange(selected: boolean): void;
  /** The tab's close button was pressed. The owner decides what closing means. */
  onCloseRequested(): void;
}

export interface CentralTabSelectOptions {
  /** Explicit element to return focus to when the tab is removed while selected. */
  readonly returnFocusTo?: HTMLElement | null;
}

export interface CentralTabHandle {
  isSelected(): boolean;
  select(options?: CentralTabSelectOptions): void;
  focusTab(): void;
  /** Removes the tab and its panel. Focus returns to the previous element or document tab only when asked to and when focus was inside the removed tab or panel (selected or not). */
  remove(options?: { readonly restoreFocus?: boolean }): void;
}

export interface CentralTabHost {
  /** 0.2.1 supports one extra tab at a time; a second addTab() throws. */
  addTab(spec: CentralTabSpec, callbacks: CentralTabCallbacks): CentralTabHandle;
  dispose(): void;
}

export interface TabStripObserver {
  observe(target: HTMLElement, options: MutationObserverInit): void;
  disconnect(): void;
}
export type TabStripObserverFactory = (callback: () => void) => TabStripObserver;

export interface DomCentralTabHostOptions {
  readonly document: Document;
  /** Defaults to `#document-tabs`. */
  readonly tabStrip?: HTMLElement;
  /** Defaults to the strip's parent, which must be `.editor-area`. */
  readonly editorArea?: HTMLElement;
  /** Defaults to the platform MutationObserver. Tests inject a fake. */
  readonly createObserver?: TabStripObserverFactory;
  /** Last-resort focus target when neither the previous element nor any document tab can take focus. */
  readonly fallbackFocus?: () => HTMLElement | null;
}

const TAB_ID_PATTERN = /^[a-z][a-z0-9-]*$/u;

/** Injected CSS. Exported so tests can pin the rules that jsdom-less tests cannot render. */
export function buildCentralTabCss(id: string): string {
  const open = `.editor-area[data-${id}-open]`;
  return [
    `#${id}-panel-host { flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; background: var(--color-surface, #fffdf8); }`,
    `#${id}-panel-host[hidden] { display: none; }`,
    // Reviewer's #central-service-view is intentionally absent: hiding its DOM would leave its native view on screen.
    `${open} > #editor, ${open} > #markdown-preview, ${open} > #editor-utility-bar, ${open} > #document-presentation-controls { display: none !important; }`,
    // While the panel is selected the active document tab must not look selected (same colours as .document-tab).
    `${open} .document-tab.active:not([data-${id}-panel-tab]):not(.drag-over) { background: #e5dfd5; box-shadow: none; }`
  ].join("\n");
}

function defaultObserverFactory(callback: () => void): TabStripObserver {
  const Ctor = globalThis.MutationObserver;
  if (typeof Ctor !== "function") throw new Error("MutationObserver is unavailable; pass createObserver.");
  return new Ctor(() => callback());
}

interface ReturnTarget {
  readonly element: HTMLElement | null;
  readonly docViewId: string | null;
}

export function createDomCentralTabHost(options: DomCentralTabHostOptions): CentralTabHost {
  const doc = options.document;
  const foundStrip = options.tabStrip ?? doc.getElementById("document-tabs");
  if (foundStrip === null || foundStrip === undefined) throw new Error("#document-tabs was not found.");
  const foundArea = options.editorArea ?? foundStrip.parentElement;
  if (foundArea === null || foundArea === undefined || !foundArea.classList.contains("editor-area")) {
    throw new Error(".editor-area was not found.");
  }
  // Re-declared with the declared type: narrowing of a const is not carried into hoisted function declarations.
  const strip: HTMLElement = foundStrip;
  const editorArea: HTMLElement = foundArea;
  const createObserver = options.createObserver ?? defaultObserverFactory;
  let current: CentralTabHandle | null = null;
  let disposed = false;

  function mountTab(spec: CentralTabSpec, callbacks: CentralTabCallbacks, release: () => void): CentralTabHandle {
    if (!TAB_ID_PATTERN.test(spec.id)) throw new Error(`Invalid central tab id: ${spec.id}`);
    const openAttribute = `data-${spec.id}-open`;
    const panelHostId = `${spec.id}-panel-host`;
    const tabId = `${spec.id}-panel-tab`;

    const tab = doc.createElement("div");
    tab.className = "document-tab";
    tab.setAttribute(`data-${spec.id}-panel-tab`, "");
    tab.setAttribute("role", "presentation");

    const label = doc.createElement("button");
    label.type = "button";
    label.className = "document-tab-label";
    label.id = tabId;
    label.setAttribute("role", "tab");
    label.setAttribute("aria-selected", "false");
    label.setAttribute("aria-controls", panelHostId);
    label.textContent = spec.label;

    const close = doc.createElement("button");
    close.type = "button";
    close.className = "document-tab-close";
    close.setAttribute("aria-label", spec.closeLabel);
    close.textContent = "×";
    tab.append(label, close);

    const panelHost = doc.createElement("section");
    panelHost.id = panelHostId;
    panelHost.setAttribute("role", "tabpanel");
    panelHost.setAttribute("aria-labelledby", tabId);
    panelHost.hidden = true;
    panelHost.append(spec.panel);

    const style = doc.createElement("style");
    style.id = `${spec.id}-panel-host-style`;
    style.textContent = buildCentralTabCss(spec.id);

    let selected = false;
    let removed = false;
    let labelFocused = false;
    let lastActiveKey: string | null = null;
    let returnTarget: ReturnTarget = { element: null, docViewId: null };

    function documentTabs(): HTMLElement[] {
      return (Array.from(strip.children) as HTMLElement[]).filter((child) => child !== tab);
    }

    /** Key of the document tab the existing renderer marks `.active`; never masked, so it stays accurate while the panel is selected. */
    function activeDocumentKey(): string | null {
      for (const child of documentTabs()) {
        if (!child.classList.contains("active")) continue;
        return child.dataset.documentViewId ?? child.dataset.documentTab ?? child.textContent ?? "";
      }
      return null;
    }

    function documentLabel(child: HTMLElement): HTMLElement | undefined {
      return (Array.from(child.children) as HTMLElement[]).find((candidate) => candidate.classList.contains("document-tab-label"));
    }

    function isOwned(element: Element | null): boolean {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        if (node === tab || node === panelHost) return true;
      }
      return false;
    }

    function isBlankFocus(): boolean {
      const active = doc.activeElement;
      return active === null || active === doc.body;
    }

    /** Idempotent view of `selected`. It only writes attributes, so the childList observer never sees it. */
    function apply(): void {
      tab.classList.toggle("active", selected);
      label.setAttribute("aria-selected", String(selected));
      panelHost.hidden = !selected;
      if (selected) editorArea.setAttribute(openAttribute, "true");
      else editorArea.removeAttribute(openAttribute);
      for (const child of documentTabs()) {
        documentLabel(child)?.setAttribute("aria-selected", String(!selected && child.classList.contains("active")));
      }
    }

    function deselect(): void {
      if (!selected) return;
      selected = false;
      apply();
      callbacks.onSelectedChange(false);
    }

    /** Runs after the existing renderer rebuilt the strip (a microtask, so before the next paint). */
    function reconcile(): void {
      if (removed) return;
      const key = activeDocumentKey();
      // A different document became active (opened from the explorer, Ctrl+Tab, active tab closed...): show it.
      // Losing the last document (key === null) leaves nothing to show, so the panel stays in front.
      const deselected = selected && key !== null && key !== lastActiveKey;
      if (deselected) selected = false;
      lastActiveKey = key;
      if (tab.parentElement !== strip) strip.append(tab);
      if (panelHost.parentElement !== editorArea) editorArea.append(panelHost);
      // renderDocumentTabs hides the strip when no document is open (main.ts:2778); the settings tab must stay reachable.
      strip.hidden = false;
      // Removing the focused node drops focus to the body; give it back when it was ours.
      if (labelFocused && isBlankFocus()) label.focus();
      apply();
      // Notify last, so the owner never observes a half-reconciled strip.
      if (deselected) callbacks.onSelectedChange(false);
    }

    function findDocumentLabel(predicate: (child: HTMLElement) => boolean): HTMLElement | null {
      const child = documentTabs().find(predicate);
      return child === undefined ? null : documentLabel(child) ?? null;
    }

    function restoreFocus(target: ReturnTarget): void {
      const attempts: Array<() => HTMLElement | null> = [
        () => (target.element !== null && target.element.isConnected && !isOwned(target.element) ? target.element : null),
        () => (target.docViewId === null ? null : findDocumentLabel((child) => (child.dataset.documentViewId ?? child.dataset.documentTab) === target.docViewId)),
        () => findDocumentLabel((child) => child.classList.contains("active")),
        () => options.fallbackFocus?.() ?? null
      ];
      for (const attempt of attempts) {
        const element = attempt();
        if (element === null) continue;
        element.focus();
        if (doc.activeElement === element) return;
      }
    }

    function onStripClick(event: Event): void {
      if (!selected) return;
      let node = event.target as Element | null;
      while (node !== null && node !== strip && !node.classList.contains("document-tab-label")) node = node.parentElement;
      if (node !== null && node !== strip && node !== label) deselect();
    }

    function onDocumentFocusIn(event: Event): void {
      if (event.target !== label) labelFocused = false;
    }

    function select(selectOptions?: CentralTabSelectOptions): void {
      if (removed || selected) return;
      const explicit = selectOptions?.returnFocusTo;
      const candidate = explicit !== undefined ? explicit : (doc.activeElement as HTMLElement | null);
      returnTarget = {
        element: candidate !== null && candidate !== doc.body && !isOwned(candidate) ? candidate : null,
        docViewId: activeDocumentKey()
      };
      selected = true;
      lastActiveKey = activeDocumentKey();
      apply();
      callbacks.onSelectedChange(true);
    }

    label.addEventListener("click", () => select());
    label.addEventListener("focus", () => { labelFocused = true; });
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      callbacks.onCloseRequested();
    });
    strip.addEventListener("click", onStripClick);
    doc.addEventListener("focusin", onDocumentFocusIn);

    (doc.head ?? doc.documentElement).append(style);
    strip.append(tab);
    editorArea.append(panelHost);
    strip.hidden = false;
    lastActiveKey = activeDocumentKey();
    const observer = createObserver(reconcile);
    observer.observe(strip, { childList: true });
    apply();

    return {
      isSelected: () => selected,
      select,
      focusTab(): void {
        if (!removed) label.focus();
      },
      remove(removeOptions): void {
        if (removed) return;
        removed = true;
        observer.disconnect();
        strip.removeEventListener("click", onStripClick);
        doc.removeEventListener("focusin", onDocumentFocusIn);
        // Decided before the nodes go away: removing the focused node drops focus to the body.
        const hadFocus = isOwned(doc.activeElement);
        const wasSelected = selected;
        selected = false;
        tab.remove();
        panelHost.remove();
        style.remove();
        editorArea.removeAttribute(openAttribute);
        strip.hidden = strip.children.length === 0;
        for (const child of documentTabs()) {
          documentLabel(child)?.setAttribute("aria-selected", String(child.classList.contains("active")));
        }
        release();
        if (hadFocus && removeOptions?.restoreFocus === true) {
          // An unselected tab's remembered document is stale (another one is in front now): use the current active tab.
          restoreFocus(wasSelected ? returnTarget : { element: returnTarget.element, docViewId: null });
        }
      }
    };
  }

  return {
    addTab(spec, callbacks): CentralTabHandle {
      if (disposed) throw new Error("Central tab host is disposed.");
      if (current !== null) throw new Error("Only one extra central tab is supported.");
      const handle = mountTab(spec, callbacks, () => { current = null; });
      current = handle;
      return handle;
    },
    dispose(): void {
      disposed = true;
      current?.remove({ restoreFocus: false });
    }
  };
}
