import { readFile } from "node:fs/promises";
import * as path from "node:path";
import type { BrowserWindow } from "electron";
import { strFromU8, unzipSync } from "fflate";
import { validateDocxArtifactFile } from "./export-docx";

const POLL_INTERVAL_MS = 25;
const STATE_TIMEOUT_MS = 20_000;

export const EXPORT_SMOKE_ANNOTATION_ID = "e5c6d7a8-9012-4b3c-8d7e-6f5a4b3c2d1e";
export const EXPORT_SMOKE_QUOTE = "これはExport smokeの解決済み引用です。";
export const EXPORT_SMOKE_DIRTY_CHILD_ANNOTATION_ID = "f6d7e8a9-0123-4c5d-9e8f-7a6b5c4d3e2f";
export const EXPORT_SMOKE_DIRTY_CHILD_QUOTE = "これはExport smokeの未保存子引用です。";
export const EXPORT_SMOKE_TITLE = "Export Smoke Book";
export const EXPORT_SMOKE_AUTHOR = "Export Smoke Author";
export const EXPORT_SMOKE_PAGE = "42";
export const EXPORT_SMOKE_CAPTURE_ID = "capture-export-smoke";

interface ExportRendererState {
  readonly smokeReady: boolean;
  readonly projectName: string;
  readonly activeFile: string | null;
  readonly text: string;
  readonly status: string;
  readonly saveEnabled: boolean;
  readonly exportStatus: string;
  readonly exportMessage: string;
  readonly exportEnabled: boolean;
  readonly exportPdfEnabled: boolean;
  readonly exportDocxEnabled: boolean;
  readonly exportSettings: {
    readonly available: boolean;
    readonly open: boolean;
    readonly paperSize: string;
    readonly orientation: string;
    readonly paragraphIndent: boolean;
    readonly header: { readonly left: string; readonly center: string; readonly right: string };
    readonly pageNumber: boolean;
  };
  readonly tabs: readonly { readonly name: string; readonly active: boolean }[];
}

/** What the read-only プレビュー (the export HTML in `#export-preview iframe.export-preview-frame`) shows. */
interface PreviewRendererState {
  /** `#export-preview` is shown and the source editor is hidden. */
  readonly visible: boolean;
  /** Any editable element in the preview host or the frame document. */
  readonly editable: boolean;
  readonly sandbox: string;
  /** Computed writing-mode of the frame document's root element. */
  readonly writingMode: string;
  /** h1-h6 of the frame document. */
  readonly headingTexts: readonly string[];
  readonly bodyText: string;
  readonly imageSources: readonly string[];
  readonly unresolvedMarks: readonly string[];
  readonly tableCount: number;
  readonly tableHeaderTexts: readonly string[];
  readonly tableBodyRowCount: number;
  readonly tableFirstRowCellCount: number;
  readonly hasExecutableScript: boolean;
}

