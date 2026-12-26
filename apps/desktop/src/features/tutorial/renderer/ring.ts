/** The ring around the thing to press. It takes no clicks and says nothing: the card names the button in words. */
import type { TutorialTarget } from "../shared/engine";

/** On screen and pressable. */
const shown = (element: Element): boolean => {
  const box = element.getBoundingClientRect();
  return !(element as HTMLButtonElement).disabled && box.width > 0 && box.height > 0 && (element as HTMLElement).checkVisibility({ visibilityProperty: true, opacityProperty: true });
};

export function findTarget(doc: Document, targets: readonly TutorialTarget[]): HTMLElement | null {
  for (const target of targets) {
    for (const element of doc.querySelectorAll<HTMLElement>(target.selector)) {
      if (element.closest(".tutorial-card") === null && (target.text === undefined || (target.row === undefined ? element : element.closest(target.row))?.textContent?.includes(target.text) === true) && shown(element)) return element;
    }
  }
  return null;
}

export interface TutorialRing { show(element: HTMLElement | null): void; dispose(): void }

export function createRing(doc: Document): TutorialRing {
  const ring = doc.createElement("div");
  ring.className = "tutorial-ring";
  ring.setAttribute("popover", "manual");
  ring.setAttribute("aria-hidden", "true");
  doc.body.append(ring);
  let around: HTMLElement | null = null;
  return {
    show(element) {
      if (element === null) {
        around = null;
        if (ring.matches(":popover-open")) ring.hidePopover();
        return;
      }
      if (element !== around) element.scrollIntoView({ block: "nearest", inline: "nearest" });
      around = element;
      const box = element.getBoundingClientRect();
      const gap = 4;
      ring.style.left = `${box.left - gap}px`;
      ring.style.top = `${box.top - gap}px`;
      ring.style.width = `${box.width + gap * 2}px`;
      ring.style.height = `${box.height + gap * 2}px`;
      if (!ring.matches(":popover-open")) ring.showPopover();
    },
    dispose() { ring.remove(); }
  };
}
