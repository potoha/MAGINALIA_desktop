/**
 * Images in the CodeMirror live preview (EDT-14 size, EDT-16 drag and alignment, 2026-12-21).
 *
 * An image whose file the Project can show is drawn as the image itself, at its size (`![[図版.png|50%]]` is half the
 * line). Dragging the handle at its lower right corner changes the size; on release the size is written into the
 * reference as a percentage of the line (`|N%`), one edit and one undo. An image the Project cannot show (no Project
 * open, a missing file) stays the labelled chip.
 *
 * The alignment is not in the body: it is read from the front matter (`image-align`) and shown by aligning the line of
 * an image-only paragraph, as the typesetting does.
 */
import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import { describeMediaSize, findMediaReferences, type MediaSize, withMediaSize } from "../../image-size/shared/media-size";
import { IMAGE_ALIGN_LABELS, imageAlignFor, readImageAlignment, type ImageAlign, type ImageAlignment } from "../../image-size/shared/image-align";

/** target (as written in the reference) → a data URL the editor may show; a target that is absent is shown as a chip. */
export type MediaPreviewMap = ReadonlyMap<string, string>;

export const setMediaPreviewEffect = StateEffect.define<MediaPreviewMap>();

export const mediaPreviewField = StateField.define<MediaPreviewMap>({
  create: () => new Map(),
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setMediaPreviewEffect)) return effect.value;
    return value;
  }
});

/** Front matter is at the top; a long document is never read whole for it. */
const FRONT_MATTER_WINDOW = 16_000;

export function editorImageAlignment(state: EditorState): ImageAlignment {
  return readImageAlignment(state.doc.sliceString(0, Math.min(state.doc.length, FRONT_MATTER_WINDOW)));
}

export function editorImageAlign(state: EditorState, target: string): ImageAlign | null {
  return imageAlignFor(editorImageAlignment(state), target);
}

/** Smallest and largest size a drag can give, in percent of the line. */
export const DRAG_MIN_PERCENT = 5;
export const DRAG_MAX_PERCENT = 100;

/** The percentage a dragged width gives, rounded to whole percent and kept within 5–100. */
export function dragPercent(width: number, lineWidth: number): number {
  if (!(lineWidth > 0) || !Number.isFinite(width)) return DRAG_MAX_PERCENT;
  return Math.min(DRAG_MAX_PERCENT, Math.max(DRAG_MIN_PERCENT, Math.round((width / lineWidth) * 100)));
}

function sizeLabel(size: MediaSize | null): string {
  return size === null ? "" : describeMediaSize(size);
}

function placeCaretAfter(view: EditorView, element: HTMLElement): void {
  const from = view.posAtDOM(element);
  const reference = findMediaReferences(view.state.doc.sliceString(from, view.state.doc.lineAt(from).to)).find((item) => item.from === 0);
  view.dispatch({ selection: { anchor: from + (reference?.to ?? 0) } });
  view.focus();
}

function lineContentWidth(element: HTMLElement): number {
  const line = element.closest<HTMLElement>(".cm-line");
  if (line === null) return 0;
  const style = getComputedStyle(line);
  return line.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
}

/** Writes the dragged size into the reference that starts at the widget. */
function commitSize(view: EditorView, element: HTMLElement, percent: number): void {
  const from = view.posAtDOM(element);
  const line = view.state.doc.lineAt(from);
  const text = view.state.doc.sliceString(from, line.to);
  const reference = findMediaReferences(text).find((item) => item.from === 0);
  if (reference === undefined) return;
  const replacement = withMediaSize(text, reference, { kind: "percent", value: percent });
  if (replacement === text.slice(0, reference.to)) return;
  view.dispatch({
    changes: { from, to: from + reference.to, insert: replacement },
    selection: { anchor: from + replacement.length },
    userEvent: "input.maginalia"
  });
  view.focus();
}

