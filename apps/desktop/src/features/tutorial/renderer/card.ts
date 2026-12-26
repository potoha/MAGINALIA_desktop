/**
 * The floating card. It never takes the focus or covers what it points at: it moves to a free corner, and the person
 * can drag it anywhere. Every button is a command, so the palette can do the same.
 */
import { TUTORIAL_BACK, TUTORIAL_BASICS, TUTORIAL_CLOSE, TUTORIAL_DO_IT, TUTORIAL_NEXT } from "../manifest";
import type { TutorialPicture, TutorialView } from "../shared/engine";

export interface TutorialCard {
  showLevels(): void;
  showStep(view: TutorialView): void;
  /** Keeps clear of `target`, unless the person has put the card somewhere. */
  place(target: DOMRect | null): void;
  dispose(): void;
}

const LEVELS = [
  { name: "初級", text: "はじめての画面に慣れる", command: null },
  { name: "基礎", text: "Project を作り、引用を入れて PDF にする（約 5 分）", command: TUTORIAL_BASICS },
  { name: "応用", text: "注・同期ブロック・版の管理など", command: null }
] as const;
const MARGIN = 20;

export function createCard(doc: Document, pictureUrl: (id: string) => string, run: (command: string) => void): TutorialCard {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (label: string, command: string, className = "tutorial-button"): HTMLButtonElement => {
    const made = make("button", className, label);
    made.type = "button";
    made.dataset.command = command;
    made.addEventListener("click", () => run(command));
    return made;
  };

  const card = make("section", "tutorial-card");
  card.setAttribute("popover", "manual");
  card.setAttribute("role", "region");
  card.setAttribute("aria-label", "チュートリアル");
  const head = make("div", "tutorial-head");
  const where = make("span", "tutorial-where");
  const close = button("×", TUTORIAL_CLOSE, "tutorial-close");
  close.setAttribute("aria-label", "チュートリアルを終わる");
  close.title = "チュートリアルを終わる";
  head.append(where, close);
  const bar = make("div", "tutorial-progress");
  const filled = make("span", "tutorial-progress-filled");
  bar.append(filled);
  const content = make("div", "tutorial-content");
  content.setAttribute("aria-live", "polite");
  const actions = make("div", "tutorial-actions");
  card.append(head, bar, content, actions);
  doc.body.append(card);
  card.showPopover();

  // The caret stays in the manuscript while the card is used.
  card.addEventListener("mousedown", (event) => event.preventDefault());

  // ------------------------------------------------------------ where it floats
  let moved = false;
  let corner = 0;
  /** A new step: back to the usual corner, if it is free. */
  let fresh = true;
  const put = (left: number, top: number): void => {
    const view = doc.defaultView!;
    card.style.left = `${Math.max(0, Math.min(left, view.innerWidth - card.offsetWidth))}px`;
    card.style.top = `${Math.max(0, Math.min(top, view.innerHeight - card.offsetHeight))}px`;
  };
  const corners = (): readonly (readonly [number, number])[] => {
    const view = doc.defaultView!;
    const right = view.innerWidth - card.offsetWidth - MARGIN;
    const bottom = view.innerHeight - card.offsetHeight - MARGIN * 2;
    return [[right, bottom], [MARGIN, bottom], [right, MARGIN * 3], [MARGIN, MARGIN * 3]];
  };
  const covers = ([left, top]: readonly [number, number], target: DOMRect): boolean =>
    left < target.right + MARGIN && left + card.offsetWidth > target.left - MARGIN && top < target.bottom + MARGIN && top + card.offsetHeight > target.top - MARGIN;
  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button") !== null) return;
    const box = card.getBoundingClientRect();
    const from = { x: event.clientX - box.left, y: event.clientY - box.top };
    head.setPointerCapture(event.pointerId);
    const move = (at: PointerEvent): void => { moved = true; card.dataset.dragging = ""; put(at.clientX - from.x, at.clientY - from.y); };
    const stop = (): void => {
      head.removeEventListener("pointermove", move);
      delete card.dataset.dragging;
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("lostpointercapture", stop, { once: true });
  });

  // ------------------------------------------------------------ pictures
  let slide = 0;
  let large = false;
  function drawPictures(pictures: readonly TutorialPicture[]): HTMLElement {
    const box = make("div", "tutorial-pictures");
    const draw = (): void => {
      const picture = pictures[slide]!;
      const image = make("img", "tutorial-picture");
      image.src = pictureUrl(picture.id);
      image.alt = picture.alt;
      const frame = make("button", "tutorial-picture-frame");
      frame.type = "button";
      frame.title = large ? "小さくする" : "大きく見る";
      frame.setAttribute("aria-label", `${picture.alt}（${frame.title}）`);
      frame.append(image);
      frame.addEventListener("click", () => { large = !large; draw(); });
      image.addEventListener("load", () => place(lastTarget));
      const turn = (label: string, by: number): HTMLButtonElement => {
        const made = make("button", "tutorial-button tutorial-turn", label);
        made.type = "button";
        made.disabled = slide + by < 0 || slide + by >= pictures.length;
        made.addEventListener("click", () => { slide += by; draw(); });
        return made;
      };
      const pager = make("div", "tutorial-pager");
      pager.append(turn("‹ 前の画面", -1), make("span", "tutorial-page", `${slide + 1} / ${pictures.length}`), turn("次の画面 ›", 1));
      card.toggleAttribute("data-large", large);
      box.replaceChildren(make("p", "tutorial-caption", `${slide + 1}. ${picture.caption}`), frame, pager);
      place(lastTarget);
    };
    draw();
    return box;
  }

  // ------------------------------------------------------------ what it says
  let drawn = "";
  let stepShown = "";
  let lastTarget: DOMRect | null = null;
  function place(target: DOMRect | null): void {
    lastTarget = target;
    if (card.dataset.dragging !== undefined) return;
    if (moved) { put(card.offsetLeft, card.offsetTop); return; }
    const all = corners();
    if (fresh) { fresh = false; corner = 0; }
    if (target !== null && covers(all[corner]!, target)) corner = Math.max(0, all.findIndex((at) => !covers(at, target)));
    put(...all[corner]!);
  }

  return {
    showLevels() {
      drawn = "";
      stepShown = "";
      large = false;
      card.removeAttribute("data-large");
      where.textContent = "チュートリアル";
      bar.hidden = true;
      const list = make("div", "tutorial-levels");
      for (const level of LEVELS) {
        const item = button("", level.command ?? "", "tutorial-level");
        item.disabled = level.command === null;
        item.append(make("strong", "", level.command === null ? `${level.name}（準備中）` : level.name), make("span", "", level.text));
        list.append(item);
      }
      content.replaceChildren(make("h2", "tutorial-title", "どこから始めますか"), list);
      actions.replaceChildren();
      place(null);
    },
    showStep(view) {
      const now = JSON.stringify(view);
      if (now === drawn) return;
      drawn = now;
      if (view.stepId !== stepShown) { slide = 0; large = false; fresh = true; stepShown = view.stepId; card.removeAttribute("data-large"); }
      const focused = card.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.command : undefined;
      card.dataset.step = view.stepId;
      where.textContent = view.chapter === null ? "チュートリアル（基礎）" : `${view.chapter + 1} / ${view.chapters.length}　${view.chapters[view.chapter]}`;
      bar.hidden = false;
      filled.style.width = `${Math.round(view.progress * 100)}%`;
      const parts: HTMLElement[] = [];
      if (view.praise !== "") parts.push(make("p", "tutorial-praise", `✓ ${view.praise}`));
      parts.push(make("h2", "tutorial-title", view.title), ...view.body.map((line) => make("p", "tutorial-line", line)));
      if (view.pictures.length > 0) parts.push(drawPictures(view.pictures));
      if (view.problem !== "") {
        const problem = make("p", "tutorial-problem", view.problem);
        problem.setAttribute("role", "alert");
        parts.push(problem);
      }
      content.replaceChildren(...parts);
      const buttons: HTMLButtonElement[] = [];
      if (view.canGoBack) buttons.push(button("もどる", TUTORIAL_BACK, "tutorial-button tutorial-quiet"));
      if (view.next !== null) buttons.push(button(view.next, TUTORIAL_NEXT, view.doIt === null ? "tutorial-button tutorial-primary" : "tutorial-button tutorial-quiet"));
      if (view.doIt !== null) buttons.push(button(view.busy ? "実行しています…" : view.doIt, TUTORIAL_DO_IT, "tutorial-button tutorial-primary"));
      for (const made of buttons) made.disabled = view.busy;
      actions.replaceChildren(...buttons);
      if (focused !== undefined) (buttons.find((made) => made.dataset.command === focused) ?? buttons.at(-1))?.focus();
      place(lastTarget);
    },
    place,
    dispose() { card.remove(); }
  };
}
