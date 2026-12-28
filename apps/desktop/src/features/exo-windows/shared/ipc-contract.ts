/**
 * IPC channels of the exo native windows (exo protocol 1.3 `windows`). The renderer names a window by exo id and
 * window id, never by path: main derives the only URL a child may show. Every channel checks the sender.
 */
export const EXO_WINDOWS_PREPARE_CHANNEL = "maginalia:exo-windows:prepare";
export const EXO_WINDOWS_CLOSE_CHANNEL = "maginalia:exo-windows:close";
export const EXO_WINDOWS_FOCUS_CHANNEL = "maginalia:exo-windows:focus";
export const EXO_WINDOWS_CLAMP_CHANNEL = "maginalia:exo-windows:clamp";
export const EXO_WINDOWS_TITLE_BAR_CHANNEL = "maginalia:exo-windows:title-bar";
/** Asked after 「画面の形」 changed and everything was saved. */
export const EXO_WINDOWS_RESTART_CHANNEL = "maginalia:exo-windows:restart";
/** The screen the person chose is up, so the main window may take over from the startup splash. */
export const EXO_WINDOWS_SCREEN_READY_CHANNEL = "maginalia:exo-windows:screen-ready";
/** Main -> main renderer. */
export const EXO_WINDOWS_CLOSED_CHANNEL = "maginalia:exo-windows:closed";
export const EXO_WINDOWS_BOUNDS_CHANNEL = "maginalia:exo-windows:bounds";

/** Window id of the main window in `focus`. */
export const EXO_MAIN_WINDOW_ID = "main";
export const EXO_WINDOW_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export interface ExoWindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ExoWindowPrepareRequest {
  readonly exoId: string;
  readonly id: string;
  readonly bounds?: ExoWindowRect;
  /** `#rrggbb` of the theme's canvas, so the window does not flash white. */
  readonly backgroundColor?: string;
}

/** "granted": the next `window.open` with that frame name is allowed. "open": it exists and was focused. */
export type ExoWindowPrepareResult =
  | { readonly kind: "granted"; readonly bounds: ExoWindowRect }
  | { readonly kind: "open" }
  | { readonly kind: "refused" };

export interface ExoTitleBarColors {
  readonly color: string;
  readonly symbolColor: string;
  readonly height?: number;
}

export type ExoRestartResult = "reload" | "recreating";

export interface ExoWindowClosedEvent {
  readonly exoId: string;
  readonly id: string;
}
export interface ExoWindowBoundsEvent extends ExoWindowClosedEvent {
  readonly bounds: ExoWindowRect;
}

export const exoWindowFrameName = (exoId: string, id: string): string => `exo-${exoId}-${id}`;
