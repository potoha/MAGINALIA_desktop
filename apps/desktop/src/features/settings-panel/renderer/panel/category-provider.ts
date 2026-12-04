/**
 * Category provider extension point of the settings panel (added in U7a).
 *
 * A registered setting category is a list of SettingsRegistry rows. A provider
 * category is a nav item plus a section whose body is built by the provider
 * itself (the shortcuts editor and the shortcut cheat sheet, later perhaps the
 * theme category of 0.2.2). The panel creates the section once, hands the body
 * element to `mount`, and never rebuilds it: provider state (a key being
 * recorded, a typed search, a pending conflict) survives the list re-renders
 * that registry changes cause.
 *
 * Nav order: registered categories, then providers (in the order given), then
 * the disabled theme placeholder (SET-13). Providers are not filtered by the
 * panel's own search box; that box searches setting rows only.
 */

export interface PanelCategoryMountContext {
  readonly document: Document;
  /** Empty body element of this provider's section; the provider owns its content. */
  readonly container: HTMLElement;
}

export interface PanelCategoryHandle {
  dispose(): void;
}

export interface PanelCategoryProvider {
  /** Nav id and section data-category. Must not equal a registered category name or the theme placeholder id. */
  readonly id: string;
  /** Nav label and section heading. */
  readonly label: string;
  /** Called once per panel instance, when the panel is created. */
  mount(context: PanelCategoryMountContext): PanelCategoryHandle;
}
