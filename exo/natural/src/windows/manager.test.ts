import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExoProtocol } from "@maginalia/exo-protocol";
import { BOUNDS_KEY, CLOSING_MS, MAX_PANEL_BOUNDS, PANEL_BOUNDS_KEY, createWindowManager, type ExoChildHostGlobal } from "./manager";

function harness() {
  const store = new Map<string, unknown>();
  const events: { closed?: (id: string) => void; bounds?: (id: string, bounds: unknown) => void } = {};
  const windows = {
    supported: true,
    open: vi.fn(async (_request: unknown) => undefined),
    close: vi.fn(async (_id: string) => undefined),
    focus: vi.fn(async (_id: string) => undefined),
    onDidClose: (listener: (id: string) => void) => { events.closed = listener; return () => { delete events.closed; }; },
    onDidChangeBounds: (listener: (id: string, bounds: unknown) => void) => { events.bounds = listener; return () => { delete events.bounds; }; }
  };
  const exo = { exoId: "natural", windows, storage: { get: (key: string) => store.get(key), set: (key: string, value: unknown) => { store.set(key, value); return true; } } } as unknown as ExoProtocol;
  const global: ExoChildHostGlobal = {};
  const manager = createWindowManager(exo, global, 1000);
  const attach = (id: string) => global.__maginaliaExoHost!.attach(id, {} as Window);
  return { manager, windows, events, store, global, attach };
}

afterEach(() => { vi.useRealTimers(); });

