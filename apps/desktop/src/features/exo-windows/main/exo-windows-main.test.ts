import { afterEach, describe, expect, it, vi } from "vitest";
import { EXO_WINDOWS_BOUNDS_CHANNEL, EXO_WINDOWS_CLOSED_CHANNEL, EXO_WINDOWS_PREPARE_CHANNEL, EXO_WINDOWS_RESTART_CHANNEL } from "../shared/ipc-contract";
import { createExoWindows, type ExoChildWindow, type ExoMainWindow } from "./exo-windows-main";

const documentUrl = "file:///C:/app/%E6%9C%AC/dist/renderer/index.html";
const childUrl = "file:///C:/app/%E6%9C%AC/dist/renderer/exo/natural/window.html";
const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

type Listener = (...args: any[]) => void;
function emitter() {
  const listeners = new Map<string, Listener[]>();
  return {
    on: (event: string, listener: Listener) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]); },
    emit: (event: string, ...args: unknown[]) => { for (const listener of listeners.get(event) ?? []) listener(...args); }
  };
}

function mainWindow() {
  const window = emitter();
  const contents = emitter();
  const sent: unknown[][] = [];
  const focus = vi.fn();
  const fake = {
    ...window,
    webContents: { ...contents, send: (channel: string, payload: unknown) => sent.push([channel, payload]), setWindowOpenHandler: vi.fn(), isDestroyed: () => false },
    getBounds: () => ({ x: 100, y: 100, width: 800, height: 600 }),
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: vi.fn(),
    focus
  };
  return { fake: fake as unknown as ExoMainWindow & typeof fake, sent };
}

function childWindow() {
  const window = emitter();
  const contents = emitter();
  let destroyed = false;
  let focused = false;
  const fake = {
    ...window,
    webContents: { ...contents, setWindowOpenHandler: vi.fn() },
    setMenu: vi.fn(),
    getNormalBounds: () => ({ x: 1, y: 2, width: 300, height: 400 }),
    isDestroyed: () => destroyed,
    isFocused: () => focused,
    isMinimized: () => false,
    restore: vi.fn(),
    focus: vi.fn(() => { focused = true; }),
    close: vi.fn(() => { window.emit("close"); destroyed = true; window.emit("closed"); }),
    destroy: vi.fn(() => { destroyed = true; window.emit("closed"); })
  };
  return fake satisfies ExoChildWindow;
}

function harness(icon: string | null = "C:\\icon.ico") {
  const main = mainWindow();
  const windows = createExoWindows({
    getRendererDocumentUrl: () => documentUrl,
    screen: { getAllDisplays: () => [{ workArea }], getPrimaryDisplay: () => ({ workArea }) },
    getIconPath: () => icon,
    isTrustedSender: (sender) => sender === main.fake.webContents,
    platform: "win32"
  });
  windows.attachMainWindow(main.fake);
  const open = (id = "w1", url = `${childUrl}?w=${id}`, frameName = `exo-natural-${id}`) => windows.windowOpenHandler({ url, frameName });
  const create = (id = "w1") => {
    windows.prepare({ exoId: "natural", id });
    open(id);
    const child = childWindow();
    windows.onCreated(child, { frameName: `exo-natural-${id}` });
    return child;
  };
  return { windows, main, open, create };
}

afterEach(() => vi.useRealTimers());

