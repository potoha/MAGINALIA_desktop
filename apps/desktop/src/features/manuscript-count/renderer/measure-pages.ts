/**
 * Lays an export HTML out once in the print view's own sandboxed frame and returns the number of pages.
 * The frame is thrown away afterwards, whatever happens, so the engine's memory goes with it.
 */
const TIMEOUT = 120_000;

export function measurePages(doc: Document, frameUrl: string, html: string, timeoutMs = TIMEOUT): Promise<number> {
  const view = doc.defaultView!;
  const frame = doc.createElement("iframe");
  frame.className = "manuscript-count-frame";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  return new Promise<number>((resolve, reject) => {
    const finish = (settle: () => void): void => {
      view.removeEventListener("message", receive);
      view.clearTimeout(timer);
      frame.remove();
      settle();
    };
    const fail = (message: string): void => finish(() => reject(new Error(message)));
    const receive = (event: MessageEvent): void => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as { type?: unknown; id?: unknown; state?: unknown; pages?: unknown; message?: unknown } | null;
      if (data === null || typeof data !== "object" || data.type !== "maginalia-preview-status") return;
      if (data.id === 0) frame.contentWindow?.postMessage({ type: "maginalia-preview-render", id: 1, html }, "*");
      else if (data.state === "complete" && typeof data.pages === "number" && data.pages > 0) { const count = data.pages; finish(() => resolve(count)); }
      else if (data.state === "complete") fail("ページがありませんでした");
      else if (data.state === "error") fail(typeof data.message === "string" ? data.message : "組版できませんでした");
    };
    const timer = view.setTimeout(() => fail("組版に時間がかかりすぎたため、やめました"), timeoutMs);
    view.addEventListener("message", receive);
    frame.src = frameUrl;
    doc.body.append(frame);
  });
}
