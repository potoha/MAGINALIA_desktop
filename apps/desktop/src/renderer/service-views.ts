/**
 * Core side of the exo service views (exo protocol 1.3 `toolkit`): which presenter opens them in windows of their
 * own, and how each one is mounted into a host element. An exo without a presenter keeps the classic screens.
 */
import type { ExoDisposer, ExoServiceViewId, ExoServiceViewPresenter } from "@maginalia/exo-protocol";

export interface ServiceViews {
  setPresenter(presenter: ExoServiceViewPresenter): ExoDisposer;
  /** False without a presenter, or when it could not open the view: the caller shows its classic screen. */
  open(view: ExoServiceViewId): Promise<boolean>;
  close(view: ExoServiceViewId): Promise<void>;
  /** The content is made in `host.ownerDocument`. */
  mount(view: ExoServiceViewId, host: HTMLElement): ExoDisposer;
}

export function createServiceViews(mounters: () => Readonly<Record<ExoServiceViewId, (host: HTMLElement) => ExoDisposer>>): ServiceViews {
  let presenter: ExoServiceViewPresenter | null = null;
  return {
    setPresenter(next) {
      presenter = next;
      return () => { if (presenter === next) presenter = null; };
    },
    async open(view) {
      if (presenter === null) return false;
      try {
        return await presenter.open(view);
      } catch (error: unknown) {
        console.warn(`service view ${view} could not be opened`, error);
        return false;
      }
    },
    async close(view) {
      try { await presenter?.close(view); } catch (error: unknown) { console.warn(`service view ${view} could not be closed`, error); }
    },
    mount(view, host) {
      const mount = mounters()[view];
      if (mount === undefined) throw new Error(`Unknown service view: ${String(view)}`);
      return mount(host);
    }
  };
}
