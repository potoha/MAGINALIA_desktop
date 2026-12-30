/**
 * A narrow main-process controller for the central Reviewer View.
 *
 * This intentionally has no DocumentSession, Markdown, or Node API surface.
 * Its preload callback only reports an approval; the caller supplies a
 * hardened BrowserWindow-like host and the
 * main-process-managed Reviewer endpoint; renderer content cannot select an
 * origin or turn this into a general-purpose browser.
 */

export const REVIEWER_VIEW_ID = "reviewer";
export const OPEN_REVIEWER_COMMAND = "maginalia.shelf.openReviewer";
/** Narrow renderer-to-main request. The renderer never supplies a URL. */
export const OPEN_REVIEWER_VIEW_CHANNEL = "maginalia:open-reviewer-view";
export const CLOSE_REVIEWER_VIEW_CHANNEL = "maginalia:close-reviewer-view";
export const SET_REVIEWER_VIEW_BOUNDS_CHANNEL = "maginalia:set-reviewer-view-bounds";
export const REVIEWER_APPROVAL_NOTIFICATION_CHANNEL = "maginalia:reviewer-capture-approved";
/**
 * Reviewer page -> main, argument-less. The Reviewer preload keeps literal
 * copies of these two values (sandboxed preloads cannot share chunks).
 */
export const REVIEWER_SHELF_STATUS_CHANNEL = "maginalia:reviewer-get-shelf-status";
export const REVIEWER_SHELF_CHANGE_CHANNEL = "maginalia:reviewer-request-shelf-change";

export interface ReviewerViewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ReviewerNavigationEvent {
  preventDefault(): void;
}

export interface ReviewerWindowOpenDetails {
  readonly url: string;
}

export interface ReviewerViewWebContents {
  on(event: "will-navigate", listener: (event: ReviewerNavigationEvent, url: string) => void): unknown;
  setWindowOpenHandler(handler: (details: ReviewerWindowOpenDetails) => { action: "deny" }): void;
}

/**
 * This is the only embedded WebContentsView-shaped surface required by the
 * controller. The factory belongs to Electron bootstrap code, where secure
 * webPreferences and attachment to the existing central Workbench surface are
 * chosen. The controller exposes no route to Node, Electron, or a preload.
 */
export interface ReviewerViewHost {
  readonly webContents: ReviewerViewWebContents;
  isDestroyed(): boolean;
  attach(): void;
  detach(): void;
  focus(): void;
  setBounds(bounds: ReviewerViewBounds): void;
  loadURL(url: string): Promise<void>;
  dispose(): void;
}

export interface ReviewerViewHostFactory {
  /** `windowId`: the exo child window that shows the view; the main window without it. */
  create(windowId?: string): ReviewerViewHost;
}

export type ReviewerViewOpenResult =
  | { readonly kind: "opened"; readonly viewId: typeof REVIEWER_VIEW_ID }
  | { readonly kind: "activated"; readonly viewId: typeof REVIEWER_VIEW_ID }
  | {
    readonly kind: "unavailable";
    readonly action: "retry-reviewer";
    readonly message: "Reviewer unavailable. Try again from Shelf Review.";
  };

export interface ReviewerViewControllerOptions {
  readonly hostFactory: ReviewerViewHostFactory;
  /** Main-process-only lifecycle manager accessor. Never take this from IPC. */
  readonly getManagedReviewerBaseUrl: () => Promise<URL | string>;
}

export type ReviewerViewCloseResult = { readonly kind: "closed" } | { readonly kind: "not-open" };

const REVIEWER_ANNOTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

/**
 * Normalize a managed Reviewer endpoint to its origin. Reviewer uses HTTP on
 * loopback; credential-bearing and remote URLs are deliberately rejected.
 */
export function getManagedReviewerOrigin(value: URL | string): URL {
  const url = typeof value === "string" ? new URL(value) : new URL(value.href);
  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname) || url.username || url.password) {
    throw new Error("Reviewer endpoint must be an unauthenticated HTTP loopback origin.");
  }
  return new URL("/", url.origin);
}

/** Only same-origin Reviewer navigation is permitted inside this View. */
export function isManagedReviewerNavigation(target: string, origin: URL): boolean {
  try {
    const url = new URL(target);
    return url.origin === origin.origin;
  } catch {
    return false;
  }
}

/**
 * Opens one central embedded Reviewer service View and reuses it. It represents
 * a service view, not an authoring document, so it deliberately owns no file
 * identity, dirty state, autosave state, or DocumentSession.
 */
