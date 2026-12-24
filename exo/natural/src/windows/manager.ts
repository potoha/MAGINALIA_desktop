/**
 * Main-window side of natural's child windows. It owns the window ids, hands each child page its session over
 * `window.__maginaliaExoHost.attach`, and keeps the positions. A child's content is made by host.ts (work windows)
 * or panel-host.ts (panel windows, ids "w1", ...) in the child. What goes back where is panel-windows.ts.
 */
import type { ExoProtocol, ExoServiceViewId, ExoServiceViewPresenter, ExoWindowBounds } from "@maginalia/exo-protocol";
import type { Place } from "./return-place";

/** What an attached child page gets. */
export interface WorkWindowSession {
  readonly kind: "work";
  readonly view: ExoServiceViewId;
  readonly exo: ExoProtocol;
  /** Runs once, when the window or the manager goes away (at once if it already has). */
  onDispose(dispose: () => void): void;
  /** The child page is going away. */
  dispose(): void;
  /** The content is in place: `open` resolves true. */
  mounted(): void;
  /** The content could not be made: the window is closed and `open` resolves false. */
  failed(): void;
  close(): void;
}
/** What a child page that shows panels gets. Every call is ignored once its window is gone. */
export interface PanelWindowSession extends Omit<WorkWindowSession, "kind" | "view"> {
  readonly kind: "panels";
  /** The panels in tab order and the one in front. A copy. */
  state(): { readonly panels: readonly string[]; readonly active: string };
  onDidChange(listener: () => void): void;
  /** The person moved tabs or chose one in the child. */
  arrange(panels: readonly string[], active: string): void;
  closePanel(panel: string): void;
  returnPanel(panel: string): void;
  returnWindow(): void;
}
export type ChildSession = WorkWindowSession | PanelWindowSession;

export interface PanelWindowRecord {
  readonly id: string;
  readonly panels: readonly string[];
  readonly active: string;
  readonly bounds?: ExoWindowBounds;
  readonly place: Place;
}

export interface PanelWindowSpec {
  /** Kept when it is free (a restored layout). */
  readonly id?: string;
  readonly panels: readonly string[];
  readonly active: string;
  readonly bounds?: ExoWindowBounds;
  readonly place: Place;
}

/** What a child, or a window that went away, asks of the main side (panel-windows.ts). */
export interface PanelWindowHandlers {
  returnWindow(id: string): void;
  returnPanel(id: string, panel: string): void;
  closePanel(id: string, panel: string): void;
  /** The window went away without the application asking: its panels have to go back. */
  lost(record: PanelWindowRecord, reason: "closed" | "failed"): void;
}

export interface ExoChildHost {
  attach(id: string, childWindow: Window): ChildSession | null;
}
export type ExoChildHostGlobal = { __maginaliaExoHost?: ExoChildHost };

export interface PanelWindows {
  records(): readonly PanelWindowRecord[];
  /** Opens a window; `handlers.lost` is called if it cannot be. Returns its id. */
  openPanels(spec: PanelWindowSpec): string;
  /** Changes what a window shows; one without panels is closed. */
  update(id: string, change: Partial<Pick<PanelWindowRecord, "panels" | "active" | "place">>): void;
  /** Closes a window without giving its panels back; returns what it held. */
  removePanels(id: string): PanelWindowRecord | null;
  focusPanels(id: string): void;
  setPanelHandlers(handlers: PanelWindowHandlers): void;
  onDidChangePanels(listener: () => void): () => void;
}

export interface WindowManager extends ExoServiceViewPresenter, PanelWindows {
  /**
   * The application asked everything to be written: it may be about to take the windows down itself (a switch of the
   * screen form), so a window that disappears now is left as it is.
   */
  expectTeardown(): void;
  dispose(): void;
}