// NWN-01, NWN-03, NWN-11: what may open, what is left behind and the icon.
describe("exo windows: opening", () => {
  it("allows the granted URL once, with a hardened window and the application icon", () => {
    const h = harness();
    expect(h.windows.prepare({ exoId: "natural", id: "w1", bounds: { x: 10, y: 20, width: 500, height: 400 }, backgroundColor: "#101010" }).kind).toBe("granted");
    expect(h.open()).toEqual({
      action: "allow",
      overrideBrowserWindowOptions: {
        x: 10, y: 20, width: 500, height: 400, minWidth: 280, minHeight: 200, title: "MAGINALIA", icon: "C:\\icon.ico",
        autoHideMenuBar: true, backgroundColor: "#101010",
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: "" }
      }
    });
    expect(h.open()).toEqual({ action: "deny" });
  });

  it("gives a work window its larger minimum, omits a missing icon and defaults the background", () => {
    const h = harness(null);
    h.windows.prepare({ exoId: "natural", id: "work-settings", backgroundColor: "red" });
    const response = h.open("work-settings");
    expect(response.action).toBe("allow");
    const options = (response as { overrideBrowserWindowOptions: Record<string, unknown> }).overrideBrowserWindowOptions;
    expect(options).toMatchObject({ minWidth: 640, minHeight: 420, backgroundColor: "#f4f1eb" });
    expect(options).not.toHaveProperty("icon");
  });

  it("accepts a differently escaped or cased path to the same file", () => {
    const h = harness();
    h.windows.prepare({ exoId: "natural", id: "w1" });
    expect(h.open("w1", "file:///c:/app/本/dist/renderer/exo/natural/window.html#x").action).toBe("allow");
  });

  it.each([
    ["no grant", "w2", childUrl, "exo-natural-w2"],
    ["another frame name", "w1", childUrl, "exo-natural-w9"],
    ["another exo", "w1", childUrl.replace("natural", "classic"), "exo-natural-w1"],
    ["the main page", "w1", documentUrl, "exo-natural-w1"],
    ["a web page", "w1", "https://example.com/exo/natural/window.html", "exo-natural-w1"]
  ])("denies %s", (_name, id, url, frameName) => {
    const h = harness();
    h.windows.prepare({ exoId: "natural", id: "w1" });
    expect(h.open(id, url, frameName)).toEqual({ action: "deny" });
  });

  it("refuses bad requests", () => {
    const h = harness();
    for (const request of [
      null,
      { exoId: "other", id: "w1" },
      { exoId: "natural", id: "../w" },
      { exoId: "natural", id: "main" },
      { exoId: "natural", id: "w1", bounds: { x: Number.NaN, y: 0, width: 1, height: 1 } }
    ]) expect(h.windows.prepare(request)).toEqual({ kind: "refused" });
  });

  it("focuses a live child instead of granting a second one", () => {
    const h = harness();
    const child = h.create();
    expect(h.windows.prepare({ exoId: "natural", id: "w1" })).toEqual({ kind: "open" });
    expect(child.focus).toHaveBeenCalled();
    expect(h.windows.focusedChild()).toBe(child);
    expect(h.windows.childById("w1")).toBe(child);
  });
});

