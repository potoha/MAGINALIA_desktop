/**
 * Child-window side. It runs in the child page's own realm, so Spectrum is registered there and every element is
 * made in the child document. Subscriptions into the main window are handed to the session, which runs them when
 * either side goes away.
 */
import { SCALE_ATTRIBUTE, colorForScheme, readScale } from "../scale";
import { createSpTheme, registerSpectrum } from "../spectrum";
import type { ChildSession } from "./manager";
import { mountPanels } from "./panel-host";
import { workWindowTitle } from "./titles";

export function mountChild(childWindow: Window, session: ChildSession): void {
  const doc = childWindow.document;
  const { exo } = session;
  childWindow.addEventListener("pagehide", () => session.dispose());
  try {
    const missing = registerSpectrum();
    if (missing.length > 0) console.warn(`natural: Spectrum elements not defined: ${missing.join(", ")}`);
    // Core's styles, theme attributes and shortcuts first: the size setting is read from the mirrored attribute.
    session.onDispose(exo.windows.adopt(doc, { close: () => session.close() }));

    const root = doc.createElement("div");
    root.className = "exo-natural exo-natural-child";
    root.setAttribute("data-exo", "natural");
    const spTheme = createSpTheme(doc, colorForScheme(exo.theme.get().scheme), readScale(doc));
    const content = doc.createElement("div");
    content.className = "exo-natural-child-content";
    content.setAttribute("data-view", session.kind === "work" ? session.view : "panels");
    spTheme.element.append(content);
    root.append(spTheme.element);
    doc.body.append(root);

    session.onDispose(exo.theme.onDidChange((info) => spTheme.setColor(colorForScheme(info.scheme))));
    const scaleObserver = new MutationObserver(() => spTheme.setScale(readScale(doc)));
    scaleObserver.observe(doc.documentElement, { attributes: true, attributeFilter: [SCALE_ATTRIBUTE] });
    session.onDispose(() => scaleObserver.disconnect());

    if (session.kind === "panels") {
      mountPanels(doc, content, session);
    } else {
      const { view } = session;
      const retitle = (): void => {
        const title = workWindowTitle(view, exo.state.ui.snapshot().documents.find((entry) => entry.active)?.title);
        if (doc.title !== title) doc.title = title;
      };
      retitle();
      session.onDispose(exo.state.ui.onDidChange(retitle));
      session.onDispose(exo.toolkit.mountServiceView(view, content));
    }
    session.mounted();
  } catch (error: unknown) {
    console.error("natural: the window's content could not be made", error);
    session.failed();
  }
}
