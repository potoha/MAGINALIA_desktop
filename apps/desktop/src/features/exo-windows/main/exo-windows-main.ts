/**
 * Main-process side of the exo native windows (exo protocol 1.3 `windows`).
 *
 * - A child opens only through a one-time grant (`prepare`) for the frame name `exo-<exoId>-<id>`, and only on
 *   `<folder of the main page>/exo/<exoId>/window.html`. Everything else is denied.
 * - A child has no preload, no menu, cannot navigate and cannot open windows. It reaches core through its opener.
 * - Children are closed with the main window (close, reload, renderer crash). That teardown is silent, so the
 *   renderer does not take it for the person closing a window.
 * Electron is injected, so this module is unit-testable.
 */
import {
  EXO_MAIN_WINDOW_ID,
  EXO_WINDOWS_BOUNDS_CHANNEL,
  EXO_WINDOWS_CLAMP_CHANNEL,
  EXO_WINDOWS_CLOSED_CHANNEL,
  EXO_WINDOWS_CLOSE_CHANNEL,
  EXO_WINDOWS_FOCUS_CHANNEL,
  EXO_WINDOWS_PREPARE_CHANNEL,
  EXO_WINDOWS_RESTART_CHANNEL,
  EXO_WINDOWS_SCREEN_READY_CHANNEL,
  EXO_WINDOWS_TITLE_BAR_CHANNEL,
  EXO_WINDOW_ID_PATTERN,
  exoWindowFrameName,
  type ExoRestartResult,
  type ExoWindowPrepareResult,
  type ExoWindowRect
} from "../shared/ipc-contract";
import { clampBounds, type ExoWindowMinSize } from "./clamp-bounds";

const EXO_IDS = new Set(["classic", "natural", "rescue"]);
const PAPER_CANVAS = "#f4f1eb";
const HEX_COLOR = /^#[0-9a-f]{6}$/iu;
const BOUNDS_DELAY_MS = 150;
const PANEL_MIN: ExoWindowMinSize = { width: 280, height: 200 };
const WORK_MIN: ExoWindowMinSize = { width: 640, height: 420 };
const WORK_SIZE = { width: 960, height: 720 };
const PANEL_WIDTH = 480;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Electron's event signatures
type Listener = (...args: any[]) => void;

