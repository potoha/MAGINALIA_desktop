/**
 * Core's stand-in title bar (design 5.1): shown when the window has a hidden title bar and natural is not the screen
 * showing (rescue, classic after a failed start). Its styles are in exo-host.css.
 */
export interface WindowControlsOverlayLike {
  readonly visible: boolean;
  addEventListener?(type: "geometrychange", listener: () => void): void;
}

export function createTitleBarStrip(doc: Document, overlay: WindowControlsOverlayLike | undefined): (naturalShows: boolean) => void {
  let strip: HTMLElement | null = null;
  let natural = false;
  const sync = (): void => {
    const wanted = !natural && overlay?.visible === true;
    doc.documentElement.classList.toggle("has-title-strip", wanted);
    if (wanted && strip === null) {
      strip = doc.createElement("div");
      strip.className = "core-title-strip";
      strip.textContent = "MAGINALIA";
      doc.body.prepend(strip);
    } else if (!wanted && strip !== null) {
      strip.remove();
      strip = null;
    }
  };
  overlay?.addEventListener?.("geometrychange", sync);
  return (naturalShows) => {
    natural = naturalShows;
    sync();
  };
}
