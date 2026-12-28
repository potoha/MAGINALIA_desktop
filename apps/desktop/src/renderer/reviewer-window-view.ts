/**
 * The Reviewer in an exo window of its own. The view is main's native WebContentsView: this module only asks main to
 * put it into the host's window, keeps its rectangle on the host, and says so while there is nothing to show.
 */
import type { ExoDisposer } from "@maginalia/exo-protocol";

export interface ReviewerWindowViewDeps {
  readonly api: {
    openReviewerView?(windowId?: string, annotationId?: string): Promise<{ readonly kind: string }>;
    closeReviewerView?(): Promise<unknown>;
    setReviewerViewBounds?(bounds: { x: number; y: number; width: number; height: number }): Promise<unknown>;
  };
  /** Id of the exo child window `view` is; null for the main window. */
  readonly windowIdOf: (view: Window) => string | null;
  readonly onState: (state: "opened" | "unavailable" | "closed") => void;
}

export const REVIEWER_LOADING_TEXT = "Reviewer を開いています…";
export const REVIEWER_UNAVAILABLE_TEXT = "Reviewer を利用できません。Reviewer の実行環境を確認して、もう一度開いてください。";

export interface ReviewerWindowMount {
  (host: HTMLElement): ExoDisposer;
  /** Go to one quotation: at once when the view is shown, otherwise as soon as it is. */
  showAnnotation(annotationId: string): void;
}

export function createReviewerWindowView(deps: ReviewerWindowViewDeps): ReviewerWindowMount {
  /** The latest mount owns the one native view. */
  let latest = 0;
  let wanted: string | undefined;
  /** Set while the latest mount shows the view. */
  let goToWanted: (() => void) | undefined;
  const mount = (host: HTMLElement): ExoDisposer => {
    const mine = ++latest;
    const doc = host.ownerDocument;
    const view = doc.defaultView as (Window & typeof globalThis) | null;
    if (view === null) return () => undefined;
    const root = doc.createElement("div");
    root.className = "reviewer-window-view";
    const message = doc.createElement("p");
    message.className = "reviewer-window-message";
    message.setAttribute("role", "status");
    const retry = doc.createElement("button");
    retry.type = "button";
    retry.className = "reviewer-window-retry";
    retry.textContent = "もう一度";
    const slot = doc.createElement("div");
    slot.className = "reviewer-window-slot";
    root.append(message, retry, slot);
    host.append(root);

    let open = false;
    let disposed = false;
    const sendBounds = (): void => {
      if (!open || disposed || mine !== latest) return;
      const rect = slot.getBoundingClientRect();
      if (rect.width < 160 || rect.height < 120) return;
      void deps.api.setReviewerViewBounds?.({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) });
    };
    const load = async (): Promise<void> => {
      goToWanted = undefined;
      message.hidden = false;
      message.textContent = REVIEWER_LOADING_TEXT;
      retry.hidden = true;
      const target = deps.windowIdOf(view);
      let opened = false;
      try {
        const result = await deps.api.openReviewerView?.(target ?? undefined);
        opened = result?.kind === "opened" || result?.kind === "activated";
      } catch {
        opened = false;
      }
      if (disposed || mine !== latest) return;
      open = opened;
      message.hidden = opened;
      message.textContent = opened ? "" : REVIEWER_UNAVAILABLE_TEXT;
      retry.hidden = opened;
      deps.onState(opened ? "opened" : "unavailable");
      sendBounds();
      if (!opened) return;
      goToWanted = () => {
        const annotationId = wanted;
        wanted = undefined;
        if (annotationId !== undefined) void deps.api.openReviewerView?.(target ?? undefined, annotationId)?.catch(() => undefined);
      };
      goToWanted();
    };
    retry.addEventListener("click", () => { void load(); });
    const observer = new view.ResizeObserver(sendBounds);
    observer.observe(slot);
    view.addEventListener("resize", sendBounds);
    void load();

    return () => {
      if (disposed) return;
      disposed = true;
      try {
        observer.disconnect();
        view.removeEventListener("resize", sendBounds);
        root.remove();
      } catch {
        // the window is gone
      }
      if (mine !== latest) return;
      goToWanted = undefined;
      wanted = undefined;
      void deps.api.closeReviewerView?.();
      deps.onState("closed");
    };
  };
  return Object.assign(mount, {
    showAnnotation(annotationId: string): void {
      wanted = annotationId;
      goToWanted?.();
    }
  });
}