export interface ExoChildWindow {
  readonly webContents: {
    on(event: string, listener: Listener): unknown;
    setWindowOpenHandler(handler: () => { action: "deny" }): void;
  };
  on(event: string, listener: Listener): unknown;
  setMenu(menu: null): void;
  getNormalBounds(): ExoWindowRect;
  setBounds?(bounds: ExoWindowRect): void;
  isDestroyed(): boolean;
  isFocused(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
  close(): void;
  destroy(): void;
}

export interface ExoMainWindow {
  readonly webContents: {
    on(event: string, listener: Listener): unknown;
    send(channel: string, payload: unknown): void;
    setWindowOpenHandler(handler: (details: { url: string; frameName: string }) => ExoWindowOpenResponse): void;
    isDestroyed(): boolean;
  };
  on(event: string, listener: Listener): unknown;
  getBounds(): ExoWindowRect;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
  setTitleBarOverlay?(options: { color: string; symbolColor: string; height?: number }): void;
}

export type ExoWindowOpenResponse =
  | { action: "deny" }
  | { action: "allow"; overrideBrowserWindowOptions: Record<string, unknown> };

export interface ExoWindowsIpcLike {
  handle(channel: string, listener: (event: { readonly sender: object }, ...args: unknown[]) => unknown): void;
}

export interface ExoWindowsDeps {
  /** file: URL of the page the main window shows; null before it is known. */
  readonly getRendererDocumentUrl: () => string | null;
  readonly screen: {
    getAllDisplays(): readonly { readonly workArea: ExoWindowRect }[];
    getPrimaryDisplay(): { readonly workArea: ExoWindowRect };
  };
  readonly getIconPath: () => string | null;
  /** The application's `isLiveMainWindowSender`. Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly platform?: string;
  /** Replaces the main window when the stored screen form needs another frame (window-frame.ts). */
  readonly restartScreen?: () => ExoRestartResult;
  /** The page of `sender` has its screen up. */
  readonly onScreenReady?: (sender: object) => void;
}

export interface ExoWindows {
  /** Takes over the main window's `window.open` handling and closes the children with it. */
  attachMainWindow(window: ExoMainWindow): void;
  registerIpc(ipc: ExoWindowsIpcLike): void;
  prepare(request: unknown): ExoWindowPrepareResult;
  windowOpenHandler(details: { readonly url: string; readonly frameName: string }): ExoWindowOpenResponse;
  onCreated(window: ExoChildWindow, details: { readonly frameName: string }): void;
  close(id: string): void;
  focus(id: string): void;
  clamp(bounds: ExoWindowRect): ExoWindowRect;
  closeAll(): void;
  /** Runs `install` (the application menu) and takes the menu off the children again, keeping their rectangles. */
  keepChildrenBare(install: () => void): void;
  focusedChild(): ExoChildWindow | null;
  childById(id: string): ExoChildWindow | null;
  /** Runs before a child is destroyed (core takes its native views out of it). */
  onBeforeChildClose(listener: (id: string) => void): () => void;
  /** `electron.BrowserWindow` for OS dialogs: a focused child becomes the parent instead of the main window. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Electron's BrowserWindow
  dialogParent<T extends { fromWebContents(sender: any): unknown }>(browserWindow: T): { fromWebContents(sender: any): any };
}

interface Pending {
  readonly exoId: string;
  readonly id: string;
  readonly url: string;
  readonly bounds: ExoWindowRect;
  readonly backgroundColor: string;
}
interface Child {
  readonly exoId: string;
  readonly window: ExoChildWindow;
  silent: boolean;
  releasing: boolean;
}

const minSizeOf = (id: string): ExoWindowMinSize => (id.startsWith("work-") ? WORK_MIN : PANEL_MIN);

const isRect = (value: unknown): value is ExoWindowRect => {
  if (typeof value !== "object" || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every((part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 100_000);
};

export function createExoWindows(deps: ExoWindowsDeps): ExoWindows {
  const platform = deps.platform ?? process.platform;
  const grants = new Map<string, Pending>();
  /** Allowed by the open handler, waiting for `did-create-window`. */
  const allowed = new Map<string, Pending>();
  const attachedMains = new WeakSet<ExoMainWindow>();
  const children = new Map<string, Child>();
  const beforeClose = new Set<(id: string) => void>();
  let main: ExoMainWindow | null = null;

  /** Decoded, so Electron's and Node's escaping of non-ASCII folders compare equal; Windows paths ignore case. */
  const comparable = (value: string): string | null => {
    try {
      const url = new URL(value);
      if (url.protocol !== "file:") return null;
      const decoded = decodeURIComponent(url.pathname).normalize("NFC");
      return `${url.host}|${platform === "win32" ? decoded.toLowerCase() : decoded}`;
    } catch {
      return null;
    }
  };
  const childUrl = (exoId: string): string | null => {
    const documentUrl = deps.getRendererDocumentUrl();
    if (documentUrl === null) return null;
    try {
      return new URL(`exo/${exoId}/window.html`, documentUrl).href;
    } catch {
      return null;
    }
  };
  const sameUrl = (a: string, b: string): boolean => {
    const left = comparable(a);
    return left !== null && left === comparable(b);
  };

  const liveChild = (id: string): Child | null => {
    const child = children.get(id);
    return child === undefined || child.window.isDestroyed() ? null : child;
  };
  const send = (channel: string, payload: unknown): void => {
    if (main === null || main.isDestroyed() || main.webContents.isDestroyed()) return;
    main.webContents.send(channel, payload);
  };
  const release = (id: string, child: Child): void => {
    if (child.releasing) return;
    child.releasing = true;
    for (const listener of beforeClose) {
      try { listener(id); } catch { /* one listener cannot keep a window open */ }
    }
  };

  function clamp(bounds: ExoWindowRect, min: ExoWindowMinSize = PANEL_MIN): ExoWindowRect {
    return clampBounds(bounds, deps.screen.getAllDisplays().map((display) => display.workArea), deps.screen.getPrimaryDisplay().workArea, min);
  }

  /** Without a remembered position: a work window over the main window, a panel window at its right. */
  function initialBounds(id: string): ExoWindowRect {
    const base = main === null || main.isDestroyed() ? deps.screen.getPrimaryDisplay().workArea : main.getBounds();
    return id.startsWith("work-")
      ? { ...WORK_SIZE, x: base.x + (base.width - WORK_SIZE.width) / 2, y: base.y + (base.height - WORK_SIZE.height) / 2 }
      : { x: base.x + base.width, y: base.y, width: PANEL_WIDTH, height: base.height };
  }

