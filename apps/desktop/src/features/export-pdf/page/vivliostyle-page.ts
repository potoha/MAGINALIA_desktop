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
import { typesetPages } from "./typeset-pages";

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
  typesetPages(documentObject, { viewport }).then(
    (pages) => setStatus({ state: "complete", pages }),
    (error: unknown) => setStatus({ state: "error", message: error instanceof Error ? error.message : "Vivliostyle could not lay out the document." })
  );
}

start();
