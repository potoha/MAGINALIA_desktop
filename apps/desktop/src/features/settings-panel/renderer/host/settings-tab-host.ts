/**
 * Settings tab host (U5). Opens the U4 panel as a single tab of the central
 * pane. It is a pure module: it registers no command and is not wired into
 * main.ts (U9). U7 / U9 call `openSettingsTab({ category })` from the command
 * handlers.
 *
 * It knows nothing about the central pane's DOM. All of that sits behind the
 * `CentralTabHost` interface (central-tab-host.ts), so the 0.3.0 refactor can
 * swap the DOM implementation for an extension point without changing this file.
 */
import type { SettingsPanelView } from "../panel/panel-view";
import type { CentralTabHandle, CentralTabHost } from "./central-tab-host";

export const SETTINGS_TAB_ID = "settings";
export const SETTINGS_TAB_LABEL = "設定";
export const SETTINGS_TAB_CLOSE_LABEL = "設定を閉じる";

export interface OpenSettingsTabOptions {
  /** Category to scroll to and select once the panel is visible. Unknown / placeholder ids are ignored by the panel. */
  readonly category?: string;
  /** Initial search text. */
  readonly query?: string;
  /** What receives focus after opening: the tab itself (default) or the search box. */
  readonly focus?: "tab" | "search";
  /**
   * Where focus goes when the tab is closed. Defaults to the element focused at open time.
   * Pass it when that element is transient, e.g. the Command Palette input.
   */
  readonly returnFocusTo?: HTMLElement | null;
}

export interface SettingsTabState {
  /** The tab exists. */
  readonly open: boolean;
  /** The panel is shown (a document tab is not in front of it). */
  readonly selected: boolean;
}

export interface SettingsTabHostOptions {
  readonly centralTabHost: CentralTabHost;
  /** Creates a fresh panel on every open; the host disposes it on close. */
  readonly createPanel: () => SettingsPanelView;
  /**
   * Called on every open request, before the panel is shown. U9 passes a function that closes the
   * Reviewer service View (the existing `maginalia.shelf.closeReviewer` command). The Reviewer is a
   * native view laid over the editor area, so the DOM cannot hide it; this module neither knows it
   * nor changes its state unless the caller chooses to. Errors are swallowed so opening never fails on it.
   */
  readonly dismissServiceView?: () => void | Promise<void>;
  readonly onStateChange?: (state: SettingsTabState) => void;
}

export interface SettingsTabHost {
  /** Opens the single settings tab, or brings the existing one to the front. */
  openSettingsTab(options?: OpenSettingsTabOptions): void;
  /** Closes the tab and returns focus to where it was before opening (when the panel was in front). */
  closeSettingsTab(): void;
  isOpen(): boolean;
  /** True while the panel is in front. */
  isSelected(): boolean;
  /** The live panel, for category-scoped commands (reset current category, focus search). Null when closed. */
  getPanel(): SettingsPanelView | null;
  /** Removes everything this host added. It does not dispose the CentralTabHost, which the caller owns. */
  dispose(): void;
}

export function createSettingsTabHost(options: SettingsTabHostOptions): SettingsTabHost {
  let handle: CentralTabHandle | null = null;
  let panel: SettingsPanelView | null = null;
  let disposed = false;
  let lastEmitted: SettingsTabState = { open: false, selected: false };

  function emit(): void {
    const next: SettingsTabState = { open: handle !== null, selected: handle?.isSelected() ?? false };
    if (next.open === lastEmitted.open && next.selected === lastEmitted.selected) return;
    lastEmitted = next;
    options.onStateChange?.(next);
  }

  function dismissServiceView(): void {
    if (options.dismissServiceView === undefined) return;
    try {
      void Promise.resolve(options.dismissServiceView()).catch(() => undefined);
    } catch {
      // Opening settings must not depend on the service view being dismissable.
    }
  }

  function teardown(restoreFocus: boolean): void {
    const closing = handle;
    const closingPanel = panel;
    handle = null;
    panel = null;
    closing?.remove({ restoreFocus });
    closingPanel?.dispose();
    emit();
  }

  return {
    openSettingsTab(openOptions: OpenSettingsTabOptions = {}): void {
      if (disposed) return;
      dismissServiceView();
      if (handle === null) {
        const created = options.createPanel();
        panel = created;
        try {
          handle = options.centralTabHost.addTab(
            { id: SETTINGS_TAB_ID, label: SETTINGS_TAB_LABEL, closeLabel: SETTINGS_TAB_CLOSE_LABEL, panel: created.element },
            { onSelectedChange: () => emit(), onCloseRequested: () => teardown(true) }
          );
        } catch (error) {
          // Do not leave a panel (and its listeners) behind for a tab that never existed.
          panel = null;
          handle = null;
          created.dispose();
          throw error;
        }
      }
      handle.select(openOptions.returnFocusTo === undefined ? undefined : { returnFocusTo: openOptions.returnFocusTo });
      // The panel must be visible before it scrolls to a category (scrollIntoView does nothing on a hidden element).
      if (openOptions.query !== undefined) panel?.setQuery(openOptions.query);
      if (openOptions.category !== undefined) panel?.selectCategory(openOptions.category);
      if (openOptions.focus === "search") panel?.focusSearch();
      else handle.focusTab();
      emit();
    },
    closeSettingsTab(): void {
      if (handle === null) return;
      teardown(true);
    },
    isOpen: () => handle !== null,
    isSelected: () => handle?.isSelected() ?? false,
    getPanel: () => panel,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (handle !== null) teardown(false);
    }
  };
}