  function focus(id: string): void {
    const target = id === EXO_MAIN_WINDOW_ID ? main : liveChild(id)?.window ?? null;
    if (target === null || target.isDestroyed()) return;
    if (target.isMinimized()) target.restore();
    target.focus();
  }

  function prepare(request: unknown): ExoWindowPrepareResult {
    const refused = { kind: "refused" } as const;
    if (typeof request !== "object" || request === null) return refused;
    const { exoId, id, bounds, backgroundColor } = request as Record<string, unknown>;
    if (typeof exoId !== "string" || !EXO_IDS.has(exoId)) return refused;
    if (typeof id !== "string" || id === EXO_MAIN_WINDOW_ID || !EXO_WINDOW_ID_PATTERN.test(id)) return refused;
    if (bounds !== undefined && !isRect(bounds)) return refused;
    const url = childUrl(exoId);
    if (url === null) return refused;
    const existing = liveChild(id);
    if (existing !== null) {
      if (existing.exoId !== exoId) return refused;
      focus(id);
      return { kind: "open" };
    }
    const pending: Pending = {
      exoId,
      id,
      url,
      bounds: clamp(bounds ?? initialBounds(id), minSizeOf(id)),
      backgroundColor: typeof backgroundColor === "string" && HEX_COLOR.test(backgroundColor) ? backgroundColor : PAPER_CANVAS
    };
    grants.set(exoWindowFrameName(exoId, id), pending);
    return { kind: "granted", bounds: pending.bounds };
  }

