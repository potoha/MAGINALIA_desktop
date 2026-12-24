import type { ExoDeactivate, ExoModule, ExoProtocol } from "@maginalia/exo-protocol";
import { createChrome } from "./chrome";
import { registerNaturalCommands } from "./commands";
import { createNaturalDock } from "./dock";
import { createLayoutController } from "./layout/controller";
import { askText, mountLayoutManager, openLayoutManager } from "./layout/manager";
import { createLayoutPersistence } from "./layout/persistence";
import { SCALE_ATTRIBUTE, colorForScheme, readScale } from "./scale";
import { followTitleBar } from "./title-bar";
import type { NaturalSpTheme } from "./spectrum";
import { createWindowManager, type ExoChildHostGlobal, type WindowManager } from "./windows/manager";
import { createPanelWindows } from "./windows/panel-windows";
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
      if (exo.windows.supported && doc.defaultView !== null) disposers.push(followTitleBar(exo, chrome.header));

      // Color follows the active theme's scheme; scale follows the attribute core writes on <html>.
      if (spectrum) disposers.push(exo.theme.onDidChange((info) => spTheme.setColor(colorForScheme(info.scheme))));
      const scaleObserver = new MutationObserver(() => {
        if (spectrum) spTheme.setScale(readScale(doc));
      });
      scaleObserver.observe(doc.documentElement, { attributes: true, attributeFilter: [SCALE_ATTRIBUTE] });
      disposers.push(() => scaleObserver.disconnect());

      // 書き出し, 設定, レビュワー and MOD 管理 open in windows of their own, and so can panels.
      let manager: WindowManager | null = null;
      if (exo.windows.supported && doc.defaultView !== null) {
        const windows = createWindowManager(exo, doc.defaultView as Window & ExoChildHostGlobal);
        disposers.push(() => windows.dispose());
        disposers.push(exo.toolkit.setServiceViewPresenter(windows));
        manager = windows;
      }

      const dock = createNaturalDock(exo, doc, dockHost, overlay, chrome.execute);
      // Disposing the dock hands the editor back to core.
      disposers.push(() => dock.dispose());
      let panelWindows: ReturnType<typeof createPanelWindows> | null = null;
      if (manager !== null) {
        // The controller and the dock need each other.
        const port: { dock?: ReturnType<typeof dock.attachWindows> } = {};
        panelWindows = createPanelWindows(manager, {
          definitions: () => port.dock!.definitions(),
          docked: (id) => port.dock!.docked(id),
          frameOf: (id) => port.dock!.frameOf(id),
          paneOfFrame: (frame) => port.dock!.paneOfFrame(frame),
          panelFrames: () => port.dock!.panelFrames(),
          detach: (ids) => port.dock!.detach(ids),
          attach: (ids, active, to, order) => port.dock!.attach(ids, active, to, order)
        }, chrome.notify);
        port.dock = dock.attachWindows(panelWindows);
      }
      // The arrangement is kept with the open Project (design 6).
      const layouts = createLayoutPersistence({
        storage: exo.storage,
        ...(panelWindows === null ? {} : { windows: panelWindows }),
        dock: {
          capture: dock.capture,
          apply: dock.apply,
          reset: dock.reset,
          panelIds: () => dock.definitions().map((entry) => entry.id),
          // Sash drags change sizes only, which the dock reports as a layout change.
          onDidChange(listener) {
            const off = dock.onDidChange(listener);
            const layout = dock.api.onDidLayoutChange(listener);
            return () => { off(); layout.dispose(); };
          }
        },
        notify: chrome.notify,
        scale: () => readScale(doc),
        onDidApply: () => layoutActions.changed()
      });
      const layoutActions = createLayoutController({
        storage: exo.storage,
        persistence: layouts,
        size: () => ({ width: dock.api.width, height: dock.api.height }),
        notify: chrome.notify,
        confirm: async (title, message) => (await exo.toolkit.showDialog({ kind: "confirm", title, message })).confirmed
      });
      /** The 配置 questions, asked in the window that `target` is in (the settings can be in a child window). */
      const screensIn = (target: () => HTMLElement) => ({
        save: (): void => {
          void (async () => {
            const current = layoutActions.list().find((entry) => entry.current && !entry.bundled)?.name ?? "";
            const at = target();
            const name = await askText(at.ownerDocument, at, "今の配置を保存", "配置の名前", current, "保存する");
            if (name !== null) await layoutActions.save(name);
          })();
        },
        rename: (from: string): void => {
          void (async () => {
            const at = target();
            const name = await askText(at.ownerDocument, at, "配置の名前を変える", "新しい名前", from, "変える");
            if (name !== null) await layoutActions.rename(from, name);
          })();
        }
      });
      const managerActions = screensIn(() => overlay);
      disposers.push(registerNaturalCommands(exo, doc, overlay, dock, layoutActions, {
        save: managerActions.save,
        manage: () => openLayoutManager(doc, overlay, layoutActions, managerActions)
      }, panelWindows));
      disposers.push(exo.toolkit.addSettingsSection({
        id: "layout",
        label: "配置",
        mount: (host) => mountLayoutManager(host.ownerDocument, host, layoutActions,
          screensIn(() => host.closest<HTMLElement>(".exo-natural-sp-theme, .exo-natural") ?? host.ownerDocument.body))
      }));
      chrome.bind(dock, layoutActions);
      void layoutActions.start().catch((error: unknown) => console.warn("natural: layouts", error));
      disposers.push(() => layouts.dispose());
      // A change made just before closing is still written.
      disposers.push(exo.storage.onFlushRequest(() => {
        manager?.expectTeardown();
        return layouts.flush();
      }));
      void layouts.start().catch((error: unknown) => console.warn("natural: layout", error));
    } catch (error: unknown) {
      takeDown();
      throw error;
    }
    return takeDown;
  }
};

export const activate: ExoModule["activate"] = (exo, root) => natural.activate(exo, root);
