/**
 * The notice shown when a title is reached: lower right, a few seconds, one at a time. It never takes the focus or
 * the keyboard, so writing (and an IME composition) goes on. Clicking it opens the titles.
 */
import type { Achievement } from "../shared/achievements";
import { el, sealElement, tierLabel } from "./dom";

const SHOW_MS = 6_000;
/** More than this at once (a large paste) is told in one notice. */
const MAX_SEPARATE = 3;

export interface TitleNotices {
  readonly announce: (achievements: readonly Achievement[]) => void;
  readonly clear: () => void;
  readonly dispose: () => void;
}

export function createTitleNotices(doc: Document, openTitles: () => void): TitleNotices {
  // The live region must exist before its text changes to be read out.
  const region = el(doc, "div", "writing-stats-notices");
  region.setAttribute("role", "status");
  doc.body.append(region);
  const queue: (() => HTMLElement)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const next = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const make = queue.shift();
    region.replaceChildren(...(make === undefined ? [] : [make()]));
    if (make !== undefined) timer = setTimeout(next, SHOW_MS);
  };
  const clear = (): void => { queue.length = 0; next(); };
  const notice = (achievement: Achievement, heading: string, title: string, rule: string): HTMLElement => {
    const card = el(doc, "div", "writing-stats-notice");
    const text = el(doc, "div", "writing-stats-notice-text");
    text.append(el(doc, "span", "writing-stats-notice-heading", heading), el(doc, "strong", undefined, title), el(doc, "span", "writing-stats-notice-rule", rule));
    const face = el(doc, "button", "writing-stats-notice-open");
    face.type = "button";
    face.title = "称号を見る";
    // Keep the caret in the manuscript when the notice is pressed or closed.
    card.addEventListener("mousedown", (event) => event.preventDefault());
    face.addEventListener("click", () => { clear(); openTitles(); });
    face.append(sealElement(doc, achievement, true), text);
    const close = el(doc, "button", "writing-stats-notice-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "この知らせを閉じる");
    close.addEventListener("click", next);
    card.append(face, close);
    return card;
  };
  return {
    announce(achievements) {
      if (achievements.length === 0) return;
      if (achievements.length > MAX_SEPARATE) {
        queue.push(() => notice(achievements[0]!, "称号を得ました", `${achievements.length} 個の称号`, achievements.map((entry) => entry.title).join("、")));
      } else {
        for (const entry of achievements) queue.push(() => notice(entry, `称号を得ました（${tierLabel(entry)}）`, entry.title, entry.rule));
      }
      if (timer === null) next();
    },
    clear,
    dispose() { queue.length = 0; if (timer !== null) clearTimeout(timer); region.remove(); }
  };
}