const READ_STATE_SCRIPT = `(() => {
  const editor = document.querySelector("#editor");
  const project = document.querySelector("#workspace-document-name");
  const explorerTree = document.querySelector("#explorer-tree");
  const status = document.querySelector("#document-status");
  const save = document.querySelector("#save-markdown");
  const exportButton = document.querySelector("#export-markdown");
  const exportPdfButton = document.querySelector("#export-pdf");
  const exportDocxButton = document.querySelector("#export-docx");
  const exportSettingsPanel = document.querySelector("#export-settings-panel");
  const exportPaperSize = document.querySelector("#export-paper-size");
  const exportOrientation = document.querySelector("#export-orientation");
  const exportParagraphIndent = document.querySelector("#export-paragraph-indent");
  const exportHeaderLeft = document.querySelector("#export-header-left");
  const exportHeaderCenter = document.querySelector("#export-header-center");
  const exportHeaderRight = document.querySelector("#export-header-right");
  const exportPageNumber = document.querySelector("#export-page-number");
  const exportStatus = document.querySelector("#export-status");
  if (!editor || editor.dataset.smokeReady !== "project" || !project || !explorerTree
    || !status || !save || !exportButton || !exportPdfButton || !exportDocxButton || !exportSettingsPanel
    || !exportPaperSize || !exportOrientation || !exportParagraphIndent || !exportHeaderLeft
    || !exportHeaderCenter || !exportHeaderRight || !exportPageNumber || !exportStatus) return null;
  const active = [...explorerTree.querySelectorAll("button[data-explorer-file-id]")]
    .find((button) => button.getAttribute("aria-current") === "page");
  const tabs = [...document.querySelectorAll("#document-tabs .document-tab")].map((tab) => ({
    name: tab.querySelector(".document-tab-label")?.textContent ?? "",
    active: tab.classList.contains("active")
  }));
  return {
    smokeReady: true,
    projectName: project.textContent ?? "",
    activeFile: active?.dataset.explorerFileName ?? active?.textContent ?? null,
    text: editor.dataset.smokeText ?? "",
    status: status.dataset.state ?? "",
    saveEnabled: !save.disabled,
    exportStatus: exportStatus.dataset.state ?? "",
    exportMessage: exportStatus.textContent ?? "",
    exportEnabled: !exportButton.disabled,
    exportPdfEnabled: !exportPdfButton.disabled,
    exportDocxEnabled: !exportDocxButton.disabled,
    exportSettings: {
      available: exportSettingsPanel instanceof HTMLDetailsElement,
      open: exportSettingsPanel instanceof HTMLDetailsElement && exportSettingsPanel.open,
      paperSize: exportPaperSize instanceof HTMLSelectElement ? exportPaperSize.value : "",
      orientation: exportOrientation instanceof HTMLSelectElement ? exportOrientation.value : "",
      paragraphIndent: exportParagraphIndent instanceof HTMLInputElement && exportParagraphIndent.checked,
      header: {
        left: exportHeaderLeft instanceof HTMLInputElement ? exportHeaderLeft.value : "",
        center: exportHeaderCenter instanceof HTMLInputElement ? exportHeaderCenter.value : "",
        right: exportHeaderRight instanceof HTMLInputElement ? exportHeaderRight.value : ""
      },
      pageNumber: exportPageNumber instanceof HTMLInputElement && exportPageNumber.checked
    },
    tabs
  };
})()`;

// The flow iframe is `sandbox="allow-same-origin"` (no scripts), so the main window can read its document.
const READ_PREVIEW_SCRIPT = `(() => {
  const host = document.querySelector("#export-preview");
  const frame = host?.querySelector("iframe.export-preview-frame");
  const editor = document.querySelector("#editor");
  if (!(host instanceof HTMLElement) || !(frame instanceof HTMLIFrameElement) || !(editor instanceof HTMLElement)) return null;
  const doc = frame.contentDocument;
  // The frame has its own realm: its elements are not instances of this window's classes.
  if (doc === null || doc.body === null || doc.body.children.length === 0) return null;
  return {
    visible: !host.hidden && editor.hidden,
    editable: host.querySelector("[contenteditable]") !== null || doc.querySelector("[contenteditable]") !== null || doc.designMode === "on",
    sandbox: frame.getAttribute("sandbox") ?? "",
    writingMode: doc.defaultView.getComputedStyle(doc.documentElement).writingMode,
    headingTexts: [...doc.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((heading) => heading.textContent ?? ""),
    bodyText: doc.body.textContent ?? "",
    imageSources: [...doc.querySelectorAll("img")].map((image) => image.getAttribute("src") ?? ""),
    unresolvedMarks: [...doc.querySelectorAll(".preview-unresolved")].map((mark) => mark.textContent ?? ""),
    tableCount: doc.querySelectorAll("table").length,
    tableHeaderTexts: [...doc.querySelectorAll("table thead th")].map((cell) => cell.textContent ?? ""),
    tableBodyRowCount: doc.querySelectorAll("table tbody tr").length,
    tableFirstRowCellCount: doc.querySelector("table tbody tr")?.querySelectorAll("td").length ?? 0,
    hasExecutableScript: doc.querySelector("script") !== null
  };
})()`;

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function readState(window: BrowserWindow): Promise<ExportRendererState | null> {
  try {
    return await window.webContents.executeJavaScript(READ_STATE_SCRIPT, true) as ExportRendererState | null;
  } catch {
    return null;
  }
}

let lastPreviewError = "";

async function readPreviewState(window: BrowserWindow): Promise<PreviewRendererState | null> {
  try {
    return await window.webContents.executeJavaScript(READ_PREVIEW_SCRIPT, true) as PreviewRendererState | null;
  } catch (error) {
    lastPreviewError = String(error);
    return null;
  }
}

