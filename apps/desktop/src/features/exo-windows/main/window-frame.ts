/**
 * The frame of the main window (design 5.1, NWN-12). A frame is chosen when a window is made, so main reads the
 * stored 「画面の形」 from the user settings file itself: "classic" and "simple" have the ordinary frame,
 * anything else is natural, whose top band is the title bar. Switching to a form with another frame replaces the main window.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { USER_SETTINGS_RELATIVE_PATH, parseUserSettings } from "../../settings-panel/shared/settings-schema";
import type { ExoRestartResult, ExoWindowRect } from "../shared/ipc-contract";

export type MainFrameKind = "title-bar-overlay" | "ordinary";

/** The paper theme's header, until the renderer sends the colours it really shows. */
export const INITIAL_TITLE_BAR = Object.freeze({ color: "#f4f1eb", symbolColor: "#24313d", height: 43 });
const OVERLAY_MIN = Object.freeze({ minWidth: 880, minHeight: 480 });
const READY_TIMEOUT_MS = 20_000;

/** The frame while no screen has been chosen. Test starts may ask for classic (`MAGINALIA_SMOKE_DEFAULT_EXO`). */
const defaultFrameKind = (): MainFrameKind => (process.env.MAGINALIA_SMOKE_DEFAULT_EXO === "classic" ? "ordinary" : "title-bar-overlay");

export function mainFrameKind(settingsText: string): MainFrameKind {
  const parsed = parseUserSettings(settingsText);
  const chosen = parsed.kind === "ok" ? parsed.file.values["maginalia.exo.active"] : undefined;
  if (chosen === "classic" || chosen === "simple") return "ordinary";
  return chosen === "natural" ? "title-bar-overlay" : defaultFrameKind();
}

/** Synchronous and tolerant: a missing or unreadable file means natural, as in the renderer. */
export function readMainFrameKind(userDataPath: string, read: (file: string) => string = (file) => readFileSync(file, "utf8")): MainFrameKind {
  try {
    return mainFrameKind(read(path.join(userDataPath, ...USER_SETTINGS_RELATIVE_PATH.split("/"))));
  } catch {
    return defaultFrameKind();
  }
}

export function mainFrameOptions(kind: MainFrameKind) {
  return kind === "title-bar-overlay"
    ? { titleBarStyle: "hidden" as const, titleBarOverlay: { ...INITIAL_TITLE_BAR }, ...OVERLAY_MIN }
    : {};
}

export interface ReplaceableWindow {
  readonly webContents: { reload(): void };
  getNormalBounds(): ExoWindowRect;
  isDestroyed(): boolean;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  setEnabled(enabled: boolean): void;
  setBounds(bounds: ExoWindowRect): void;
  setFullScreen(fullScreen: boolean): void;
  maximize(): void;
  show(): void;
  focus(): void;
  destroy(): void;
}

export interface FrameRestartDeps<W extends ReplaceableWindow> {
  current(): W | null;
  currentKind(): MainFrameKind;
  wantedKind(): MainFrameKind;
  /** Closes what hangs on the current window: the child windows and the Reviewer view. */
  release(): void;
  /**
   * Makes the new main window and hands the application's main-window state to it. `ready` rejects when its page
   * cannot be loaded; `keepOld` hands the state back.
   */
  create(kind: MainFrameKind, bounds: ExoWindowRect): { readonly window: W; readonly ready: Promise<void>; keepOld(): void };
  readonly timeoutMs?: number;
}

export interface FrameRestarter {
  /** "reload": the frame stays, the renderer reloads itself. "recreating": a new window takes over. */
  restart(): ExoRestartResult;
  busy(): boolean;
}

export function createFrameRestarter<W extends ReplaceableWindow>(deps: FrameRestartDeps<W>): FrameRestarter {
  let busy = false;

  async function replace(old: W, kind: MainFrameKind): Promise<void> {
    const bounds = old.getNormalBounds();
    const maximized = old.isMaximized();
    const fullScreen = old.isFullScreen();
    deps.release();
    // Saved already: nothing typed from here on would be.
    old.setEnabled(false);
    let next: ReturnType<FrameRestartDeps<W>["create"]> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      next = deps.create(kind, bounds);
      await Promise.race([next.ready, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("The new window did not load in time.")), deps.timeoutMs ?? READY_TIMEOUT_MS);
      })]);
    } catch (error: unknown) {
      console.error("MAGINALIA_WINDOW_REPLACE_FAILED", error);
      next?.keepOld();
      if (next !== null && !next.window.isDestroyed()) next.window.destroy();
      old.setEnabled(true);
      old.webContents.reload();
      return;
    } finally {
      clearTimeout(timer);
    }
    // Again: taking the menu bar away or adding it can change a new window's size by a few pixels.
    next.window.setBounds(bounds);
    next.window.show();
    if (maximized) next.window.maximize();
    if (fullScreen) next.window.setFullScreen(true);
    // The new window exists, so this is never the last one (window-all-closed).
    old.destroy();
    next.window.focus();
  }

  return {
    busy: () => busy,
    restart() {
      if (busy) return "recreating";
      const old = deps.current();
      if (old === null || old.isDestroyed()) return "reload";
      const kind = deps.wantedKind();
      if (kind === deps.currentKind()) return "reload";
      busy = true;
      // After the answer to the renderer that asked has left.
      setImmediate(() => { void replace(old, kind).finally(() => { busy = false; }); });
      return "recreating";
    }
  };
}
