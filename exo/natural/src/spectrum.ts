/**
 * natural: the one place that imports Spectrum Web Components (design 2.2). Only the parts natural uses and only the
 * Spectrum 2 themes (light / dark) and sizes (medium / large) are loaded; the other Spectrum systems and colors stay out
 * of the bundle. Importing this file defines the custom elements, so index.ts loads it lazily (a classic start never
 * pays for it) and calls registerSpectrum() once.
 *
 * Constructed stylesheets cannot be shared between documents, so Spectrum elements must be created in the document they
 * live in. natural never moves a Spectrum DOM tree to another document.
 */
import "@spectrum-web-components/theme/sp-theme.js";
import "@spectrum-web-components/theme/spectrum-two/theme-light.js";
import "@spectrum-web-components/theme/spectrum-two/theme-dark.js";
import "@spectrum-web-components/theme/spectrum-two/scale-medium.js";
import "@spectrum-web-components/theme/spectrum-two/scale-large.js";
import "@spectrum-web-components/button/sp-button.js";
import "@spectrum-web-components/action-button/sp-action-button.js";
import "@spectrum-web-components/action-group/sp-action-group.js";
import "@spectrum-web-components/action-menu/sp-action-menu.js";
import "@spectrum-web-components/menu/sp-menu.js";
import "@spectrum-web-components/menu/sp-menu-item.js";
import "@spectrum-web-components/menu/sp-menu-divider.js";
import "@spectrum-web-components/tabs/sp-tabs.js";
import "@spectrum-web-components/tabs/sp-tab.js";
import "@spectrum-web-components/textfield/sp-textfield.js";
import "@spectrum-web-components/tooltip/sp-tooltip.js";
import "@spectrum-web-components/picker/sp-picker.js";
import "@spectrum-web-components/checkbox/sp-checkbox.js";
import "@spectrum-web-components/radio/sp-radio.js";
import "@spectrum-web-components/radio/sp-radio-group.js";
import "@spectrum-web-components/switch/sp-switch.js";
import "@spectrum-web-components/dialog/sp-dialog.js";
import "./icon-elements";
import type { NaturalScale, NaturalScheme } from "./scale";

/** Custom elements this file defines, in the order they are registered. The smoke checks they are all defined. */
export const SPECTRUM_ELEMENTS: readonly string[] = Object.freeze([
  "sp-theme",
  "sp-button",
  "sp-action-button",
  "sp-action-group",
  "sp-action-menu",
  "sp-menu",
  "sp-menu-item",
  "sp-menu-divider",
  "sp-tabs",
  "sp-tab",
  "sp-textfield",
  "sp-tooltip",
  "sp-picker",
  "sp-checkbox",
  "sp-radio",
  "sp-radio-group",
  "sp-switch",
  "sp-dialog"
]);

/**
 * Makes sure every Spectrum element natural uses is defined. The imports above did the work when this module loaded;
 * the function exists so index.ts has one explicit call and a place to report what is missing.
 * Returns the names that are not defined (empty when everything is registered).
 */
export function registerSpectrum(): string[] {
  return SPECTRUM_ELEMENTS.filter((name) => customElements.get(name) === undefined);
}

export interface NaturalSpTheme {
  readonly element: HTMLElement;
  setColor(color: NaturalScheme): void;
  setScale(scale: NaturalScale): void;
}

/** Creates the sp-theme that wraps natural's whole screen: Spectrum 2, Japanese, light/dark and medium/large. */
export function createSpTheme(doc: Document, color: NaturalScheme, scale: NaturalScale): NaturalSpTheme {
  const element = doc.createElement("sp-theme");
  element.className = "exo-natural-sp-theme";
  element.setAttribute("system", "spectrum-two");
  element.setAttribute("lang", "ja");
  element.setAttribute("color", color);
  element.setAttribute("scale", scale);
  return {
    element,
    setColor: (next) => element.setAttribute("color", next),
    setScale: (next) => element.setAttribute("scale", next)
  };
}
