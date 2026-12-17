import * as path from "node:path";
import { readFile } from "node:fs/promises";
import type { BrowserWindow } from "electron";

const POLL_MS = 25;
const TIMEOUT_MS = 20_000;

interface State {
  readonly ready: boolean;
  readonly active: string | null;
  readonly text: string;
  readonly status: string;
  readonly tabs: readonly string[];
  /** プレビュー (the read-only export flow view) is the open view mode and its host is shown. */
  readonly preview: boolean;
}

const READ_STATE = `(() => {
  const editor = document.querySelector("#editor");
  const status = document.querySelector("#document-status");
  const active = [...document.querySelectorAll("#explorer-tree button[data-explorer-file-id]")].find((item) => item.getAttribute("aria-current") === "page");
  if (!(editor instanceof HTMLElement) || editor.dataset.smokeReady !== "project" || !(status instanceof HTMLElement)) return null;
  return { ready: true, active: active?.dataset.explorerFileName ?? null, text: editor.dataset.smokeText ?? "", status: status.dataset.state ?? "", tabs: [...document.querySelectorAll("#document-tabs .document-tab-label")].map((item) => item.textContent ?? ""), preview: document.querySelector("#document-preview-mode")?.getAttribute("aria-pressed") === "true" && document.querySelector("#export-preview")?.hidden === false };
})()`;

const delay = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function state(window: BrowserWindow): Promise<State | null> {
  try { return await window.webContents.executeJavaScript(READ_STATE, true) as State | null; } catch { return null; }
}

async function waitFor(window: BrowserWindow, predicate: (value: State) => boolean, description: string): Promise<State> {
  const deadline = Date.now() + TIMEOUT_MS;
  let last: State | null = null;
  while (Date.now() < deadline) {
    last = await state(window);
    if (last !== null && predicate(last)) return last;
    await delay(POLL_MS);
  }
  throw new Error(`G smoke timed out waiting for ${description}: ${last === null ? "unavailable" : JSON.stringify(last)}`);
}

async function script(window: BrowserWindow, source: string, description: string): Promise<void> {
  if (!await window.webContents.executeJavaScript(source, true) as boolean) throw new Error(`G smoke ${description} was unavailable.`);
}

async function waitForScript(window: BrowserWindow, source: string, description: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await window.webContents.executeJavaScript(source, true) as boolean) return;
    await delay(POLL_MS);
  }
  throw new Error(`G smoke timed out waiting for ${description}.`);
}

/**
 * A script that is true once the read-only プレビュー frame (the export HTML, `sandbox="allow-same-origin"`, so the main window
 * can read it) shows a document for which `condition` holds. `doc` is the frame document and `text` its body text.
 */
function previewFrame(condition: string): string {
  return `(() => {
    const frame = document.querySelector('#export-preview iframe.export-preview-frame');
    const doc = frame instanceof HTMLIFrameElement ? frame.contentDocument : null;
    // The frame has its own realm: its elements are not instances of this window's classes.
    if (doc === null || doc.body === null || doc.body.children.length === 0) return false;
    const text = doc.body.textContent ?? '';
    return (${condition});
  })()`;
}

/**
 * Open the Project link on the line that holds [[b.md|Open B]] through the Command Palette command "Open Internal Link at Cursor".
 * The caret is placed with a real mouse click on that editor line (書く view); the renderer keeps no click-to-open path for links.
 */