describe("exo windows: children", () => {
  it("has no menu and stays on its page", () => {
    const h = harness();
    const child = h.create();
    expect(child.setMenu).toHaveBeenCalledWith(null);
    const event = { preventDefault: vi.fn() };
    (child.webContents as unknown as { emit: Listener }).emit("will-navigate", event, childUrl);
    expect(event.preventDefault).not.toHaveBeenCalled();
    (child.webContents as unknown as { emit: Listener }).emit("will-navigate", event, documentUrl);
    (child.webContents as unknown as { emit: Listener }).emit("will-redirect", event, "https://example.com/");
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    (child.webContents as unknown as { emit: Listener }).emit("did-navigate", {}, childUrl);
    expect(child.close).not.toHaveBeenCalled();
    (child.webContents as unknown as { emit: Listener }).emit("did-navigate", {}, "about:blank");
    expect(child.close).toHaveBeenCalled();
    expect(child.webContents.setWindowOpenHandler).toHaveBeenCalled();
  });

  it("still reports the last position of a window that is moved and closed at once", () => {
    vi.useFakeTimers();
    const h = harness();
    const child = h.create("work-settings");
    child.emit("move");
    h.windows.close("work-settings");
    expect(h.main.sent.map(([channel]) => channel)).toEqual([EXO_WINDOWS_BOUNDS_CHANNEL, EXO_WINDOWS_CLOSED_CHANNEL]);
  });

  it("reports debounced bounds and the close, after the before-close hook", () => {
    vi.useFakeTimers();
    const h = harness();
    const before = vi.fn();
    h.windows.onBeforeChildClose(before);
    const child = h.create();
    child.emit("move");
    child.emit("resize");
    vi.advanceTimersByTime(200);
    h.windows.close("w1");
    expect(before).toHaveBeenCalledExactlyOnceWith("w1");
    expect(h.main.sent).toEqual([
      [EXO_WINDOWS_BOUNDS_CHANNEL, { exoId: "natural", id: "w1", bounds: { x: 1, y: 2, width: 300, height: 400 } }],
      [EXO_WINDOWS_CLOSED_CHANNEL, { exoId: "natural", id: "w1" }]
    ]);
  });

  it.each([
    ["the main window closes", (main: ReturnType<typeof mainWindow>) => main.fake.emit("closed")],
    ["the page reloads", (main: ReturnType<typeof mainWindow>) => (main.fake.webContents as unknown as { emit: Listener }).emit("did-navigate", {}, "file:///x/index.html")],
    ["the renderer is gone", (main: ReturnType<typeof mainWindow>) => (main.fake.webContents as unknown as { emit: Listener }).emit("render-process-gone", {})]
  ])("closes every child silently when %s", (_name, happen) => {
    const h = harness();
    const before = vi.fn();
    h.windows.onBeforeChildClose(before);
    const first = h.create("w1");
    const second = h.create("w2");
    happen(h.main);
    expect(first.destroy).toHaveBeenCalled();
    expect(second.destroy).toHaveBeenCalled();
    expect(before).toHaveBeenCalledTimes(2);
    expect(h.main.sent).toEqual([]);
  });

  it("keeps children when a navigation only starts (refused by will-navigate) and focuses the main window on request", () => {
    const h = harness();
    const child = h.create();
    (h.main.fake.webContents as unknown as { emit: Listener }).emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    expect(child.destroy).not.toHaveBeenCalled();
    h.windows.focus("main");
    expect(h.main.fake.restore).toHaveBeenCalled();
    expect(h.main.fake.focus).toHaveBeenCalled();
  });

  it("takes the menu off the children again after the application menu was installed", () => {
    const h = harness();
    const child = h.create();
    child.setMenu.mockClear();
    const install = vi.fn();
    h.windows.keepChildrenBare(install);
    expect(install).toHaveBeenCalled();
    expect(child.setMenu).toHaveBeenCalledWith(null);
  });

  it("makes a focused child the parent of the main window's dialogs", () => {
    const h = harness();
    const parent = h.windows.dialogParent({ fromWebContents: () => h.main.fake });
    expect(parent.fromWebContents({})).toBe(h.main.fake);
    const child = h.create();
    child.focus();
    expect(parent.fromWebContents({})).toBe(child);
  });

  it("takes the children with it when the main window is replaced, and can take the old one back", () => {
    const h = harness();
    const child = h.create();
    const next = mainWindow();
    h.windows.attachMainWindow(next.fake);
    expect(child.destroy).toHaveBeenCalled();
    expect(h.main.sent).toEqual([]);
    const listen = vi.spyOn(h.main.fake.webContents, "on");
    h.windows.attachMainWindow(h.main.fake);
    expect(listen).not.toHaveBeenCalled();
    expect(h.main.fake.webContents.setWindowOpenHandler).toHaveBeenCalledTimes(2);
  });

  it("asks for a plain reload when nothing replaces windows", () => {
    const h = harness();
    const channels = new Map<string, (event: { sender: object }) => unknown>();
    h.windows.registerIpc({ handle: (channel, listener) => { channels.set(channel, listener); } });
    expect(channels.get(EXO_WINDOWS_RESTART_CHANNEL)!({ sender: h.main.fake.webContents })).toBe("reload");
  });

  it("checks the sender on every channel", () => {
    const h = harness();
    const channels = new Map<string, (event: { sender: object }, argument: unknown) => unknown>();
    h.windows.registerIpc({ handle: (channel, listener) => { channels.set(channel, listener); } });
    expect(channels.size).toBe(6);
    for (const listener of channels.values()) expect(() => listener({ sender: {} }, "w1")).toThrow("MAGINALIA_IPC_UNTRUSTED_SENDER");
    expect(channels.get(EXO_WINDOWS_PREPARE_CHANNEL)!({ sender: h.main.fake.webContents }, { exoId: "natural", id: "w1" })).toMatchObject({ kind: "granted" });
  });
});