  function windowOpenHandler({ url, frameName }: { readonly url: string; readonly frameName: string }): ExoWindowOpenResponse {
    const grant = grants.get(frameName);
    // Used up by any attempt under that name.
    grants.delete(frameName);
    if (grant === undefined || !sameUrl(url, grant.url)) return { action: "deny" };
    allowed.set(frameName, grant);
    const icon = deps.getIconPath();
    const min = minSizeOf(grant.id);
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        ...grant.bounds,
        minWidth: min.width,
        minHeight: min.height,
        title: "MAGINALIA",
        ...(icon === null ? {} : { icon }),
        autoHideMenuBar: true,
        backgroundColor: grant.backgroundColor,
        // `preload: ""` keeps the main window's preload from being inherited.
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: "" }
      }
    };
  }

  function onCreated(window: ExoChildWindow, { frameName }: { readonly frameName: string }): void {
    const pending = allowed.get(frameName);
    allowed.delete(frameName);
    if (pending === undefined) {
      window.destroy();
      return;
    }
    const { id, exoId, url } = pending;
    const child: Child = { exoId, window, silent: false, releasing: false };
    children.set(id, child);
    window.setMenu(null);
    // Removing the menu bar of a new window can change its size by a few pixels: set the asked rectangle again.
    window.setBounds?.(pending.bounds);
    const stayOnPage = (event: { preventDefault(): void }, destination: string): void => {
      if (!sameUrl(destination, url)) event.preventDefault();
    };
    window.webContents.on("will-navigate", stayOnPage);
    window.webContents.on("will-redirect", stayOnPage);
    // Electron does not raise will-navigate for about:blank: a child that left its page is closed.
    window.webContents.on("did-navigate", (_event: unknown, destination: string) => {
      if (!sameUrl(destination, url) && !window.isDestroyed()) window.close();
    });
    window.webContents.on("will-attach-webview", (event: { preventDefault(): void }) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    let timer: ReturnType<typeof setTimeout> | undefined;
    const sendBounds = (): void => {
      timer = undefined;
      if (window.isDestroyed() || child.silent) return;
      const { x, y, width, height } = window.getNormalBounds();
      send(EXO_WINDOWS_BOUNDS_CHANNEL, { exoId, id, bounds: { x, y, width, height } });
    };
    const report = (): void => {
      clearTimeout(timer);
      timer = setTimeout(sendBounds, BOUNDS_DELAY_MS);
    };
    window.on("move", report);
    window.on("resize", report);
    // Where it opened (after any correction), so the exo can remember it even if it is never moved.
    report();
    window.on("close", () => {
      // Moved and closed at once: the last position is still reported.
      if (timer !== undefined) {
        clearTimeout(timer);
        sendBounds();
      }
      release(id, child);
    });
    window.on("closed", () => {
      clearTimeout(timer);
      release(id, child);
      if (children.get(id) === child) children.delete(id);
      if (!child.silent) send(EXO_WINDOWS_CLOSED_CHANNEL, { exoId, id });
    });
  }

  function closeAll(): void {
    grants.clear();
    allowed.clear();
    for (const [id, child] of [...children]) {
      children.delete(id);
      child.silent = true;
      if (child.window.isDestroyed()) continue;
      release(id, child);
      child.window.destroy();
    }
  }

  const exoWindows: ExoWindows = {
    prepare,
    windowOpenHandler,
    onCreated,
    focus,
    clamp: (bounds) => clamp(bounds),
    close(id) {
      liveChild(id)?.window.close();
    },
    closeAll,
    keepChildrenBare(install) {
      const live = [...children.values()].map((child) => child.window).filter((window) => !window.isDestroyed());
      const before = live.map((window) => window.getNormalBounds());
      install();
      live.forEach((window, index) => {
        // Windows gives every existing window the new application menu.
        window.setMenu(null);
        const was = before[index]!;
        const now = window.getNormalBounds();
        if (now.x !== was.x || now.y !== was.y || now.width !== was.width || now.height !== was.height) window.setBounds?.(was);
      });
    },
    childById: (id) => liveChild(id)?.window ?? null,
    focusedChild() {
      for (const child of children.values()) if (!child.window.isDestroyed() && child.window.isFocused()) return child.window;
      return null;
    },
    onBeforeChildClose(listener) {
      beforeClose.add(listener);
      return () => { beforeClose.delete(listener); };
    },
    dialogParent: (browserWindow) => ({
      fromWebContents(sender) {
        const owner = browserWindow.fromWebContents(sender);
        return owner !== null && owner !== undefined && owner === main ? exoWindows.focusedChild() ?? owner : owner;
      }
    }),
    attachMainWindow(window) {
      // A replaced main window takes no child with it.
      if (main !== null && main !== window) closeAll();
      main = window;
      window.webContents.setWindowOpenHandler(windowOpenHandler);
      // The old window is attached again when its replacement fails: its listeners are still there.
      if (attachedMains.has(window)) return;
      attachedMains.add(window);
      window.webContents.on("did-create-window", onCreated);
      window.webContents.on("render-process-gone", () => closeAll());
      // Committed navigations of the main frame only: one refused by will-navigate leaves the page, and its children, alive.
      window.webContents.on("did-navigate", () => closeAll());
      window.on("closed", () => {
        if (main !== window) return;
        closeAll();
        main = null;
      });
    },
    registerIpc(ipc) {
      const handle = (channel: string, listener: (argument: unknown, sender: object) => unknown): void => {
        ipc.handle(channel, (event, argument) => {
          let trusted = false;
          try { trusted = deps.isTrustedSender?.(event.sender) === true; } catch { trusted = false; }
          if (!trusted) throw new Error("MAGINALIA_IPC_UNTRUSTED_SENDER");
          return listener(argument, event.sender);
        });
      };
      handle(EXO_WINDOWS_PREPARE_CHANNEL, (request) => prepare(request));
      handle(EXO_WINDOWS_CLOSE_CHANNEL, (id) => { if (typeof id === "string") exoWindows.close(id); });
      handle(EXO_WINDOWS_FOCUS_CHANNEL, (id) => { if (typeof id === "string") focus(id); });
      handle(EXO_WINDOWS_CLAMP_CHANNEL, (bounds) => {
        if (!isRect(bounds)) throw new Error("MAGINALIA_EXO_WINDOWS_INVALID_BOUNDS");
        return clamp(bounds);
      });
      handle(EXO_WINDOWS_RESTART_CHANNEL, () => deps.restartScreen?.() ?? "reload");
      handle(EXO_WINDOWS_SCREEN_READY_CHANNEL, (_argument, sender) => { deps.onScreenReady?.(sender); });
      handle(EXO_WINDOWS_TITLE_BAR_CHANNEL, (colors) => {
        const { color, symbolColor, height } = (colors ?? {}) as Record<string, unknown>;
        if (typeof color !== "string" || typeof symbolColor !== "string" || !HEX_COLOR.test(color) || !HEX_COLOR.test(symbolColor)) return;
        const usable = typeof height === "number" && Number.isInteger(height) && height >= 24 && height <= 96;
        try { main?.setTitleBarOverlay?.({ color, symbolColor, ...(usable ? { height } : {}) }); } catch { /* a window with an ordinary frame has no overlay */ }
      });
    }
  };
  return exoWindows;
}
