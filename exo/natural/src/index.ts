import type { ExoDeactivate, ExoModule, ExoProtocol } from "@maginalia/exo-protocol";
import { createChrome } from "./chrome";
import { registerNaturalCommands } from "./commands";
import { createNaturalDock } from "./dock";
import { SCALE_ATTRIBUTE, colorForScheme, readScale } from "./scale";
import type { NaturalSpTheme } from "./spectrum";
import "./styles/tokens.css";
import "./styles/bridge-dockview.css";
import "./styles/bridge-spectrum.css";
import "./styles/dockview-structural.css";
import "./styles/natural.css";

/** Loads Spectrum on first use so a classic start never pays for it. A failure leaves natural working without it. */
async function loadSpectrum(): Promise<typeof import("./spectrum") | null> {
  try {
    const spectrum = await import("./spectrum");
    const missing = spectrum.registerSpectrum();
    if (missing.length > 0) console.warn(`natural: Spectrum elements not defined: ${missing.join(", ")}`);
    return spectrum;
  } catch (error: unknown) {
    console.warn("natural: Spectrum could not be loaded; continuing without it", error);
    return null;
  }
}

/** Stand-in for sp-theme when Spectrum did not load: same box, nothing to update. */
function plainSpTheme(doc: Document): NaturalSpTheme {
  const element = doc.createElement("div");
  element.className = "exo-natural-sp-theme";
  return { element, setColor: () => undefined, setScale: () => undefined };
}

/**
 * natural (N3): header with a menu bar, a dock (documents in the middle, panels in the left / right / bottom panes or
 * floating), a context bar over the focused document and a footer, all inside one sp-theme (Spectrum 2).
 */
export const natural: ExoModule = {
  async activate(exo: ExoProtocol, root: HTMLElement): Promise<ExoDeactivate> {
    const doc = root.ownerDocument;
    const spectrum = await loadSpectrum();
    root.classList.add("exo-natural");
    root.setAttribute("data-exo", "natural");

    const spTheme =
      spectrum?.createSpTheme(doc, colorForScheme(exo.theme.get().scheme), readScale(doc)) ?? plainSpTheme(doc);
    const disposers: (() => void)[] = [];
    const takeDown = (): void => {
      for (const dispose of disposers.splice(0).reverse()) {
        try { dispose(); } catch (error: unknown) { console.warn("natural: take down", error); }
      }
      root.replaceChildren();
      root.classList.remove("exo-natural");
      root.removeAttribute("data-exo");
    };

    try {
      const chrome = createChrome(exo, doc);
      const dockHost = doc.createElement("div");
      dockHost.className = "exo-natural-dock";
      const overlay = doc.createElement("div");
      overlay.className = "exo-natural-overlay";
      overlay.append(chrome.contextBar);
      spTheme.element.append(chrome.header, dockHost, chrome.footer, overlay);
      root.append(spTheme.element);
      disposers.push(() => chrome.dispose());

      // Color follows the active theme's scheme; scale follows the attribute core writes on <html>.
      if (spectrum) disposers.push(exo.theme.onDidChange((info) => spTheme.setColor(colorForScheme(info.scheme))));
      const scaleObserver = new MutationObserver(() => {
        if (spectrum) spTheme.setScale(readScale(doc));
      });
      scaleObserver.observe(doc.documentElement, { attributes: true, attributeFilter: [SCALE_ATTRIBUTE] });
      disposers.push(() => scaleObserver.disconnect());

      const dock = createNaturalDock(exo, doc, dockHost, overlay, chrome.execute);
      // Disposing the dock hands the editor back to core.
      disposers.push(() => dock.dispose());
      disposers.push(registerNaturalCommands(exo, doc, overlay, dock));
      chrome.bind(dock);
    } catch (error: unknown) {
      takeDown();
      throw error;
    }
    return takeDown;
  }
};

export const activate: ExoModule["activate"] = (exo, root) => natural.activate(exo, root);