export const ATTACH_TIMEOUT_MS = 10_000;
/** How long after its page went away a window without a closed notice is looked at. */
export const PAGE_GONE_MS = 500;
export const TEARDOWN_QUIET_MS = 15_000;
/** How long opening a work window again waits for the previous one to be reported gone. */
export const CLOSING_MS = 5_000;
/** App-wide (exo.storage), never part of a Project's layout. */
export const BOUNDS_KEY = "window-bounds";
/** Last bounds of a panel window, by the id of its first panel; the most recently used are kept. */
export const PANEL_BOUNDS_KEY = "panel-window-bounds";
export const MAX_PANEL_BOUNDS = 40;

const workId = (view: ExoServiceViewId): string => `work-${view}`;

function asBounds(value: unknown): ExoWindowBounds | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const usable = (part: unknown): part is number => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 100_000;
  return usable(x) && usable(y) && usable(width) && usable(height) && width > 0 && height > 0 ? { x, y, width, height } : null;
}

interface Entry {
  readonly id: string;
  /** null for a panel window. */
  readonly view: ExoServiceViewId | null;
  record: PanelWindowRecord | null;
  /** The bounds core reported last; a restored window's first report is core's correction, not a move. */
  reported: string | null;
  childWindow: Window | null;
  listeners: (() => void)[];
  readonly ready: Promise<boolean>;
  readonly settle: (mounted: boolean) => void;
  readonly disposers: (() => void)[];
  attached: boolean;
  mounted: boolean;
  gone: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export function createWindowManager(exo: ExoProtocol, global: ExoChildHostGlobal, timeoutMs: number = ATTACH_TIMEOUT_MS): WindowManager {
  const entries = new Map<string, Entry>();
  /** Ids whose window core has not reported gone yet: a new window must not take one. */
  const closing = new Set<string>();
  const closeWaiters = new Map<string, () => void>();
  const panelListeners = new Set<() => void>();
  let handlers: PanelWindowHandlers | null = null;
  const quietly = (action: Promise<unknown>): void => { void action.catch((error: unknown) => console.warn("natural: window", error)); };

  const storedBounds = (): Record<string, unknown> => {
    const stored = exo.storage.get(BOUNDS_KEY);
    return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
  };

  const storedPanelBounds = (): Record<string, unknown> => {
    const stored = exo.storage.get(PANEL_BOUNDS_KEY);
    return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
  };
  function rememberPanelBounds(panel: string, bounds: ExoWindowBounds): void {
    const rest = Object.entries(storedPanelBounds()).filter(([key]) => key !== panel);
    exo.storage.set(PANEL_BOUNDS_KEY, Object.fromEntries([...rest, [panel, bounds]].slice(-MAX_PANEL_BOUNDS)));
  }

  function remove(entry: Entry): void {
    if (entry.gone) return;
    entry.gone = true;
    clearTimeout(entry.timer);
    if (entries.get(entry.id) === entry) entries.delete(entry.id);
    unload(entry);
    entry.settle(false);
  }

  /** Lets go of what the child page made; it is not called again. */
  function unload(entry: Entry): void {
    entry.listeners = [];
    entry.childWindow = null;
    for (const dispose of entry.disposers.splice(0).reverse()) {
      try { dispose(); } catch (error: unknown) { console.warn("natural: window take down", error); }
    }
  }

  /** Drops the entry and closes a child that may have been made for it. */
  function discard(entry: Entry): void {
    if (entry.gone) return;
    remove(entry);
    closing.add(entry.id);
    quietly(exo.windows.close(entry.id));
  }

  /**
   * A work window has a fixed id. Opened while its previous window is still closing (a slow PC), core would only bring
   * the closing one forward, and nothing would be left once it is gone.
   */
  async function untilClosed(id: string): Promise<void> {
    await new Promise<void>((resolve) => {
      const earlier = closeWaiters.get(id);
      const done = (): void => { clearTimeout(timer); closeWaiters.delete(id); earlier?.(); resolve(); };
      // No notice comes for a window that was never made.
      const timer = setTimeout(() => { closing.delete(id); done(); }, CLOSING_MS);
      closeWaiters.set(id, done);
    });
  }

  const panelsChanged = (): void => { for (const listener of [...panelListeners]) listener(); };

  function notifyChild(entry: Entry): void {
    if (entry.childWindow === null || entry.childWindow.closed) return;
    for (const listener of [...entry.listeners]) {
      try { listener(); } catch (error: unknown) { console.warn("natural: window update", error); }
    }
  }

  /** A window that could not be opened: its panels are given back. */
  function fail(entry: Entry): void {
    if (entry.gone) return;
    const record = entry.record;
    discard(entry);
    if (record === null) return;
    handlers?.lost(record, "failed");
    panelsChanged();
  }

  function create(id: string, view: ExoServiceViewId | null, record: PanelWindowRecord | null, bounds: ExoWindowBounds | null): Entry {
    let settle: (mounted: boolean) => void = () => undefined;
    const ready = new Promise<boolean>((resolve) => { settle = resolve; });
    const entry: Entry = { id, view, record, reported: null, childWindow: null, listeners: [], ready, settle, disposers: [], attached: false, mounted: false, gone: false, timer: undefined };
    entries.set(id, entry);
    entry.timer = setTimeout(() => fail(entry), timeoutMs);
    exo.windows.open({ id, url: `exo/${exo.exoId}/window.html?w=${id}`, ...(bounds === null ? {} : { bounds }) })
      // Discarded while core was still opening it.
      .then(() => { if (entry.gone && !entries.has(id)) quietly(exo.windows.close(id)); })
      .catch((error: unknown) => {
        console.warn("natural: window could not be opened", error);
        fail(entry);
      });
    return entry;
  }

  const base = (entry: Entry): Omit<WorkWindowSession, "kind" | "view" | "dispose"> => ({
    exo,
    onDispose(dispose) {
      if (entry.gone) dispose();
      else entry.disposers.push(dispose);
    },
    mounted() {
      if (entry.gone) return;
      clearTimeout(entry.timer);
      entry.mounted = true;
      entry.settle(true);
    },
    failed: () => fail(entry),
    close: () => quietly(exo.windows.close(entry.id))
  });

  const session = (entry: Entry): ChildSession => {
    if (entry.view !== null) return { ...base(entry), kind: "work", view: entry.view, dispose: () => remove(entry) };
    const alive = (action: () => void): void => { if (!entry.gone) action(); };
    return {
      ...base(entry),
      kind: "panels",
      // The record stays: core says whether the person closed the window (the panels go back) or took it down.
      dispose: () => unload(entry),
      state: () => ({ panels: [...entry.record!.panels], active: entry.record!.active }),
      onDidChange(listener) { if (!entry.gone) entry.listeners.push(listener); },
      arrange: (panels, active) => alive(() => {
        const current = entry.record!.panels;
        if (panels.length !== current.length || !current.every((id) => panels.includes(id))) return;
        panelWindows.update(entry.id, { panels: [...panels], active });
      }),
      closePanel: (panel) => alive(() => handlers?.closePanel(entry.id, panel)),
      returnPanel: (panel) => alive(() => handlers?.returnPanel(entry.id, panel)),
      returnWindow: () => alive(() => handlers?.returnWindow(entry.id))
    };
  };

  const freeId = (preferred: string | undefined): string => {
    const free = (id: string): boolean => !entries.has(id) && !closing.has(id);
    if (preferred !== undefined && /^w[1-9]\d{0,3}$/u.test(preferred) && free(preferred)) return preferred;
    let number = 1;
    while (!free(`w${number}`)) number += 1;
    return `w${number}`;
  };
  const panelEntry = (id: string): Entry | undefined => {
    const entry = entries.get(id);
    return entry === undefined || entry.record === null ? undefined : entry;
  };

  const panelWindows: PanelWindows = {
    records: () => [...entries.values()].flatMap((entry) => entry.record ?? []),
    openPanels(spec) {
      const id = freeId(spec.id);
      // A layout's own bounds win; otherwise where this panel's window was the last time.
      const bounds = asBounds(spec.bounds) ?? asBounds(storedPanelBounds()[spec.panels[0]!]);
      const record: PanelWindowRecord = {
        id, panels: [...spec.panels], active: spec.panels.includes(spec.active) ? spec.active : spec.panels[0]!, place: spec.place,
        ...(bounds === null ? {} : { bounds })
      };
      create(id, null, record, bounds);
      panelsChanged();
      return id;
    },
    update(id, change) {
      const entry = panelEntry(id);
      if (entry === undefined) return;
      const next: PanelWindowRecord = { ...entry.record!, ...change };
      if (next.panels.length === 0) { panelWindows.removePanels(id); return; }
      const active = next.panels.includes(next.active) ? next.active : next.panels[0]!;
      const record = { ...next, active };
      if (JSON.stringify(record) === JSON.stringify(entry.record)) return;
      entry.record = record;
      notifyChild(entry);
      panelsChanged();
    },
    removePanels(id) {
      const entry = panelEntry(id);
      if (entry === undefined) return null;
      const record = entry.record;
      discard(entry);
      panelsChanged();
      return record;
    },
    focusPanels(id) {
      // A window still opening comes up in front by itself.
      if (panelEntry(id)?.mounted === true) quietly(exo.windows.focus(id));
    },
    setPanelHandlers(next) { handlers = next; },
    onDidChangePanels(listener) {
      panelListeners.add(listener);
      return () => { panelListeners.delete(listener); };
    }
  };

  const host: ExoChildHost = {
    attach(id, childWindow) {
      const entry = entries.get(id);
      if (entry === undefined || entry.attached) return null;
      entry.attached = true;
      entry.childWindow = childWindow;
      // Backstop for a window that disappears without core saying so.
      childWindow.addEventListener?.("pagehide", () => setTimeout(() => {
        if (!disposed && Date.now() >= quietUntil && childWindow.closed && entries.get(id) === entry) lose(entry);
      }, PAGE_GONE_MS));
      return session(entry);
    }
  };
  global.__maginaliaExoHost = host;

  let disposed = false;
  let quietUntil = 0;
  /** A window that went away without the manager asking: its panels go back. */
  function lose(entry: Entry): void {
    const record = entry.record;
    remove(entry);
    if (record === null) return;
    handlers?.lost(record, "closed");
    panelsChanged();
  }
  const offClose = exo.windows.onDidClose((id) => {
    // The notice for a window the manager closed itself.
    if (closing.delete(id)) {
      closeWaiters.get(id)?.();
      return;
    }
    const entry = entries.get(id);
    if (entry !== undefined) lose(entry);
  });
  const offBounds = exo.windows.onDidChangeBounds((id, bounds) => {
    if (id.startsWith("work-")) { exo.storage.set(BOUNDS_KEY, { ...storedBounds(), [id]: bounds }); return; }
    const entry = panelEntry(id);
    const usable = asBounds(bounds);
    if (entry === undefined || usable === null) return;
    const text = JSON.stringify(usable);
    const correction = entry.reported === null && entry.record!.bounds !== undefined;
    if (entry.reported === text) return;
    entry.reported = text;
    if (correction) return;
    entry.record = { ...entry.record!, bounds: usable };
    rememberPanelBounds(entry.record.panels[0]!, usable);
    panelsChanged();
  });

  return {
    ...panelWindows,
    async open(view) {
      if (closing.has(workId(view))) {
        await untilClosed(workId(view));
        if (disposed) return false;
      }
      const existing = entries.get(workId(view));
      const entry = existing ?? create(workId(view), view, null, asBounds(storedBounds()[workId(view)]));
      const ok = entry.mounted || await entry.ready;
      // A new window comes up in front by itself.
      if (ok && existing !== undefined) await exo.windows.focus(entry.id);
      return ok;
    },
    async close(view) {
      const entry = entries.get(workId(view));
      if (entry === undefined) return;
      remove(entry);
      closing.add(entry.id);
      await exo.windows.close(entry.id);
    },
    expectTeardown() { quietUntil = Date.now() + TEARDOWN_QUIET_MS; },
    dispose() {
      disposed = true;
      offClose();
      offBounds();
      handlers = null;
      panelListeners.clear();
      for (const entry of [...entries.values()]) discard(entry);
      if (global.__maginaliaExoHost === host) delete global.__maginaliaExoHost;
    }
  };
}
