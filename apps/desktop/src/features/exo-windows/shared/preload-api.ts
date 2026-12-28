/**
 * Preload exposure of the exo window channels: `window.maginalia.exoWindows`. Forwards only the fields the contract
 * defines. Pure: `invoke` and `subscribe` are injected by `createMarkdownPreloadApi` (src/preload-api.ts).
 */
import {
  EXO_WINDOWS_BOUNDS_CHANNEL,
  EXO_WINDOWS_CLAMP_CHANNEL,
  EXO_WINDOWS_CLOSED_CHANNEL,
  EXO_WINDOWS_CLOSE_CHANNEL,
  EXO_WINDOWS_FOCUS_CHANNEL,
  EXO_WINDOWS_PREPARE_CHANNEL,
  EXO_WINDOWS_RESTART_CHANNEL,
  EXO_WINDOWS_SCREEN_READY_CHANNEL,
  EXO_WINDOWS_TITLE_BAR_CHANNEL,
  type ExoRestartResult,
  type ExoTitleBarColors,
  type ExoWindowBoundsEvent,
  type ExoWindowClosedEvent,
  type ExoWindowPrepareRequest,
  type ExoWindowPrepareResult,
  type ExoWindowRect
} from "./ipc-contract";

export interface ExoWindowsPreloadApi {
  prepare(request: ExoWindowPrepareRequest): Promise<ExoWindowPrepareResult>;
  close(id: string): Promise<void>;
  focus(id: string): Promise<void>;
  clamp(bounds: ExoWindowRect): Promise<ExoWindowRect>;
  setTitleBar(colors: ExoTitleBarColors): Promise<void>;
  restartScreen(): Promise<ExoRestartResult>;
  screenReady(): Promise<void>;
  onClosed(listener: (event: ExoWindowClosedEvent) => void): () => void;
  onBounds(listener: (event: ExoWindowBoundsEvent) => void): () => void;
}

export type ExoWindowsInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;
export type ExoWindowsSubscribe = (channel: string, listener: (value: unknown) => void) => () => void;

const rect = ({ x, y, width, height }: ExoWindowRect): ExoWindowRect => ({ x, y, width, height });
const isWindowEvent = (value: unknown): value is ExoWindowClosedEvent =>
  typeof value === "object" && value !== null && typeof (value as ExoWindowClosedEvent).exoId === "string"
  && typeof (value as ExoWindowClosedEvent).id === "string";

export function createExoWindowsPreloadApi(invoke: ExoWindowsInvoke, subscribe: ExoWindowsSubscribe): ExoWindowsPreloadApi {
  return {
    prepare: ({ exoId, id, bounds, backgroundColor }) => invoke(EXO_WINDOWS_PREPARE_CHANNEL, {
      exoId,
      id,
      ...(bounds === undefined ? {} : { bounds: rect(bounds) }),
      ...(backgroundColor === undefined ? {} : { backgroundColor })
    }) as Promise<ExoWindowPrepareResult>,
    close: (id) => invoke(EXO_WINDOWS_CLOSE_CHANNEL, id) as Promise<void>,
    focus: (id) => invoke(EXO_WINDOWS_FOCUS_CHANNEL, id) as Promise<void>,
    clamp: (bounds) => invoke(EXO_WINDOWS_CLAMP_CHANNEL, rect(bounds)) as Promise<ExoWindowRect>,
    setTitleBar: ({ color, symbolColor, height }) => invoke(EXO_WINDOWS_TITLE_BAR_CHANNEL,
      { color, symbolColor, ...(height === undefined ? {} : { height }) }) as Promise<void>,
    restartScreen: () => invoke(EXO_WINDOWS_RESTART_CHANNEL) as Promise<ExoRestartResult>,
    screenReady: () => invoke(EXO_WINDOWS_SCREEN_READY_CHANNEL) as Promise<void>,
    onClosed: (listener) => subscribe(EXO_WINDOWS_CLOSED_CHANNEL, (value) => {
      if (isWindowEvent(value)) listener(value);
    }),
    onBounds: (listener) => subscribe(EXO_WINDOWS_BOUNDS_CHANNEL, (value) => {
      if (isWindowEvent(value) && typeof (value as ExoWindowBoundsEvent).bounds === "object") listener(value as ExoWindowBoundsEvent);
    })
  };
}