export class ImageWidget extends WidgetType {
  public constructor(
    private readonly alt: string,
    private readonly target: string,
    private readonly size: MediaSize | null,
    private readonly dataUrl: string | undefined,
    private readonly align: ImageAlign | null
  ) { super(); }

  public override eq(other: ImageWidget): boolean {
    return other.alt === this.alt && other.target === this.target && sizeLabel(other.size) === sizeLabel(this.size)
      && other.dataUrl === this.dataUrl && other.align === this.align;
  }

  public override ignoreEvent(): boolean { return true; }

  public toDOM(view: EditorView): HTMLElement {
    return this.dataUrl === undefined ? this.chip(view) : this.image(view, this.dataUrl);
  }

  private describe(): string {
    const size = sizeLabel(this.size);
    const align = this.align === null ? "" : `、${IMAGE_ALIGN_LABELS[this.align]}`;
    return `画像：${this.target}${size.length > 0 ? `、大きさ ${size}` : ""}${align}`;
  }

  /** No file to show: the labelled chip (EDT-14). A click shows the notation. */
  private chip(view: EditorView): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-image";
    const size = sizeLabel(this.size);
    element.textContent = `🖼 ${this.alt.length > 0 ? this.alt : "画像"}${size.length > 0 ? `（${size}）` : ""}`;
    element.title = `${this.describe()}（クリックで記法が見えます。右クリックで大きさと揃えを変えられます。画像そのものは Project を開くと表示します）`;
    element.addEventListener("mousedown", (event) => {
      event.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(element) } });
      view.focus();
    });
    return element;
  }

  /** The image itself, with a drag handle (EDT-16). */
  private image(view: EditorView, dataUrl: string): HTMLElement {
    const frame = document.createElement("span");
    frame.className = `cm-md-image-frame${this.align === null ? "" : ` align-${this.align}`}`;
    frame.dataset["target"] = this.target;
    if (this.size?.kind === "percent") frame.style.width = `${this.size.value}%`;
    else if (this.size?.kind === "px") frame.style.width = `${this.size.width}px`;
    else frame.classList.add("natural");
    frame.title = `${this.describe()}（右下の角をドラッグして大きさを変えます。右クリックで大きさと揃え）`;
    const image = document.createElement("img");
    image.src = dataUrl;
    image.alt = this.alt;
    image.draggable = false;
    frame.append(image);
    const handle = document.createElement("span");
    handle.className = "cm-md-image-handle";
    handle.setAttribute("aria-label", "ドラッグして画像の大きさを変える");
    frame.append(handle);
    const badge = document.createElement("span");
    badge.className = "cm-md-image-size";
    badge.textContent = sizeLabel(this.size);
    badge.hidden = badge.textContent.length === 0;
    frame.append(badge);

    // A click (also a right click) puts the caret just after the image: the image stays, and its menu applies to it.
    frame.addEventListener("mousedown", (event) => {
      if (event.target === handle) return;
      event.preventDefault();
      placeCaretAfter(view, frame);
    });
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const lineWidth = lineContentWidth(frame);
      const startX = event.clientX;
      const startWidth = frame.getBoundingClientRect().width;
      // A centered image grows to both sides, so it follows the pointer at twice the distance.
      const factor = this.align === "center" ? 2 : this.align === "right" ? -1 : 1;
      let percent = dragPercent(startWidth, lineWidth);
      frame.classList.add("dragging");
      frame.classList.remove("natural");
      handle.setPointerCapture(event.pointerId);
      const move = (moveEvent: PointerEvent): void => {
        percent = dragPercent(startWidth + (moveEvent.clientX - startX) * factor, lineWidth);
        frame.style.width = `${percent}%`;
        badge.hidden = false;
        badge.textContent = `${percent}%`;
      };
      const end = (endEvent: PointerEvent): void => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        frame.classList.remove("dragging");
        if (endEvent.type === "pointerup") commitSize(view, frame, percent);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
    return frame;
  }
}