async function openInternalLinkAtCaret(window: BrowserWindow, description: string): Promise<void> {
  await waitForScript(window, `document.querySelector('#document-edit-mode')?.getAttribute('aria-pressed') === 'true'`, `${description}: 書く view`);
  await waitForScript(window, `[...document.querySelectorAll('.maginalia-cm6 .cm-line')].some((item) => item.textContent?.includes('b.md') || item.textContent?.includes('Open B'))`, `${description}: link line`);
  const point = await window.webContents.executeJavaScript(`(() => {
    const line = [...document.querySelectorAll('.maginalia-cm6 .cm-line')].find((item) => item.textContent?.includes('b.md') || item.textContent?.includes('Open B'));
    if (!(line instanceof HTMLElement)) return null;
    line.scrollIntoView({ block: 'center' });
    const bounds = line.getBoundingClientRect();
    return { x: Math.floor(bounds.left + 3), y: Math.floor(bounds.top + bounds.height / 2) };
  })()`, true) as { readonly x: number; readonly y: number } | null;
  if (point === null) throw new Error(`G smoke ${description}: the link line was unavailable.`);
  await delay(100);
  window.webContents.sendInputEvent({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseUp", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await delay(150);
  await script(window, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); true`, `${description}: open Palette`);
  await script(window, `(() => { const input = document.querySelector(".command-palette input"); if (!(input instanceof HTMLInputElement)) return false; input.value = "Open Internal Link at Cursor"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`, `${description}: search Palette`);
  await waitForScript(window, `(() => {
    const result = document.querySelector('.command-palette-item[data-command-id="maginalia.link.openInternalAtCursor"]');
    if (!(result instanceof HTMLElement)) return false;
    result.click();
    return true;
  })()`, `${description}: Open Internal Link at Cursor in the Palette`);
}

/** Real Electron coverage of G's command/read-only-preview/link/search seams. */
export async function runGSmoke(window: BrowserWindow, fixtureRoot: string): Promise<void> {
  const initialC = await readFile(path.join(fixtureRoot, "c.md"), "utf8");
  await window.webContents.executeJavaScript("document.body?.offsetWidth ?? 0", true);
  await script(window, `(() => { const overflow = document.querySelector("#project-overflow"); const open = document.querySelector("#open-project"); if (!(overflow instanceof HTMLButtonElement) || !(open instanceof HTMLButtonElement)) return false; overflow.click(); open.click(); return true; })()`, "open Project");
  await waitFor(window, (value) => value.ready && value.active === "a.md", "A open");

  await script(window, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true, cancelable: true })); true`, "Ctrl+1");
  await waitFor(window, (value) => value.text.startsWith("# "), "heading command");
  await script(window, `(() => { const undo = document.querySelector('[data-command-id="maginalia.editor.undo"]'); if (!(undo instanceof HTMLButtonElement)) return false; undo.click(); return true; })()`, "Undo command surface");
  await waitFor(window, (value) => !value.text.startsWith("# "), "undo restores source");
  await script(window, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true, cancelable: true })); true`, "Ctrl+1 again");
  await waitFor(window, (value) => value.text.startsWith("# "), "heading command before Save");
  await script(window, `(() => { const save = document.querySelector('#save-markdown[data-command-id="maginalia.document.save"]'); if (!(save instanceof HTMLButtonElement)) return false; window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); return true; })()`, "Save shortcut command");
  await waitFor(window, (value) => value.status === "saved", "Save shortcut completes");
  await script(window, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "0", ctrlKey: true, bubbles: true, cancelable: true })); true`, "Ctrl+0");
  await waitFor(window, (value) => !value.text.startsWith("# ") && value.status === "modified", "paragraph command after Save");
  await script(window, `(() => { const save = document.querySelector('#save-markdown[data-command-id="maginalia.document.save"]'); if (!(save instanceof HTMLButtonElement) || save.disabled) return false; save.click(); return true; })()`, "Save button command");
  await waitFor(window, (value) => value.status === "saved", "Save button completes");

  await script(window, `(() => {
    const show = document.querySelector('#activity-view-properties');
    const panel = document.querySelector('#properties-panel');
    const form = document.querySelector('#properties-form');
    const title = document.querySelector('#properties-title');
    const author = document.querySelector('#properties-author');
    const tags = document.querySelector('#properties-tags');
    const type = document.querySelector('#properties-type');
    const created = document.querySelector('#properties-created');
    if (!(show instanceof HTMLButtonElement) || !(panel instanceof HTMLElement) || !(form instanceof HTMLFormElement)
      || !(title instanceof HTMLInputElement) || !(author instanceof HTMLInputElement) || !(tags instanceof HTMLTextAreaElement)
      || !(type instanceof HTMLSelectElement) || !(created instanceof HTMLInputElement)) return false;
    show.click();
    title.value = 'A Metadata Title'; title.dispatchEvent(new Event('input', { bubbles: true }));
    author.value = '未田3字'; author.dispatchEvent(new Event('input', { bubbles: true }));
    tags.value = '俳句\\n受容美学'; tags.dispatchEvent(new Event('input', { bubbles: true }));
    type.value = 'draft'; type.dispatchEvent(new Event('change', { bubbles: true }));
    created.value = '2026-10-04'; created.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return panel.classList.contains('view-panel-active');
  })()`, "apply Properties through its canonical command");
  await waitFor(window, (value) => value.text.includes('title: A Metadata Title') && value.text.includes('author: 未田3字') && value.text.includes('  - 俳句'), "Properties reaches the active Markdown session");
  await script(window, `(() => {
    const title = document.querySelector('#properties-title');
    if (!(title instanceof HTMLInputElement)) return false;
    title.value = 'Unapplied Properties Title'; title.dispatchEvent(new Event('input', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true }));
    return true;
  })()`, "keep dirty Properties input while prose source changes");
  await waitForScript(window, `(() => {
    const title = document.querySelector('#properties-title');
    const apply = document.querySelector('#properties-apply');
    const reload = document.querySelector('#properties-reload');
    const status = document.querySelector('#properties-status');
    return title instanceof HTMLInputElement && title.value === 'Unapplied Properties Title'
      && apply instanceof HTMLButtonElement && apply.disabled
      && reload instanceof HTMLButtonElement && !reload.disabled
      && status?.textContent?.includes('unapplied Properties changes are preserved');
  })()`, "dirty Properties form becomes stale without losing input");
  await script(window, `(() => { const reload = document.querySelector('#properties-reload'); if (!(reload instanceof HTMLButtonElement) || reload.disabled) return false; reload.click(); return true; })()`, "reload stale Properties through its canonical command");
  await waitForScript(window, `(() => {
    const title = document.querySelector('#properties-title');
    const reload = document.querySelector('#properties-reload');
    return title instanceof HTMLInputElement && title.value === 'A Metadata Title'
      && reload instanceof HTMLButtonElement && reload.disabled;
  })()`, "Reload Properties discards only the stale UI form");
  await script(window, `(() => { const preview = document.querySelector('#document-preview-mode'); if (!(preview instanceof HTMLButtonElement)) return false; preview.click(); return true; })()`, "open プレビュー after Properties apply");
  await waitFor(window, (value) => value.preview, "Properties プレビュー");
  await waitForScript(window, previewFrame(`!text.includes('type: draft') && text.includes('A document.')`), "プレビュー hides front matter while retaining prose");
  await script(window, `(() => { const preview = document.querySelector('#export-preview'); return preview instanceof HTMLElement && preview.querySelector('[contenteditable]') === null && document.querySelector('#editor')?.hidden === true; })()`, "プレビュー is read only and hides the source editor");
  await script(window, `(() => { const edit = document.querySelector('#document-edit-mode'); if (!(edit instanceof HTMLButtonElement)) return false; edit.click(); return true; })()`, "return to Edit after Properties Preview");

  await script(window, `(() => { const table = document.querySelector('[data-command-id="maginalia.editor.insertTable"]'); if (!(table instanceof HTMLButtonElement)) return false; table.click(); return true; })()`, "insert table through canonical command");
  await waitFor(window, (value) => value.text.includes("| Column 1 | Column 2 |"), "table command updates Markdown session");

  // The 横書き/縦書き commands change the export direction (the one source of truth) and show it in the read-only プレビュー.
  const beforeDirection = await waitFor(window, (value) => !value.preview, "書く view before the export direction change");
  await script(window, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); true`, "open Palette");
  await script(window, `(() => { const input = document.querySelector(".command-palette input"); if (!(input instanceof HTMLInputElement)) return false; input.value = "vertical"; input.dispatchEvent(new Event("input", { bubbles: true })); const result = document.querySelector('.command-palette-item[data-command-id="maginalia.renderer.setVertical"]'); if (!(result instanceof HTMLElement)) return false; result.click(); return true; })()`, "execute vertical Palette command");
  await waitFor(window, (value) => value.preview, "プレビュー opened by the export direction command");
  await waitForScript(window, `document.querySelector('#document-vertical')?.getAttribute('aria-pressed') === 'true'`, "vertical export direction button");
  await waitForScript(window, previewFrame(`doc.defaultView.getComputedStyle(doc.documentElement).writingMode === 'vertical-rl' && text.includes('A document.')`), "vertical プレビュー without source mutation");
  const afterVertical = await state(window);
  if (afterVertical?.text !== beforeDirection.text) throw new Error("Changing the export direction mutated the Markdown source.");
  await script(window, `(() => { const horizontal = document.querySelector('#document-horizontal'); if (!(horizontal instanceof HTMLButtonElement)) return false; horizontal.click(); return true; })()`, "switch the export direction back to horizontal");
  await waitForScript(window, previewFrame(`doc.defaultView.getComputedStyle(doc.documentElement).writingMode === 'horizontal-tb'`), "horizontal プレビュー");
  await script(window, `(() => { const edit = document.querySelector("#document-edit-mode"); if (!(edit instanceof HTMLButtonElement)) return false; edit.click(); return true; })()`, "return to 書く after the export direction change");
  await waitFor(window, (value) => !value.preview && value.text === beforeDirection.text, "書く view with unchanged source");

  await script(window, `(() => {
    const title = document.querySelector('#properties-title');
    if (!(title instanceof HTMLInputElement)) return false;
    title.value = 'Pending A Properties'; title.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`, "dirty the A Properties form before opening a link");
  await openInternalLinkAtCaret(window, "open internal link while A Properties form is dirty");
  await waitFor(window, (value) => value.active === "b.md" && value.tabs.length === 2, "B opens once in a tab");
  await waitForScript(window, `(() => {
    const title = document.querySelector('#properties-title');
    const apply = document.querySelector('#properties-apply');
    const reload = document.querySelector('#properties-reload');
    const name = document.querySelector('#properties-document-name');
    return title instanceof HTMLInputElement && title.value === 'Pending A Properties'
      && apply instanceof HTMLButtonElement && apply.disabled
      && reload instanceof HTMLButtonElement && !reload.disabled
      && name?.textContent?.includes('a.md');
  })()`, "dirty A Properties form does not attach to B");
  await script(window, `(() => { const tab = [...document.querySelectorAll("#document-tabs .document-tab")].find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("a.md")); const button = tab?.querySelector(".document-tab-label"); if (!(button instanceof HTMLButtonElement)) return false; button.click(); return true; })()`, "return to A");
  await waitFor(window, (value) => value.active === "a.md", "A active again");
  await waitForScript(window, `(() => {
    const title = document.querySelector('#properties-title');
    const apply = document.querySelector('#properties-apply');
    const reload = document.querySelector('#properties-reload');
    const name = document.querySelector('#properties-document-name');
    return title instanceof HTMLInputElement && title.value === 'Pending A Properties'
      && apply instanceof HTMLButtonElement && apply.disabled
      && reload instanceof HTMLButtonElement && !reload.disabled
      && name?.textContent?.includes('a.md');
  })()`, "returning to A preserves its stale Properties form");
  await script(window, `(() => { const reload = document.querySelector('#properties-reload'); if (!(reload instanceof HTMLButtonElement) || reload.disabled) return false; reload.click(); return true; })()`, "discard stale A Properties only through Reload");
  await waitForScript(window, `(() => {
    const title = document.querySelector('#properties-title');
    const reload = document.querySelector('#properties-reload');
    return document.querySelector('#properties-document-name')?.textContent === 'a.md'
      && title instanceof HTMLInputElement && title.value === 'A Metadata Title'
      && reload instanceof HTMLButtonElement && reload.disabled;
  })()`, "Reload binds clean Properties to A source");
  await openInternalLinkAtCaret(window, "activate existing internal link target");
  await waitFor(window, (value) => value.active === "b.md" && value.tabs.length === 2, "existing B tab activated without duplicate");

  await script(window, `(() => {
    const edit = document.querySelector('#document-edit-mode');
    const parent = [...document.querySelectorAll('#document-tabs .document-tab')].find((item) => item.querySelector('.document-tab-label')?.textContent?.startsWith('a.md'))?.querySelector('.document-tab-label');
    const source = [...document.querySelectorAll('#explorer-tree button[data-explorer-file-id]')].find((item) => item.dataset.explorerFileName === 'chapter.md');
    const editor = document.querySelector('#editor');
    if (!(edit instanceof HTMLButtonElement) || !(parent instanceof HTMLButtonElement) || !(source instanceof HTMLElement) || !(editor instanceof HTMLElement)
      || typeof DataTransfer !== 'function' || typeof DragEvent !== 'function') return false;
    parent.click(); edit.click();
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    editor.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    editor.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`, "drag Project document into authoring source as a Synced Block");
  await waitFor(window, (value) => value.active === "a.md" && value.text.includes('maginalia:synced-block v1 {"target":"chapter.md"}'), "Synced Block marker remains durable parent source");
  await script(window, `(() => {
    const source = [...document.querySelectorAll('#document-tabs .document-tab')].find((item) => item.querySelector('.document-tab-label')?.textContent?.startsWith('b.md'));
    const editor = document.querySelector('#editor');
    if (!(source instanceof HTMLElement) || !(editor instanceof HTMLElement) || typeof DataTransfer !== 'function' || typeof DragEvent !== 'function') return false;
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    if (transfer.getData('application/x-maginalia-project-document').includes('project-root')) return false;
    editor.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`, "drag a Project-backed tab into authoring source without an absolute-path payload");
  await waitFor(window, (value) => value.text.includes('maginalia:synced-block v1 {"target":"b.md"}'), "Project-tab drag inserts only a durable marker");
  await waitForScript(window, `(() => {
    const bodies = [...document.querySelectorAll('.maginalia-cm6 .cm-mg-synced-card .cm-mg-synced-body')];
    return bodies.some((body) => body.textContent?.includes('Chapter prose.') && body.textContent?.includes('Section prose.')
      && !body.textContent?.includes('title: Chapter') && body.querySelector('h1') === null);
  })()`, "the 書く Synced Block card composes nested child Markdown without front matter or first H1");
  await script(window, `(() => { const preview = document.querySelector('#document-preview-mode'); if (!(preview instanceof HTMLButtonElement)) return false; preview.click(); return true; })()`, "open composed プレビュー");
  await waitForScript(window, previewFrame(`text.includes('Chapter prose.') && text.includes('Section prose.') && !text.includes('title: Chapter') && !text.includes('maginalia:synced-block') && ![...doc.querySelectorAll('h1')].some((heading) => heading.textContent === 'Chapter' || heading.textContent === 'Section')`), "compose nested child Markdown in プレビュー without front matter or first H1");
  await script(window, `(() => { const edit = document.querySelector('#document-edit-mode'); if (!(edit instanceof HTMLButtonElement)) return false; edit.click(); return true; })()`, "return to 書く before opening the Synced Block source");
  await waitForScript(window, `(() => {
    const card = [...document.querySelectorAll('.maginalia-cm6 .cm-mg-synced-card')].find((item) => item.querySelector('.cm-mg-synced-label')?.textContent?.includes('chapter.md'));
    const open = card?.querySelector('.cm-mg-synced-open');
    if (!(open instanceof HTMLButtonElement)) return false;
    open.click();
    return true;
  })()`, "open Synced Block source through its card command");
  await waitFor(window, (value) => value.active === "chapter.md", "Synced Block source opens as a normal Project tab");
  await script(window, `(() => { const edit = document.querySelector('#document-edit-mode'); const editor = document.querySelector('#editor'); if (!(edit instanceof HTMLButtonElement) || !(editor instanceof HTMLElement)) return false; edit.click(); editor.dispatchEvent(new CustomEvent('maginalia-smoke-append', { detail: '\\nDirty chapter update.' })); return true; })()`, "edit open child source without copying it into parent");
  await waitFor(window, (value) => value.active === "chapter.md" && value.text.includes('Dirty chapter update.'), "child session updates");
  await script(window, `(() => { const tab = [...document.querySelectorAll('#document-tabs .document-tab')].find((item) => item.querySelector('.document-tab-label')?.textContent?.startsWith('a.md')); const button = tab?.querySelector('.document-tab-label'); if (!(button instanceof HTMLButtonElement)) return false; button.click(); const preview = document.querySelector('#document-preview-mode'); if (!(preview instanceof HTMLButtonElement)) return false; preview.click(); return true; })()`, "return to parent composed Preview");
  await waitForScript(window, previewFrame(`text.includes('Dirty chapter update.')`), "dirty open child session overlays disk composition");
  await script(window, `(() => {
    const edit = document.querySelector('#document-edit-mode');
    const chapter = [...document.querySelectorAll('#document-tabs .document-tab')].find((item) => item.querySelector('.document-tab-label')?.textContent?.startsWith('chapter.md'))?.querySelector('.document-tab-label');
    if (!(edit instanceof HTMLButtonElement) || !(chapter instanceof HTMLButtonElement)) return false;
    chapter.click(); edit.click();
    const source = [...document.querySelectorAll('#explorer-tree button[data-explorer-file-id]')].find((item) => item.dataset.explorerFileName === 'a.md');
    const editor = document.querySelector('#editor');
    if (!(source instanceof HTMLElement) || !(editor instanceof HTMLElement) || typeof DataTransfer !== 'function' || typeof DragEvent !== 'function') return false;
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    editor.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`, "reject a Synced Block cycle before mutation");
  await delay(120);
  await waitFor(window, (value) => value.active === "chapter.md" && !value.text.includes('"target":"a.md"'), "cycle attempt leaves child source unchanged");

  await script(window, `(() => { const c = [...document.querySelectorAll("#explorer-tree button[data-explorer-file-id]")].find((item) => item.dataset.explorerFileName === "c.md"); if (!(c instanceof HTMLButtonElement)) return false; c.click(); return true; })()`, "open C tab");
  await waitFor(window, (value) => value.active === "c.md" && value.tabs.length === 4, "C opens after the composed child source tab");
  await script(window, `(() => { const tabs = [...document.querySelectorAll("#document-tabs .document-tab")]; const source = tabs.find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("c.md")); const target = tabs.find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("a.md")); if (!(source instanceof HTMLElement) || !(target instanceof HTMLElement) || typeof DataTransfer !== "function" || typeof DragEvent !== "function") return false; const transfer = new DataTransfer(); source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer })); target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer })); target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })); source.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer: transfer })); return true; })()`, "drag C before A");
  await waitFor(window, (value) => value.active === "c.md" && value.status === "saved" && value.tabs.map((tab) => tab.trim()).join("|") === "c.md|a.md|b.md|chapter.md", "reordered tabs without source mutation");
  if (await readFile(path.join(fixtureRoot, "c.md"), "utf8") !== initialC) {
    throw new Error("Tab reordering rewrote c.md.");
  }
  await script(window, `(() => { const editor = document.querySelector("#editor"); if (!(editor instanceof HTMLElement)) return false; editor.dispatchEvent(new CustomEvent("maginalia-smoke-append", { detail: "\\nC tab draft" })); return true; })()`, "edit C after reorder");
  await waitFor(window, (value) => value.active === "c.md" && value.text.includes("C tab draft") && value.status === "modified", "C dirty session");
  await script(window, `(() => { const tab = [...document.querySelectorAll("#document-tabs .document-tab")].find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("a.md")); const button = tab?.querySelector(".document-tab-label"); if (!(button instanceof HTMLButtonElement)) return false; button.click(); return true; })()`, "switch to A after C edit");
  await waitFor(window, (value) => value.active === "a.md", "A activates without closing C");
  await script(window, `(() => { const tab = [...document.querySelectorAll("#document-tabs .document-tab")].find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("c.md")); const button = tab?.querySelector(".document-tab-label"); if (!(button instanceof HTMLButtonElement)) return false; button.click(); return true; })()`, "return to dirty C");
  await waitFor(window, (value) => value.active === "c.md" && value.text.includes("C tab draft") && value.tabs.map((tab) => tab.trim()).join("|") === "c.md|a.md|b.md|chapter.md", "C session text and tab order retained");

  await script(window, `(() => { const tab = [...document.querySelectorAll("#document-tabs .document-tab")].find((item) => item.querySelector(".document-tab-label")?.textContent?.startsWith("a.md")); const button = tab?.querySelector(".document-tab-label"); const mode = document.querySelector('[data-unified-search-mode="project"]'); const query = document.querySelector("#library-query"); if (!(button instanceof HTMLButtonElement) || !(mode instanceof HTMLButtonElement) || !(query instanceof HTMLInputElement)) return false; button.click(); mode.click(); query.value = "PROJECT_LITERAL_SENTINEL"; query.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); return true; })()`, "Project search");
  await waitFor(window, (value) => value.active === "a.md", "A active for Project search");
  await waitForScript(window, "document.querySelector('#project-search-results [data-project-search-sync]') instanceof HTMLButtonElement", "Project result Sync action");
  await script(window, `(() => {
    const sync = document.querySelector('#project-search-results [data-project-search-sync]');
    return sync instanceof HTMLButtonElement && sync.dataset.target === 'b.md' && sync.textContent === 'Sync' && (sync.click(), true);
  })()`, "click Project search Sync action");
  await waitFor(window, (value) => value.active === "a.md"
    && value.text.split('maginalia:synced-block v1 {"target":"b.md"}').length >= 3
    && !value.text.includes("PROJECT_LITERAL_SENTINEL"), "Project search Sync inserts only a canonical marker");
  await script(window, `(() => {
    const result = document.querySelector("#project-search-results .project-search-open");
    const editor = document.querySelector("#editor");
    if (!(result instanceof HTMLElement) || !(editor instanceof HTMLElement) || typeof DataTransfer !== "function" || typeof DragEvent !== "function") return false;
    const transfer = new DataTransfer();
    result.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const payload = transfer.getData("application/x-maginalia-project-document");
    if (!payload.includes('"target":"b.md"') || payload.includes("PROJECT_LITERAL_SENTINEL") || /[A-Za-z]:\\\\/u.test(payload)) return false;
    editor.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    editor.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`, "drag Project search result into authoring source as a Synced Block");
  await waitFor(window, (value) => value.text.split('maginalia:synced-block v1 {"target":"b.md"}').length >= 4, "Project search drag remains a canonical marker insertion");
  await script(window, `(() => { const open = document.querySelector("#project-search-results .project-search-open"); if (!(open instanceof HTMLButtonElement)) return false; open.click(); const source = document.querySelector("#project-search-source"); const insert = document.querySelector("#project-search-insert"); if (!(source instanceof HTMLTextAreaElement) || !(insert instanceof HTMLButtonElement) || insert.textContent !== "テキストとして挿入") return false; source.selectionStart = 0; source.selectionEnd = source.value.length; insert.click(); return true; })()`, "literal Project text insertion");
  await waitFor(window, (value) => value.text.includes("PROJECT_LITERAL_SENTINEL") && value.status === "modified", "literal insertion into destination");

  await script(window, `(() => {
    const query = document.querySelector("#library-query");
    if (!(query instanceof HTMLInputElement)) return false;
    query.value = "PROJECT_NESTED_SYNC_SENTINEL";
    query.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    return true;
  })()`, "search for a nested Project Markdown result");
  await waitForScript(window, `(() => {
    const sync = document.querySelector('#project-search-results [data-project-search-sync]');
    return sync instanceof HTMLButtonElement && sync.dataset.target === 'nested/notes.md';
  })()`, "nested Project result keeps its relative target");
  await script(window, `(() => {
    const sync = document.querySelector('#project-search-results [data-project-search-sync]');
    if (!(sync instanceof HTMLButtonElement) || sync.dataset.target !== 'nested/notes.md') return false;
    sync.click();
    return true;
  })()`, "click Sync for a nested Project result");
  await waitFor(window, (value) => value.active === "a.md"
    && value.text.includes('maginalia:synced-block v1 {"target":"nested/notes.md"}')
    && !value.text.includes("PROJECT_NESTED_SYNC_SENTINEL"), "nested Sync inserts a marker without copying the source");

  await script(window, `(() => { const tab = [...document.querySelectorAll('#document-tabs .document-tab')].find((item) => item.querySelector('.document-tab-label')?.textContent?.startsWith('a.md')); const button = tab?.querySelector('.document-tab-label'); if (!(button instanceof HTMLButtonElement)) return false; button.click(); return true; })()`, "restore A as the active tab");
  await waitFor(window, (value) => value.active === "a.md", "A active after the Project search coverage");
  if (path.basename(path.resolve(fixtureRoot)).length === 0) throw new Error("G smoke fixture root was invalid.");
}

/** Verify that G's ordered tabs survive the existing workspace restore path. */
export async function runGRestoreSmoke(window: BrowserWindow): Promise<void> {
  await window.webContents.executeJavaScript("document.body?.offsetWidth ?? 0", true);
  await waitFor(
    window,
    (value) => value.ready
      && value.active === "a.md"
      && value.tabs.map((tab) => tab.trim()).join("|") === "c.md|a.md|b.md|chapter.md",
    "restored C, A, B, and composed-source tab order"
  );
}
