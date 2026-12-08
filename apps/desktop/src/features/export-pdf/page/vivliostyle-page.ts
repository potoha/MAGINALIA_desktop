/**
 * Vivliostyle typesetting page (0.2.4, D-EXP-01: PDF engine = Vivliostyle).
 *
 * Runs inside the isolated, hidden PDF BrowserWindow. The main process writes a
 * host HTML that sets `window.__MAGINALIA_VIVLIOSTYLE_INPUT__` (the resolved
 * export document as a string) and then loads this bundle. Vivliostyle lays out
 * every page in this window, and the main process prints the result with
 * Chromium's `printToPDF({ preferCSSPageSize: true })`, so the same engine is
 * used in development and in the packaged app.
 */
import { CoreViewer, ReadyState } from "@vivliostyle/core";

type VivliostyleStatus =
  | { readonly state: "loading" }
  | { readonly state: "complete"; readonly pages: number }
  | { readonly state: "error"; readonly message: string };

interface VivliostyleWindow extends Window {
  __MAGINALIA_VIVLIOSTYLE_INPUT__?: string;
  __MAGINALIA_VIVLIOSTYLE_STATUS__?: VivliostyleStatus;
}

const host = window as VivliostyleWindow;

function setStatus(status: VivliostyleStatus): void {
  host.__MAGINALIA_VIVLIOSTYLE_STATUS__ = status;
}

function start(): void {
  setStatus({ state: "loading" });
  const input = host.__MAGINALIA_VIVLIOSTYLE_INPUT__;
  const viewport = document.getElementById("vivliostyle-viewport");
  if (typeof input !== "string" || viewport === null) {
    setStatus({ state: "error", message: "The Vivliostyle page did not receive its document." });
    return;
  }
  const documentObject = new DOMParser().parseFromString(input, "text/html");
  // printToPDF writes this page's title as the PDF's Title (otherwise it would be the temporary host file name).
  const heading = documentObject.querySelector("h1, h2, h3")?.textContent?.replace(/\s+/gu, " ").trim();
  document.title = documentObject.title.trim() || heading || "MAGINALIA";
  const viewer = new CoreViewer({ viewportElement: viewport, window }, {
    renderAllPages: true,
    autoResize: false,
    allowScripts: false,
    pageBorderWidth: 0
  });
  let pages = 0;
  viewer.addListener("error", (payload) => {
    const content = payload.content as { error?: { message?: string } } | undefined;
    setStatus({ state: "error", message: content?.error?.message ?? "Vivliostyle could not lay out the document." });
  });
  viewer.addListener("nav", (payload) => {
    if (typeof payload.epageCount === "number") pages = payload.epageCount;
  });
  viewer.addListener("readystatechange", () => {
    if (viewer.readyState === ReadyState.COMPLETE && host.__MAGINALIA_VIVLIOSTYLE_STATUS__?.state !== "error") {
      const rendered = document.querySelectorAll("[data-vivliostyle-page-container]").length;
      setStatus({ state: "complete", pages: Math.max(pages, rendered) });
    }
  });
  viewer.loadDocument({ url: new URL("resolved.html", window.location.href).href }, { documentObject });
}

start();