// NWN-03, NWN-04, NWN-06: one work window per kind, its position and disposal.
describe("natural window manager", () => {
  it("opens one window per view, resolving once the child has mounted", async () => {
    const h = harness();
    const first = h.manager.open("settings");
    const second = h.manager.open("settings");
    expect(h.windows.open).toHaveBeenCalledExactlyOnceWith({ id: "work-settings", url: "exo/natural/window.html?w=work-settings" });
    const session = h.attach("work-settings")!;
    expect(session).toMatchObject({ kind: "work", view: "settings" });
    session.mounted();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(await h.manager.open("settings")).toBe(true);
    expect(h.windows.open).toHaveBeenCalledOnce();
    expect(h.windows.focus).toHaveBeenCalledWith("work-settings");
  });

  it("refuses unknown ids and a second attach", () => {
    const h = harness();
    expect(h.attach("work-mods")).toBeNull();
    void h.manager.open("mods");
    expect(h.attach("work-mods")).not.toBeNull();
    expect(h.attach("work-mods")).toBeNull();
  });

  it("closes the stray window and resolves false when the child never attaches, fails, or cannot be opened", async () => {
    vi.useFakeTimers();
    const h = harness();
    const late = h.manager.open("export");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await late).toBe(false);
    expect(h.windows.close).toHaveBeenCalledWith("work-export");

    const failing = h.manager.open("reviewer");
    h.attach("work-reviewer")!.failed();
    expect(await failing).toBe(false);

    h.windows.open.mockRejectedValueOnce(new Error("denied"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await h.manager.open("mods")).toBe(false);
    warn.mockRestore();
  });

  it("waits for a window that is still closing before it opens the same one again", async () => {
    const h = harness();
    const opened = h.manager.open("settings");
    h.attach("work-settings")!.mounted();
    await opened;
    await h.manager.close("settings");
    const again = h.manager.open("settings");
    await Promise.resolve();
    expect(h.windows.open).toHaveBeenCalledOnce();
    h.events.closed!("work-settings");
    await vi.waitFor(() => expect(h.windows.open).toHaveBeenCalledTimes(2));
    h.attach("work-settings")!.mounted();
    expect(await again).toBe(true);
  });

  it("opens again after a while when no closed notice comes", async () => {
    vi.useFakeTimers();
    const h = harness();
    const opened = h.manager.open("mods");
    h.attach("work-mods")!.failed();
    expect(await opened).toBe(false);
    const again = h.manager.open("mods");
    await vi.advanceTimersByTimeAsync(CLOSING_MS);
    expect(h.windows.open).toHaveBeenCalledTimes(2);
    h.attach("work-mods")!.mounted();
    expect(await again).toBe(true);
  });

  it("runs the disposers once when the person closes the window, and opens a new one next time", async () => {
    const h = harness();
    const opened = h.manager.open("mods");
    const session = h.attach("work-mods")!;
    const dispose = vi.fn();
    session.onDispose(dispose);
    session.mounted();
    await opened;
    h.events.closed!("work-mods");
    session.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    void h.manager.open("mods");
    expect(h.windows.open).toHaveBeenCalledTimes(2);
  });

  it("keeps positions app-wide and uses only usable ones", () => {
    const h = harness();
    h.events.bounds!("work-settings", { x: 1, y: 2, width: 700, height: 500 });
    h.events.bounds!("w1", { x: 1, y: 2, width: 300, height: 300 });
    expect(h.store.get(BOUNDS_KEY)).toEqual({ "work-settings": { x: 1, y: 2, width: 700, height: 500 } });
    void h.manager.open("settings");
    expect(h.windows.open).toHaveBeenLastCalledWith(expect.objectContaining({ bounds: { x: 1, y: 2, width: 700, height: 500 } }));
    h.store.set(BOUNDS_KEY, { "work-mods": { x: "1", y: 2, width: 700, height: 500 } });
    void h.manager.open("mods");
    expect(h.windows.open.mock.lastCall![0]).not.toHaveProperty("bounds");
  });

  it("opens a panel window where that panel's window was last, unless a layout says otherwise", () => {
    const h = harness();
    const spec = { panels: ["files"], active: "files", place: { frame: null, pane: null, index: 0 } };
    const first = h.manager.openPanels(spec);
    h.events.bounds!(first, { x: 5, y: 6, width: 400, height: 300 });
    h.manager.removePanels(first);
    h.manager.openPanels(spec);
    expect(h.windows.open).toHaveBeenLastCalledWith(expect.objectContaining({ bounds: { x: 5, y: 6, width: 400, height: 300 } }));
    h.manager.openPanels({ ...spec, bounds: { x: 9, y: 9, width: 500, height: 500 } });
    expect(h.windows.open).toHaveBeenLastCalledWith(expect.objectContaining({ bounds: { x: 9, y: 9, width: 500, height: 500 } }));
  });

  it("keeps a bounded number of panel positions", () => {
    const h = harness();
    for (let index = 0; index < MAX_PANEL_BOUNDS + 5; index += 1) {
      const id = h.manager.openPanels({ panels: [`p${index}`], active: `p${index}`, place: { frame: null, pane: null, index: 0 } });
      h.events.bounds!(id, { x: index, y: 0, width: 400, height: 300 });
      h.manager.removePanels(id);
    }
    const stored = h.store.get(PANEL_BOUNDS_KEY) as Record<string, unknown>;
    expect(Object.keys(stored)).toHaveLength(MAX_PANEL_BOUNDS);
    expect(stored).not.toHaveProperty("p0");
    expect(stored).toHaveProperty(`p${MAX_PANEL_BOUNDS + 4}`);
  });

  it("closes its windows and takes the handshake away on dispose", async () => {
    const h = harness();
    const pending = h.manager.open("export");
    h.manager.dispose();
    expect(await pending).toBe(false);
    expect(h.windows.close).toHaveBeenCalledWith("work-export");
    expect(h.global.__maginaliaExoHost).toBeUndefined();
    expect(h.events.closed).toBeUndefined();
  });
});

describe("a window whose page went away without a closed notice", () => {
  function panelWindow() {
    vi.useFakeTimers();
    const h = harness();
    const lost = vi.fn();
    h.manager.setPanelHandlers({ returnWindow: vi.fn(), returnPanel: vi.fn(), closePanel: vi.fn(), lost });
    h.manager.openPanels({ panels: ["library"], active: "library", place: { frame: null, pane: null, index: 0 } });
    let pagehide: () => void = () => undefined;
    const child = { closed: false, addEventListener: (_type: string, listener: () => void) => { pagehide = listener; } };
    h.global.__maginaliaExoHost!.attach("w1", child as unknown as Window)!.mounted();
    return { ...h, lost, child, leave: async () => { pagehide(); await vi.advanceTimersByTimeAsync(1000); } };
  }

  it("is treated as lost when it is closed", async () => {
    const h = panelWindow();
    await h.leave();
    expect(h.lost).not.toHaveBeenCalled();
    h.child.closed = true;
    await h.leave();
    expect(h.lost).toHaveBeenCalledOnce();
    expect(h.manager.records()).toEqual([]);
  });

  it("is left alone while the application is taking the windows down", async () => {
    const h = panelWindow();
    h.manager.expectTeardown();
    h.child.closed = true;
    await h.leave();
    expect(h.lost).not.toHaveBeenCalled();
  });
});
