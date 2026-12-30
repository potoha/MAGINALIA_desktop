/**
 * Print view frame (印刷ビュー): the Vivliostyle page shown inside a sandboxed iframe of the main window.
 *
 * One frame lays out one document: the view makes a new frame for the next one (a layout cannot be stopped halfway).
 * It receives the export HTML by postMessage (never from the network), lays it out with the same engine
 * and version as the PDF writer, and reports the status back. The frame has no allow-same-origin, so it
 * cannot reach the app's data or API. Read only: nothing here writes or navigates.
 */
import { PageViewMode } from "@vivliostyle/core";
import { typesetPages } from "../../export-pdf/page/typeset-pages";

interface RenderMessage {
  readonly type: "maginalia-preview-render";
  readonly id: number;
  readonly html: string;
}

type Status =
  | { readonly type: "maginalia-preview-status"; readonly id: number; readonly state: "loading" }
  | { readonly type: "maginalia-preview-status"; readonly id: number; readonly state: "complete"; readonly pages: number }
  | { readonly type: "maginalia-preview-status"; readonly id: number; readonly state: "error"; readonly message: string };

const viewport = document.getElementById("vivliostyle-viewport") as HTMLElement;
/** Pages are measured while they are laid out, so the zoom waits until that is done. */
let laidOut = false;

function post(status: Status): void {
  window.parent.postMessage(status, "*");
}

/** Shrink the pages to the frame width (never enlarge), keeping a little room around them. */
function fitToWidth(): void {
  const page = viewport.querySelector<HTMLElement>("[data-vivliostyle-page-container]");
  if (!laidOut) return;
  viewport.style.zoom = "1";
  if (page === null) return;
  const width = page.getBoundingClientRect().width;
  if (width <= 0) return;
  viewport.style.zoom = String(Math.min(1, (window.innerWidth - 32) / width));
}

function render(message: RenderMessage): void {
  const { id } = message;
  post({ type: "maginalia-preview-status", id, state: "loading" });
  const documentObject = new DOMParser().parseFromString(message.html, "text/html");
  // One page per row: the frame stacks every page (see export-preview-frame.html), never a two-page spread.
  typesetPages(documentObject, { viewport, viewer: { pageViewMode: PageViewMode.SINGLE_PAGE } }).then((pages) => {
    laidOut = true;
    fitToWidth();
    post({ type: "maginalia-preview-status", id, state: "complete", pages });
  }, (error: unknown) => {
    post({ type: "maginalia-preview-status", id, state: "error", message: error instanceof Error ? error.message : "組版できませんでした" });
  });
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const data = event.data as Partial<RenderMessage> | null;
  if (data === null || typeof data !== "object" || data.type !== "maginalia-preview-render") return;
  if (typeof data.id !== "number" || typeof data.html !== "string") return;
  render(data as RenderMessage);
});
window.addEventListener("resize", fitToWidth);
// Links never navigate the frame.
document.addEventListener("click", (event) => {
  if ((event.target as Element | null)?.closest("a") !== null) event.preventDefault();
}, true);
post({ type: "maginalia-preview-status", id: 0, state: "loading" });