async function waitForState(
  window: BrowserWindow,
  predicate: (state: ExportRendererState) => boolean,
  description: string,
  timeoutMs = STATE_TIMEOUT_MS
): Promise<ExportRendererState> {
  const deadline = Date.now() + timeoutMs;
  let last: ExportRendererState | null = null;
  while (Date.now() < deadline) {
    last = await readState(window);
    if (last !== null && predicate(last)) return last;
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error(
    `Export smoke timed out waiting for ${description}. Last state: ${last ? JSON.stringify(last) : "unavailable"}.`
  );
}

async function waitForPreviewState(
  window: BrowserWindow,
  predicate: (state: PreviewRendererState) => boolean,
  description: string
): Promise<PreviewRendererState> {
  const deadline = Date.now() + STATE_TIMEOUT_MS;
  let last: PreviewRendererState | null = null;
  while (Date.now() < deadline) {
    last = await readPreviewState(window);
    if (last !== null && predicate(last)) return last;
    await delay(POLL_INTERVAL_MS);
  }
  const diagnostic = last !== null ? "" : await window.webContents.executeJavaScript(`(() => {
    const host = document.querySelector("#export-preview");
    const frame = host?.querySelector("iframe.export-preview-frame");
    return JSON.stringify({
      hostHidden: host?.hidden ?? null,
      frame: frame instanceof HTMLIFrameElement,
      bodyChildren: frame instanceof HTMLIFrameElement ? frame.contentDocument?.body?.children.length ?? null : null,
      bodyText: frame instanceof HTMLIFrameElement ? (frame.contentDocument?.body?.textContent ?? "").slice(0, 200) : null,
      notice: host?.querySelector(".export-preview-notice")?.textContent ?? null,
      status: host?.querySelector(".export-preview-status")?.textContent ?? null,
      editorHidden: document.querySelector("#editor")?.hidden ?? null
    });
  })()`, true).catch((error: unknown) => String(error)) as string;
  throw new Error(`Export smoke timed out waiting for ${description}. Last preview: ${last ? JSON.stringify(last) : `unavailable ${diagnostic} ${lastPreviewError}`}.`);
}

async function runScript(window: BrowserWindow, script: string, description: string): Promise<void> {
  const result = await window.webContents.executeJavaScript(script, true) as boolean;
  if (!result) throw new Error(`Export smoke ${description} was unavailable.`);
}

async function clickButton(window: BrowserWindow, selector: string, description: string): Promise<void> {
  await runScript(window, `(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  })()`, description);
}

async function clickFile(window: BrowserWindow, name: string): Promise<void> {
  await runScript(window, `(() => {
    const button = [...document.querySelectorAll("#explorer-tree button[data-explorer-file-id]")]
      .find((candidate) => candidate.dataset.explorerFileName === ${JSON.stringify(name)});
    if (!(button instanceof HTMLButtonElement)) return false;
    button.click();
    return true;
  })()`, `activate ${name}`);
}

async function editActive(window: BrowserWindow, suffix: string): Promise<void> {
  await runScript(window, `(() => {
    const editor = document.querySelector("#editor");
    if (!(editor instanceof HTMLElement)) return false;
    editor.dispatchEvent(new CustomEvent("maginalia-smoke-append", { detail: ${JSON.stringify(suffix)} }));
    return true;
  })()`, "edit active Markdown");
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Export smoke assertion failed: ${message}`);
}

function assertIncludes(value: string, expected: string, message: string): void {
  assert(value.includes(expected), `${message}: missing ${JSON.stringify(expected)}`);
}

/** Verify dirty active-session projection, ordinary Markdown output, and tab selection. */
export async function runExportSmoke(window: BrowserWindow, fixtureRoot: string): Promise<void> {
  const root = path.resolve(fixtureRoot);
  // Some developer hosts do not have Vivliostyle installed. This opt-in keeps
  // the Electron DOCX flow testable independently; the normal smoke still
  // requires and validates a real PDF.
  const skipPdf = process.env.MAGINALIA_EXPORT_SMOKE_SKIP_PDF === "1";
  const firstPath = path.join(root, "a.md");
  const secondPath = path.join(root, "b.md");
  const childPath = path.join(root, "child.md");
  const nestedPath = path.join(root, "nested.md");
  const initialFirst = await readFile(firstPath, "utf8");
  const initialSecond = await readFile(secondPath, "utf8");
  const initialChild = await readFile(childPath, "utf8");
  const initialNested = await readFile(nestedPath, "utf8");
  const quoteMarker = `<!-- maginalia:quote-ref v1 {"quoteId":"${EXPORT_SMOKE_ANNOTATION_ID}","mode":"normal"} -->`;
  const referenceStart = "<!-- maginalia:reference-list-start v1 -->";
  const referenceEnd = "<!-- maginalia:reference-list-end v1 -->";
  const dirtySentinel = "\n\nUnsaved export-only edit.\n";
  const dirtyChildSentinel = `\n\nUnsaved child composition edit.\n\n<!-- maginalia:quote-ref v1 {"quoteId":"${EXPORT_SMOKE_DIRTY_CHILD_ANNOTATION_ID}","mode":"normal"} -->\n`;

  await waitForState(window, (state) => state.smokeReady && state.status === "empty", "Project readiness");
  await clickButton(window, "#open-project", "open Project");
  const opened = await waitForState(
    window,
    (state) => state.projectName === path.basename(root)
      && state.activeFile === "a.md"
      && state.tabs.length === 1
      && state.tabs[0]?.active === true,
    "the first Markdown document"
  );
  assert(opened.saveEnabled === false, "initial document unexpectedly dirty");

  // The read-only プレビュー is a presentation projection of the export HTML: it must resolve the existing
  // quotation boundary, Synced Blocks and Project images without touching source text or becoming editable.
  const initialPreviewText = opened.text;
  await clickButton(window, "#document-preview-mode", "open プレビュー");
  const horizontal = await waitForPreviewState(
    window,
    (state) => state.visible
      && state.writingMode === "horizontal-tb"
      && state.headingTexts.includes("第二章")
      && state.headingTexts.some((text) => text.endsWith("第六級"))
      && state.bodyText.includes(EXPORT_SMOKE_QUOTE)
      && state.bodyText.includes("Synced child prose")
      && state.bodyText.includes("Nested synced prose")
      && state.tableCount === 1
      && state.tableBodyRowCount === 1
      && state.imageSources.length >= 2,
    "the resolved horizontal read-only プレビュー"
  );
  assert(horizontal.sandbox === "allow-same-origin", `the flow プレビュー frame was not scriptless (sandbox="${horizontal.sandbox}")`);
  assert(!horizontal.editable, "the read-only プレビュー contained editable content");
  assert(!horizontal.hasExecutableScript, "authoring HTML created an executable script in the プレビュー");
  assert(horizontal.bodyText.split(EXPORT_SMOKE_QUOTE).length - 1 >= 3, "the resolved quotation was not shown in the document and in both composed children");
  assert(!horizontal.bodyText.includes("Child local title"), "Synced Block projection exposed its child H1");
  assert(!horizontal.bodyText.includes("Nested local title"), "Synced Block projection exposed its nested child H1");
  assert(!horizontal.bodyText.includes("stale child reference"), "プレビュー retained a child-derived reference list");
  assert(!horizontal.bodyText.includes("maginalia:"), "プレビュー exposed a Maginalia marker");
  assert(horizontal.tableHeaderTexts.join("|") === "列一|列二|列三|列四|列五|列六|列七|列八", "Japanese table headers were not preserved structurally");
  assert(horizontal.tableFirstRowCellCount === 8, `the wide table lost cells (${horizontal.tableFirstRowCellCount})`);
  assert(horizontal.imageSources.every((source) => source.startsWith("data:image/")), `プレビュー images were not embedded as data URLs: ${JSON.stringify(horizontal.imageSources.map((source) => source.slice(0, 24)))}`);
  assert(horizontal.unresolvedMarks.some((mark) => mark.includes("missing.png")), `the missing image was not marked .preview-unresolved: ${JSON.stringify(horizontal.unresolvedMarks)}`);
  await clickButton(window, "#document-vertical", "switch the export direction to vertical");
  const vertical = await waitForPreviewState(
    window,
    (state) => state.visible && state.writingMode === "vertical-rl" && state.tableCount === 1 && state.imageSources.length >= 2,
    "the vertical read-only プレビュー"
  );
  assert(vertical.bodyText.includes("Synced child prose") && !vertical.editable, "the vertical プレビュー lost the composed children or became editable");
  await clickButton(window, "#document-horizontal", "switch the export direction back to horizontal");
  await waitForPreviewState(window, (state) => state.visible && state.writingMode === "horizontal-tb" && state.tableCount === 1, "the horizontal プレビュー restoration");
  await clickButton(window, "#document-edit-mode", "return to 書く");
  const afterPresentation = await waitForState(
    window,
    (state) => state.status === "saved" && !state.saveEnabled && state.text === initialPreviewText,
    "non-mutating プレビュー presentation"
  );
  assert(afterPresentation.text === initialPreviewText, "プレビュー changed authoring text");

  await editActive(window, dirtySentinel);
  const dirty = await waitForState(
    window,
    (state) => state.activeFile === "a.md"
      && state.status === "modified"
      && state.saveEnabled
      && state.exportEnabled
      && state.text.includes("Unsaved export-only edit."),
    "the dirty active document"
  );
  const dirtySnapshot = dirty.text;

  await clickFile(window, "child.md");
  await waitForState(
    window,
    (state) => state.activeFile === "child.md" && state.tabs.some((tab) => tab.name.startsWith("child.md") && tab.active),
    "the child source tab"
  );
  await editActive(window, dirtyChildSentinel);
  await waitForState(
    window,
    (state) => state.activeFile === "child.md" && state.text.includes("Unsaved child composition edit."),
    "the dirty child source session"
  );
  assert(await readFile(childPath, "utf8") === initialChild, "child edit reached disk before composition could capture its open session");
  await clickFile(window, "a.md");
  await waitForState(window, (state) => state.activeFile === "a.md", "the parent document after child editing");

  await clickButton(window, "#export-markdown", "export the dirty active document");
  const exportedA = await waitForState(
    window,
    (state) => state.exportStatus === "success"
      && state.status === "modified"
      && state.saveEnabled
      && state.text === dirtySnapshot,
    "the dirty document export"
  );
  assert(exportedA.exportMessage.includes("export-1.resolved.md"), "first export did not use the fixture output");
  const outputA = await readFile(path.join(root, "export-1.resolved.md"), "utf8");
  assertIncludes(outputA, `> ${EXPORT_SMOKE_QUOTE}`, "resolved quotation output");
  assertIncludes(outputA, `> ${EXPORT_SMOKE_DIRTY_CHILD_QUOTE}`, "dirty child-session quotation output");
  assertIncludes(outputA, `（${EXPORT_SMOKE_AUTHOR}『${EXPORT_SMOKE_TITLE}』Export Smoke Publisher、2024年、p.${EXPORT_SMOKE_PAGE}）`, "human-readable provenance output");
  assertIncludes(outputA, `- ${EXPORT_SMOKE_AUTHOR}『${EXPORT_SMOKE_TITLE}』 Export Smoke Publisher、2024。`, "bibliography output");
  assertIncludes(outputA, dirtySentinel.trim(), "dirty currentText output");
  assertIncludes(outputA, "Synced child prose", "composed child prose output");
  assertIncludes(outputA, "Nested synced prose", "composed nested child prose output");
  assertIncludes(outputA, "Unsaved child composition edit.", "dirty child-session composition output");
  assert(!outputA.includes("stale child reference"), "export retained a child-derived reference region");
  for (const forbidden of [
    quoteMarker,
    "maginalia:synced-block",
    referenceStart,
    referenceEnd,
    EXPORT_SMOKE_ANNOTATION_ID,
    EXPORT_SMOKE_DIRTY_CHILD_ANNOTATION_ID,
    EXPORT_SMOKE_CAPTURE_ID,
    "page-export-smoke",
    "source-page-internal",
    "book:isbn13:"
  ]) {
    assert(!outputA.includes(forbidden), `export leaked ${forbidden}`);
  }
  assert(await readFile(firstPath, "utf8") === initialFirst, "export changed the authoring file bytes");
  assert((await readFile(childPath, "utf8")).startsWith(initialChild), "export rewrote the child authoring source");
  assert(await readFile(nestedPath, "utf8") === initialNested, "export changed the nested authoring file bytes");
  assert(exportedA.status === "modified" && exportedA.saveEnabled, "export cleared the dirty state");

  await clickFile(window, "b.md");
  const openedB = await waitForState(
    window,
    (state) => state.activeFile === "b.md"
      && state.tabs.length >= 3
      && state.tabs.some((tab) => tab.name.startsWith("a.md") && !tab.active)
      && state.tabs.some((tab) => tab.name.startsWith("b.md") && tab.active),
    "the second active Markdown tab"
  );
  assert(openedB.text.includes("B-only document"), "second document was not active");

  const chosenSettings = {
    paperSize: "B4",
    orientation: "landscape",
    paragraphIndent: false,
    header: {
      left: "左側ヘッダー",
      center: "中央ヘッダー",
      right: "右側ヘッダー"
    },
    pageNumber: false
  } as const;
  await selectExportSettings(window, chosenSettings);
  const configured = await waitForState(
    window,
    (state) => state.exportSettings.available
      && state.exportSettings.open
      && state.exportSettings.paperSize === chosenSettings.paperSize
      && state.exportSettings.orientation === chosenSettings.orientation
      && state.exportSettings.paragraphIndent === chosenSettings.paragraphIndent
      && state.exportSettings.header.left === chosenSettings.header.left
      && state.exportSettings.header.center === chosenSettings.header.center
      && state.exportSettings.header.right === chosenSettings.header.right
      && state.exportSettings.pageNumber === chosenSettings.pageNumber,
    "selected Export presentation settings"
  );
  assert(configured.status === "saved" && !configured.saveEnabled, "changing Export settings dirtied the Markdown document");
  assert(configured.text.includes("B-only document"), "changing Export settings changed the active Markdown session");

  await clickButton(window, "#export-markdown", "export only the active second document");
  const exportedB = await waitForState(
    window,
    (state) => state.exportStatus === "success"
      && state.activeFile === "b.md"
      && state.text.includes("B-only document"),
    "the second document export"
  );
  assert(exportedB.exportMessage.includes("export-2.resolved.md"), "second export did not use the fixture output");
  const outputB = await readFile(path.join(root, "export-2.resolved.md"), "utf8");
  assertIncludes(outputB, "B-only document", "second document content");
  assertIncludes(outputB, "![PNG figure](assets/figure.png)", "single-file Markdown PNG reference");
  assertIncludes(outputB, "![[assets/写真 資料.jpg]]", "single-file Markdown Japanese JPEG reference");
  assertIncludes(outputB, "![[assets/図版 WebP.webp]]", "single-file Markdown WebP reference");
  for (const headerText of Object.values(chosenSettings.header)) {
    assert(!outputB.includes(headerText), "presentation header settings leaked into resolved Markdown output");
  }
  for (const forbidden of [EXPORT_SMOKE_QUOTE, EXPORT_SMOKE_TITLE, dirtySentinel.trim(), quoteMarker]) {
    assert(!outputB.includes(forbidden), `second export used inactive document content ${forbidden}`);
  }
  assert(await readFile(secondPath, "utf8") === initialSecond, "second export changed its authoring file");

  if (!skipPdf) {
    await clickButton(window, "#export-pdf", "export the active document as PDF");
    const exportedPdf = await waitForState(
      window,
      (state) => state.exportStatus === "success"
        && state.activeFile === "b.md"
        && state.exportMessage.includes("export-3.resolved.pdf"),
      "the PDF export",
      // Vivliostyle can need over a minute to launch its Chromium PDF engine
      // on a cold Windows host; keep that real process path inside a bound.
      120_000
    );
    assert(exportedPdf.exportPdfEnabled, "PDF export was not available for the active document");
    const pdf = await readFile(path.join(root, "export-3.resolved.pdf"));
    assert(pdf.length > 4 && pdf.subarray(0, 4).toString("ascii") === "%PDF", "PDF export did not create a real PDF artifact");
    const pdfImageObjects = pdf.toString("latin1").match(/\/Subtype\s*\/Image\b/gu) ?? [];
    assert(pdfImageObjects.length >= 3, `PDF did not embed all three Project images (${pdfImageObjects.length} image objects)`);
    assert(await readFile(secondPath, "utf8") === initialSecond, "PDF export changed its authoring file");
  }

  await clickButton(window, "#export-docx", "export the active document as DOCX");
  const docxNumber = skipPdf ? 3 : 4;
  const exportedDocx = await waitForState(
    window,
    (state) => state.exportStatus === "success"
      && state.activeFile === "b.md"
      && state.exportMessage.includes(`export-${docxNumber}.resolved.docx`),
    "the DOCX export"
  );
  assert(exportedDocx.exportDocxEnabled, "DOCX export was not available for the active document");
  const docxPath = path.join(root, `export-${docxNumber}.resolved.docx`);
  await validateDocxArtifactFile(docxPath);
  const docxParts = unzipSync(await readFile(docxPath));
  const documentXml = strFromU8(docxParts["word/document.xml"]!);
  const stylesXml = strFromU8(docxParts["word/styles.xml"]!);
  const relationshipsXml = strFromU8(docxParts["word/_rels/document.xml.rels"]!);
  const headerXml = strFromU8(docxParts["word/header1.xml"]!);
  const mediaParts = Object.keys(docxParts).filter((name) => name.startsWith("word/media/"));
  assert(documentXml.includes(`w:w="${Math.round(364 * 1440 / 25.4)}"`), "DOCX did not use the selected JIS B4 landscape width");
  assert(documentXml.includes(`w:h="${Math.round(257 * 1440 / 25.4)}"`), "DOCX did not use the selected JIS B4 landscape height");
  assert(documentXml.includes('w:orient="landscape"'), "DOCX did not use the selected landscape orientation");
  assert(!stylesXml.includes('w:firstLineChars="100"'), "DOCX ignored the selected paragraph-indent setting");
  assert(headerXml.includes("左側ヘッダー") && headerXml.includes("中央ヘッダー") && headerXml.includes("右側ヘッダー"), "DOCX did not receive all selected header slots");
  assert(docxParts["word/footer1.xml"] === undefined, "DOCX included a footer despite page numbers being disabled");
  assert(!relationshipsXml.includes("relationships/footer"), "DOCX retained a page-number footer relationship");
  assert(mediaParts.length === 3, `DOCX did not embed all three Project images (${mediaParts.length} media parts)`);
  assert((documentXml.match(/<w:drawing\b/gu) ?? []).length === 3, "DOCX did not place all three images in document order");
  assert((relationshipsXml.match(/relationships\/image/gu) ?? []).length === 3, "DOCX did not link all three embedded images");
  assert(await readFile(secondPath, "utf8") === initialSecond, "DOCX export changed its authoring file");
}

async function selectExportSettings(
  window: BrowserWindow,
  settings: {
    readonly paperSize: string;
    readonly orientation: string;
    readonly paragraphIndent: boolean;
    readonly header: { readonly left: string; readonly center: string; readonly right: string };
    readonly pageNumber: boolean;
  }
): Promise<void> {
  await runScript(window, `(() => {
    const panel = document.querySelector("#export-settings-panel");
    const paperSize = document.querySelector("#export-paper-size");
    const orientation = document.querySelector("#export-orientation");
    const paragraphIndent = document.querySelector("#export-paragraph-indent");
    const headerLeft = document.querySelector("#export-header-left");
    const headerCenter = document.querySelector("#export-header-center");
    const headerRight = document.querySelector("#export-header-right");
    const pageNumber = document.querySelector("#export-page-number");
    if (!(panel instanceof HTMLDetailsElement)
      || !(paperSize instanceof HTMLSelectElement)
      || !(orientation instanceof HTMLSelectElement)
      || !(paragraphIndent instanceof HTMLInputElement)
      || !(headerLeft instanceof HTMLInputElement)
      || !(headerCenter instanceof HTMLInputElement)
      || !(headerRight instanceof HTMLInputElement)
      || !(pageNumber instanceof HTMLInputElement)) return false;
    panel.open = true;
    paperSize.value = ${JSON.stringify(settings.paperSize)};
    paperSize.dispatchEvent(new Event("change", { bubbles: true }));
    orientation.value = ${JSON.stringify(settings.orientation)};
    orientation.dispatchEvent(new Event("change", { bubbles: true }));
    paragraphIndent.checked = ${JSON.stringify(settings.paragraphIndent)};
    paragraphIndent.dispatchEvent(new Event("change", { bubbles: true }));
    headerLeft.value = ${JSON.stringify(settings.header.left)};
    headerLeft.dispatchEvent(new Event("input", { bubbles: true }));
    headerCenter.value = ${JSON.stringify(settings.header.center)};
    headerCenter.dispatchEvent(new Event("input", { bubbles: true }));
    headerRight.value = ${JSON.stringify(settings.header.right)};
    headerRight.dispatchEvent(new Event("input", { bubbles: true }));
    pageNumber.checked = ${JSON.stringify(settings.pageNumber)};
    pageNumber.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`, "set Export presentation settings");
}
