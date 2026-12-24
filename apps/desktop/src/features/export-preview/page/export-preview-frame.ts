/**
 * Print view frame (印刷ビュー): the Vivliostyle page shown inside a sandboxed iframe of the main window.
 *
 * It receives the export HTML by postMessage (never from the network), lays it out with the same engine
 * and version as the PDF writer, and reports the status back. The frame has no allow-same-origin, so it
 * cannot reach the app's data or API. Read only: nothing here writes or navigates.
 */
import { CoreViewer, ReadyState } from "@vivliostyle/core";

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
let viewer: CoreViewer | null = null;
let currentId = 0;
let pages = 0;

function post(status: Status): void {
  window.parent.postMessage(status, "*");
}

/** Shrink the pages to the frame width (never enlarge), keeping a little room around them. */
function fitToWidth(): void {
  const page = viewport.querySelector<HTMLElement>("[data-vivliostyle-page-container]");
  viewport.style.zoom = "1";
  if (page === null) return;
  const width = page.getBoundingClientRect().width;
  if (width <= 0) return;
  viewport.style.zoom = String(Math.max(0.1, Math.min(1, (window.innerWidth - 32) / width)));
}

function render(message: RenderMessage): void {
  currentId = message.id;
  pages = 0;
  post({ type: "maginalia-preview-status", id: message.id, state: "loading" });
  if (viewer !== null) {
    const previous = viewer as unknown as { dispose?: () => void; destroy?: () => void };
    try {
      if (typeof previous.dispose === "function") previous.dispose();
      else if (typeof previous.destroy === "function") previous.destroy();
    } catch {
      // Ignore teardown errors from an obsolete viewer instance.
    }
    viewer = null;
  }
  const documentObject = new DOMParser().parseFromString(message.html, "text/html");
  viewport.replaceChildren();
  viewer = new CoreViewer({ viewportElement: viewport, window }, {
    renderAllPages: true,
    autoResize: false,
    allowScripts: false,
    pageBorderWidth: 0
  });
  const id = message.id;
  viewer.addListener("error", (payload) => {
    if (id !== currentId) return;
    const content = payload.content as { error?: { message?: string } } | undefined;
    post({ type: "maginalia-preview-status", id, state: "error", message: content?.error?.message ?? "組版できませんでした" });
  });
  viewer.addListener("nav", (payload) => {
    if (id !== currentId) return;
    if (typeof payload.epageCount === "number") pages = payload.epageCount;
  });
  viewer.addListener("readystatechange", () => {
    if (id !== currentId || viewer?.readyState !== ReadyState.COMPLETE) return;
    fitToWidth();
    const rendered = viewport.querySelectorAll("[data-vivliostyle-page-container]").length;
    post({ type: "maginalia-preview-status", id, state: "complete", pages: Math.max(pages, rendered) });
  });
  viewer.loadDocument({ url: new URL("resolved.html", window.location.href).href }, { documentObject });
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