export class ReviewerViewController {
  private host: ReviewerViewHost | undefined;
  private origin: URL | undefined;
  private opening: Promise<ReviewerViewOpenResult> | undefined;
  private windowId: string | undefined;
  /** Raised by `close()`, so a view still loading then is not shown. */
  private generation = 0;

  public constructor(private readonly options: ReviewerViewControllerOptions) {}

  /**
   * With `annotationId` the Reviewer page shows that quotation (it reads the fragment, and still asks
   * before leaving unsaved input). The ID is the only thing a caller chooses; the origin never is.
   * An open request for another window moves the view: close, then open fresh there.
   */
  public async open(windowId?: string, annotationId?: string): Promise<ReviewerViewOpenResult> {
    const result = await this.openView(windowId);
    const host = this.host;
    if (annotationId === undefined || !REVIEWER_ANNOTATION_ID.test(annotationId)
      || result.kind === "unavailable" || host === undefined || host.isDestroyed() || this.origin === undefined) return result;
    // Only the fragment changes, so the page is not reloaded and a failure leaves the Reviewer as it is.
    try { await host.loadURL(`${this.origin.href}#annotation=${annotationId}`); } catch { /* The Reviewer is open. */ }
    return result;
  }

  private async openView(windowId: string | undefined): Promise<ReviewerViewOpenResult> {
    if (windowId !== this.windowId && (this.host !== undefined || this.opening !== undefined)) this.close();
    const existing = this.host;
    if (existing !== undefined && !existing.isDestroyed()) {
      existing.attach();
      existing.focus();
      return { kind: "activated", viewId: REVIEWER_VIEW_ID };
    }

    if (this.opening !== undefined) return this.opening;
    this.windowId = windowId;
    const opening = this.openFresh(windowId);
    this.opening = opening;
    try {
      return await opening;
    } finally {
      if (this.opening === opening) this.opening = undefined;
    }
  }

  /** The child window the open (or opening) view belongs to; null for the main window or when there is none. */
  public targetWindowId(): string | null {
    return this.host === undefined && this.opening === undefined ? null : this.windowId ?? null;
  }

  public hasOpenView(): boolean {
    return this.host !== undefined && !this.host.isDestroyed();
  }

  /** Accept approval notifications only from the owned, fixed-origin Reviewer view. */
  public ownsWebContents(sender: object): boolean {
    return this.host !== undefined && !this.host.isDestroyed() && this.host.webContents === sender;
  }

  /** Detach the service View and reveal the unchanged central editor surface. */
  public close(): ReviewerViewCloseResult {
    this.generation += 1;
    this.opening = undefined;
    const host = this.host;
    if (host === undefined) return { kind: "not-open" };
    this.host = undefined;
    const alive = !host.isDestroyed();
    if (alive) host.detach();
    // Also with the owner window gone: the view's webContents must not be left behind.
    host.dispose();
    return { kind: alive ? "closed" : "not-open" };
  }

  /** Main process only; bounds are accepted only for the fixed Reviewer view. */
  public setBounds(bounds: ReviewerViewBounds): void {
    const host = this.host;
    if (host === undefined || host.isDestroyed()) return;
    host.setBounds(bounds);
  }

  private async openFresh(windowId: string | undefined): Promise<ReviewerViewOpenResult> {
    const generation = this.generation;
    let origin: URL;
    try {
      origin = getManagedReviewerOrigin(await this.options.getManagedReviewerBaseUrl());
    } catch {
      return unavailableReviewerView();
    }

    if (generation !== this.generation) return unavailableReviewerView();
    let host: ReviewerViewHost;
    try {
      host = this.options.hostFactory.create(windowId);
    } catch {
      return unavailableReviewerView();
    }
    this.installNavigationGuards(host, origin);

    try {
      await host.loadURL(origin.href);
    } catch {
      host.dispose();
      return unavailableReviewerView();
    }

    if (generation !== this.generation || host.isDestroyed()) {
      host.dispose();
      return unavailableReviewerView();
    }
    this.host = host;
    this.origin = origin;
    host.attach();
    host.focus();
    return { kind: "opened", viewId: REVIEWER_VIEW_ID };
  }

  private installNavigationGuards(host: ReviewerViewHost, origin: URL): void {
    host.webContents.on("will-navigate", (event, target) => {
      if (!isManagedReviewerNavigation(target, origin)) event.preventDefault();
    });
    // The Reviewer is a bounded service view, not a Browser. External links
    // must be handled by an explicit main-process command, never window.open.
    host.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
}

function unavailableReviewerView(): ReviewerViewOpenResult {
  return {
    kind: "unavailable",
    action: "retry-reviewer",
    message: "Reviewer unavailable. Try again from Shelf Review."
  };
}
