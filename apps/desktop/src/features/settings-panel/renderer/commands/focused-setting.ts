/**
 * Tracks which setting row last held focus inside the settings panel (U6), for
 * `maginalia.settings.resetCurrentSetting` ("the focused row"). The Command
 * Palette moves focus into its own input before a command runs, so the live
 * `document.activeElement` is usually no longer in the panel; the last focused
 * row of the current panel is remembered instead.
 *
 * It reads the `data-setting-id` attribute that panel-view.ts puts on rows,
 * controls and row reset buttons, and has no other knowledge of the panel DOM.
 */
export interface FocusedSettingTrackerOptions {
  readonly document: Document;
  /** The live panel element (null when the settings tab is closed). */
  readonly getPanelElement: () => HTMLElement | null;
  /** Optional filter: an id that is no longer registered is not returned. */
  readonly isKnownSetting?: (settingId: string) => boolean;
}

export interface FocusedSettingTracker {
  /** The setting row that has focus, or else the one that last had it in the current panel. Null if none. */
  getFocusedSettingId(): string | null;
  dispose(): void;
}

function settingIdWithin(root: HTMLElement, node: Node | null): string | null {
  for (let current = node as (HTMLElement | null); current !== null && current !== undefined; current = current.parentElement) {
    const id = current.dataset?.settingId;
    if (id !== undefined && id.length > 0) return id;
    if (current === root) break;
  }
  return null;
}

export function isInside(root: HTMLElement, node: Node | null): boolean {
  for (let current = node as (HTMLElement | null); current !== null && current !== undefined; current = current.parentElement) {
    if (current === root) return true;
  }
  return false;
}

export function createFocusedSettingTracker(options: FocusedSettingTrackerOptions): FocusedSettingTracker {
  const { document: doc } = options;
  let last: { readonly panel: HTMLElement; readonly settingId: string } | null = null;

  const onFocusIn = (event: Event): void => {
    const panel = options.getPanelElement();
    if (panel === null) return;
    const target = event.target as Node | null;
    if (!isInside(panel, target)) return;
    const settingId = settingIdWithin(panel, target);
    if (settingId !== null) last = { panel, settingId };
  };
  doc.addEventListener("focusin", onFocusIn);

  const accept = (settingId: string | null): string | null =>
    settingId !== null && (options.isKnownSetting?.(settingId) ?? true) ? settingId : null;

  return {
    getFocusedSettingId(): string | null {
      const panel = options.getPanelElement();
      if (panel === null) return null;
      const active = doc.activeElement as HTMLElement | null;
      if (active !== null && isInside(panel, active)) {
        const live = accept(settingIdWithin(panel, active));
        if (live !== null) return live;
      }
      return last !== null && last.panel === panel ? accept(last.settingId) : null;
    },
    dispose(): void {
      doc.removeEventListener("focusin", onFocusIn);
      last = null;
    }
  };
}
