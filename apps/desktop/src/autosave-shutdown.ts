/** Pure state machine for the main-process autosave quit handshake. */

export interface BeforeQuitEvent {
  preventDefault(): void;
}

export interface AutosaveShutdownOptions {
  readonly requestFlush: () => boolean | Promise<boolean>;
  readonly quit: () => void;
  readonly onFailure?: () => void;
}

/**
 * Prevents Electron from quitting until the renderer confirms that all
 * DocumentSession saves have completed. A failed request leaves the app
 * running and permits a later retry; it never silently discards dirty text.
 */
export class AutosaveShutdownCoordinator {
  private readonly requestFlush: AutosaveShutdownOptions["requestFlush"];
  private readonly quit: AutosaveShutdownOptions["quit"];
  private readonly onFailure: AutosaveShutdownOptions["onFailure"];
  private quitAllowed = false;
  private inFlight: Promise<void> | undefined;

  public constructor(options: AutosaveShutdownOptions) {
    this.requestFlush = options.requestFlush;
    this.quit = options.quit;
    this.onFailure = options.onFailure;
  }

  public beforeQuit(event: BeforeQuitEvent): void {
    if (this.quitAllowed) return;
    event.preventDefault();
    if (this.inFlight !== undefined) return;

    this.inFlight = Promise.resolve()
      .then(() => this.requestFlush())
      .then((ok) => {
        if (ok !== true) {
          this.onFailure?.();
          return;
        }
        this.quitAllowed = true;
        this.quit();
      })
      .catch(() => {
        this.onFailure?.();
      })
      .finally(() => {
        this.inFlight = undefined;
      });
  }
}

export interface WindowCloseEvent {
  preventDefault(): void;
}

export interface WindowCloseFlushOptions {
  /** Ask the renderer to finish every pending save; `true` when all succeeded. */
  readonly requestFlush: () => boolean | Promise<boolean>;
  /** Close the window for real (the guard lets that second close through). */
  readonly close: () => void;
  /**
   * Called when the flush failed. Resolve `true` to close anyway (the person
   * chose to discard), `false` to keep the window open.
   */
  readonly onFailure: () => boolean | Promise<boolean>;
}

/**
 * Guards a window's close button (Windows/Linux ×, macOS red button).
 *
 * Closing the last window on Windows/Linux destroys it before `before-quit`
 * runs, so the quit handshake alone would find no window and skip the flush.
 * This guard holds the close, waits for the renderer's pending saves, and only
 * then closes. A failed save keeps the window open unless the person chooses
 * to close without saving.
 */
export class WindowCloseFlushGuard {
  private readonly options: WindowCloseFlushOptions;
  private closeAllowed = false;
  private inFlight: Promise<void> | undefined;

  public constructor(options: WindowCloseFlushOptions) {
    this.options = options;
  }

  /** Let the next close through without a flush (the quit handshake already flushed). */
  public allowClose(): void {
    this.closeAllowed = true;
  }

  public onClose(event: WindowCloseEvent): void {
    if (this.closeAllowed) return;
    event.preventDefault();
    if (this.inFlight !== undefined) return;
    this.inFlight = Promise.resolve()
      .then(() => this.options.requestFlush())
      .catch(() => false)
      .then(async (ok) => ok === true || await Promise.resolve(this.options.onFailure()).catch(() => false))
      .then((close) => {
        if (!close) return;
        this.closeAllowed = true;
        this.options.close();
      })
      .finally(() => {
        this.inFlight = undefined;
      });
  }
}

export interface MainWindowNavigationDetails {
  readonly isMainFrame: boolean;
  readonly isSameDocument: boolean;
}

/** Clear main-window readiness only when the main frame navigates to a new document (never for iframes or hash/history updates). */
export function shouldClearRendererReadyOnNavigation(details: MainWindowNavigationDetails): boolean {
  return details.isMainFrame && !details.isSameDocument;
}

