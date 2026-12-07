import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { app, Menu, type BrowserWindow, type MenuItem } from "electron";

const TIMEOUT_MS = 15_000;
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate<T>(window: BrowserWindow, source: string): Promise<T> {
  return await window.webContents.executeJavaScript(source, true) as T;
}

// The settings UI is a tab of the central pane (features/settings-panel), not the 0.2.0 modal dialog.
// Contract used below: tab `[data-settings-panel-tab]` (close button `.document-tab-close`), panel `#settings-panel-host`,
// registered rows `[data-setting-id]` with `[data-setting-control]`, shortcut rows `.shortcuts-row[data-command-id]` with
// `input[data-shortcut-recorder]` (armed = `data-recording="true"`), cheat-sheet rows `.cheatsheet-row[data-command-id]`.
const PANEL = "#settings-panel-host";
const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`;
const PANEL_VISIBLE = `(() => { const host = document.querySelector('${PANEL}'); return host instanceof HTMLElement && !host.hidden; })()`;
const PANEL_GONE = `!document.querySelector('${PANEL}') && !document.querySelector('[data-settings-panel-tab]')`;
const SELECTED_CATEGORY = `document.querySelector('${PANEL} .settings-panel-nav-item[aria-current="true"]')?.dataset.category`;

async function waitFor(window: BrowserWindow, source: string, label: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await evaluate<boolean>(window, source)) return;
    await delay(30);
  }
  const probe = await evaluate(window, `({panelOpen:!!document.querySelector('${PANEL}'),panelVisible:${PANEL_VISIBLE},category:${SELECTED_CATEGORY},active:document.activeElement?.outerHTML?.slice(0,250),shortcutsStatus:document.querySelector('.shortcuts-status')?.textContent,dialog:document.querySelector('dialog')?.textContent?.slice(0,120)})`);
  throw new Error(`Settings smoke timed out: ${label}; ${JSON.stringify(probe)}`);
}

async function click(window: BrowserWindow, selector: string): Promise<void> {
  const clicked = await evaluate<boolean>(window, `(() => {
    const item = document.querySelector(${JSON.stringify(selector)});
    if (!(item instanceof HTMLElement) || (item instanceof HTMLButtonElement && item.disabled)) return false;
    item.click(); return true;
  })()`);
  if (!clicked) throw new Error(`Settings smoke control unavailable: ${selector}`);
}

async function setInput(window: BrowserWindow, selector: string, text: string): Promise<void> {
  await evaluate(window, `(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing input ${selector.replaceAll("'", "")}');
    input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
}

async function key(window: BrowserWindow, keyCode: string, modifiers: Array<"control" | "shift" | "alt" | "meta"> = []): Promise<void> {
  window.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  await delay(100);
}

function menuItem(id: string): MenuItem {
  const item = Menu.getApplicationMenu()?.getMenuItemById(id);
  if (item === undefined || item === null) throw new Error(`Settings smoke menu item missing: ${id}`);
  return item;
}

async function nativeClick(window: BrowserWindow, id: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (!menuItem(id).enabled && Date.now() < deadline) await delay(30);
  const item = menuItem(id);
  if (!item.enabled) throw new Error(`Settings smoke menu command is disabled: ${id}`);
  item.click(undefined, window, {});
}

async function waitForMenu(id: string, enabled: boolean, label: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (menuItem(id).enabled !== enabled && Date.now() < deadline) await delay(30);
  if (menuItem(id).enabled !== enabled) throw new Error(`Settings smoke menu item ${id} did not become ${enabled ? "enabled" : "disabled"}: ${label}`);
}

/** The settings tab is closed with its own close button (the tab is not a modal: Esc does not close it). */
async function closeSettings(window: BrowserWindow): Promise<void> {
  await click(window, "[data-settings-panel-tab] .document-tab-close");
  await waitFor(window, PANEL_GONE, "close the settings tab");
}

async function openSettings(window: BrowserWindow, commandId: string, category?: string): Promise<void> {
  await nativeClick(window, commandId);
  await waitFor(window, PANEL_VISIBLE, `open the settings tab with ${commandId}`);
  if (category !== undefined) await waitFor(window, `${SELECTED_CATEGORY} === ${JSON.stringify(category)}`, `category ${category}`);
}

const shortcutRow = (id: string): string => `${PANEL} .shortcuts-row[data-command-id="${id}"]`;
const recorder = (id: string): string => `${shortcutRow(id)} input[data-shortcut-recorder]`;
const resetBinding = (id: string): string => `${shortcutRow(id)} button[data-action="reset-binding"]`;
const rowIncludes = (id: string, text: string): string => `document.querySelector(${JSON.stringify(shortcutRow(id))})?.textContent.includes(${JSON.stringify(text)})`;
const direction = (expected: string): string => `JSON.parse(localStorage.getItem('maginalia.renderer.preferences.v1') || '{}').defaultWritingDirection === ${JSON.stringify(expected)}`;

async function searchShortcuts(window: BrowserWindow, text: string): Promise<void> {
  await setInput(window, "#shortcuts-search", text);
  await waitFor(window, `!!${q(shortcutRow(text))} || document.querySelectorAll(${JSON.stringify(`${PANEL} .shortcuts-row`)}).length > 0`, `shortcut rows for ${text}`);
}

/** Focus arms the recorder; the next key chord is registered on the key press (no separate save button). */
async function armRecorder(window: BrowserWindow, id: string): Promise<void> {
  await searchShortcuts(window, id);
  await waitFor(window, `!!${q(recorder(id))}`, `recorder for ${id}`);
  await evaluate(window, `${q(recorder(id))}.focus()`);
  // After Esc the input keeps focus without being armed (SET-09; shortcuts-category.ts onRecorderKeyDown), so focus() is a
  // no-op there: a plain Enter (a real key event) starts the recording again.
  const armedByFocus = await evaluate<boolean>(window, `${q(recorder(id))}?.dataset.recording === 'true'`);
  if (!armedByFocus && await evaluate<boolean>(window, `document.activeElement === ${q(recorder(id))}`)) await key(window, "ENTER");
  await waitFor(window, `${q(recorder(id))}?.dataset.recording === 'true'`, `armed recorder for ${id}`);
}

async function recordShortcut(window: BrowserWindow, id: string, keyCode: string, modifiers: Array<"control" | "shift" | "alt" | "meta"> = ["control", "shift"]): Promise<void> {
  await armRecorder(window, id);
  await key(window, keyCode, modifiers);
}

/** The settings file main wrote (the canonical store), read straight from the profile. */
async function readSettingsFile(): Promise<{ values?: Record<string, unknown>; keybindings?: { overrides?: Record<string, string> } } | null> {
  try {
    return JSON.parse(await readFile(path.join(app.getPath("userData"), "settings", "user-settings.json"), "utf8"));
  } catch {
    return null;
  }
}

async function waitForSettingsFile(check: (file: NonNullable<Awaited<ReturnType<typeof readSettingsFile>>>) => boolean, label: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const file = await readSettingsFile();
    if (file !== null && check(file)) return;
    await delay(50);
  }
  throw new Error(`Settings smoke: the settings file never showed ${label}: ${JSON.stringify(await readSettingsFile())}`);
}

async function focusNormalSearch(window: BrowserWindow): Promise<void> {
  await nativeClick(window, "maginalia.view.show.library");
  await evaluate(window, `(() => {
    const input = document.querySelector('#library-query');
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing normal Shelf search');
    input.value = '検索欄の文字を保持'; input.focus();
  })()`);
  await waitFor(window, "document.activeElement?.id === 'library-query'", "normal search input focus");
}

async function assertInputChordCancelled(window: BrowserWindow, keyName: string, shift = false): Promise<void> {
  const cancelled = await evaluate<boolean>(window, `(() => {
    const input = document.querySelector('#library-query');
    input.focus();
    const event = new KeyboardEvent('keydown', {key:${JSON.stringify(keyName)}, ctrlKey:true, shiftKey:${shift}, bubbles:true, cancelable:true});
    input.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  if (!cancelled) throw new Error(`Managed ${keyName} fell through to native input/browser behavior`);
}

async function assignShortcut(window: BrowserWindow, id: string, keyCode: string): Promise<void> {
  await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
  await recordShortcut(window, id, keyCode);
  await waitFor(window, rowIncludes(id, `Ctrl+Shift+${keyCode}`), "effective regression assignment");
  await closeSettings(window);
}

async function resetShortcut(window: BrowserWindow, id: string): Promise<void> {
  await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
  await searchShortcuts(window, id);
  await waitFor(window, `!!${q(resetBinding(id))}`, `reset button for ${id}`);
  await click(window, resetBinding(id));
  await closeSettings(window);
}

async function exerciseNormalInputShortcuts(window: BrowserWindow): Promise<void> {
  console.log("MAGINALIA_SETTINGS_STAGE normal-input-shortcuts");
  await focusNormalSearch(window);
  await key(window, "P", ["control", "shift"]);
  await waitFor(window, "!document.querySelector('.command-palette')?.hidden", "default Palette shortcut from a normal search field");
  await key(window, "ESCAPE");
  await waitFor(window, "document.querySelector('.command-palette')?.hidden && document.activeElement?.id === 'library-query'", "Palette restored search focus");

  await assignShortcut(window, "maginalia.workbench.showCommandPalette", "F8");
  await focusNormalSearch(window);
  await key(window, "P", ["control", "shift"]);
  if (!await evaluate<boolean>(window, "document.querySelector('.command-palette').hidden")) throw new Error("Old Palette shortcut bypassed its override");
  await key(window, "F8", ["control", "shift"]);
  await waitFor(window, "!document.querySelector('.command-palette')?.hidden", "effective overridden Palette shortcut from a search field");
  await key(window, "ESCAPE");
  await assignShortcut(window, "maginalia.workbench.showCommandPalette", "Z");
  await focusNormalSearch(window);
  await key(window, "Z", ["control", "shift"]);
  if (!await evaluate<boolean>(window, "document.querySelector('.command-palette').hidden")) throw new Error("Global override intercepted native alternate redo");
  await resetShortcut(window, "maginalia.workbench.showCommandPalette");

  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  await key(window, "S", ["control"]);
  await assignShortcut(window, "maginalia.document.save", "F7");
  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  await assertInputChordCancelled(window, "F7", true);
  await key(window, "F7", ["control", "shift"]);
  await resetShortcut(window, "maginalia.document.save");
  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  await exerciseRuntimeUnboundDefault(window);
  await focusNormalSearch(window);
  const editsRemainNative = await evaluate<boolean>(window, `(() => {
    const input = document.querySelector('#library-query');
    return ['z','y'].every(key => {
      const event = new KeyboardEvent('keydown', {key,ctrlKey:true,bubbles:true,cancelable:true});
      input.dispatchEvent(event); return !event.defaultPrevented;
    }) && input.value === '検索欄の文字を保持';
  })()`);
  if (!editsRemainNative) throw new Error("Normal input editing was intercepted");
}

/**
 * SET-14 (1): the 0.2.0 "unbind Save" check, in the SET-08 shape. The panel has no unbind and the settings file stores chords
 * only, so a default-owning command is unbound the way the UI itself does it at runtime: another command takes the chord
 * with "replace" (Save's override becomes null in memory), then moves on to a different chord. Save then has no chord, Ctrl+S
 * is held by nobody, and nothing of this is written (the file never gets a null or a Save entry).
 */
async function exerciseRuntimeUnboundDefault(window: BrowserWindow): Promise<void> {
  console.log("MAGINALIA_SETTINGS_STAGE runtime-unbound-default");
  const saveId = "maginalia.document.save";
  const taker = "maginalia.renderer.setHorizontal";
  const saveAccelerator = /^(?:Ctrl|Control|CommandOrControl)\+S$/u;
  await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
  await armRecorder(window, taker);
  await key(window, "S", ["control"]);
  await waitFor(window, `!!${q(`${PANEL} [data-action=replace-binding]`)}`, "Ctrl+S conflict with Save's default");
  await click(window, `${PANEL} [data-action='replace-binding']`);
  await waitFor(window, rowIncludes(taker, "Ctrl+S"), `${taker} took Ctrl+S`);
  await recordShortcut(window, taker, "F6");
  await waitFor(window, rowIncludes(taker, "Ctrl+Shift+F6"), `${taker} moved on to Ctrl+Shift+F6`);
  await searchShortcuts(window, saveId);
  await waitFor(window, `!!${q(resetBinding(saveId))}`, "Save shows an unassigned (resettable) row");
  const saveCurrent = await evaluate<string>(window, `${q(`${shortcutRow(saveId)} .shortcuts-row-current`)}?.textContent ?? ''`);
  if (saveCurrent.includes("Ctrl+S") || !saveCurrent.startsWith("現在")) throw new Error(`Save still shows Ctrl+S (or no current line) after it was displaced: ${saveCurrent}`);
  await closeSettings(window);

  const overrides = (await readSettingsFile())?.keybindings?.overrides ?? {};
  if (saveId in overrides || Object.values(overrides).some((value) => typeof value !== "string")) {
    throw new Error(`An unbound default was written to the settings file: ${JSON.stringify(overrides)}`);
  }
  const deadline = Date.now() + TIMEOUT_MS;
  while (saveAccelerator.test(String(menuItem(saveId).accelerator)) && Date.now() < deadline) await delay(30);
  if (saveAccelerator.test(String(menuItem(saveId).accelerator))) throw new Error("Native menu still shows Ctrl+S for the unbound Save");

  // The global key handler: the unbound default chord is consumed in a normal input (no browser fall-through), and it opens
  // nothing; the other editing chords stay native.
  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  await key(window, "S", ["control"]);
  if (await evaluate<boolean>(window, "document.querySelector('.command-palette')?.hidden === false")) throw new Error("Ctrl+S opened the Command Palette while Save was unbound");
  const editsRemainNative = await evaluate<boolean>(window, `(() => {
    const input = document.querySelector('#library-query');
    return ['z','y'].every(key => {
      const event = new KeyboardEvent('keydown', {key,ctrlKey:true,bubbles:true,cancelable:true});
      input.dispatchEvent(event); return !event.defaultPrevented;
    }) && input.value === '検索欄の文字を保持';
  })()`);
  if (!editsRemainNative) throw new Error("Normal input editing was intercepted while Save was unbound");

  await resetShortcut(window, saveId);
  await resetShortcut(window, taker);
  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  if (!saveAccelerator.test(String(menuItem(saveId).accelerator))) {
    const restoredDeadline = Date.now() + TIMEOUT_MS;
    while (!saveAccelerator.test(String(menuItem(saveId).accelerator)) && Date.now() < restoredDeadline) await delay(30);
    if (!saveAccelerator.test(String(menuItem(saveId).accelerator))) throw new Error("Native menu did not get Ctrl+S back after Save was reset");
  }
}

const PAPER = "maginalia.export.paper-size";
const DIRECTION_ID = "maginalia.renderer.default-writing-direction";
const control = (id: string): string => `${PANEL} [data-setting-control][data-setting-id="${id}"]`;
const rowError = (id: string): string => `${PANEL} article[data-setting-id="${id}"] .settings-panel-row-error`;

async function searchSettings(window: BrowserWindow, text: string): Promise<void> {
  await setInput(window, "#settings-panel-search", text);
  await waitFor(window, `!!${q(`${PANEL} article[data-setting-id]`)}`, `settings rows for ${text}`);
}

async function exerciseStorageFailures(window: BrowserWindow): Promise<void> {
  console.log("MAGINALIA_SETTINGS_STAGE throwing-storage-ui");
  await openSettings(window, "maginalia.settings.open");
  await searchSettings(window, PAPER);
  await evaluate(window, `(() => {
    globalThis.__settingsSmokeOriginalSetItem = Storage.prototype.setItem;
    globalThis.__settingsSmokePreferences = localStorage.getItem('maginalia.renderer.preferences.v1');
    Storage.prototype.setItem = function() { throw new DOMException('Smoke write failure', 'QuotaExceededError'); };
    const control = ${q(control(PAPER))};
    globalThis.__settingsSmokePaper = control.value;
    control.value = control.value === 'A5' ? 'A4' : 'A5';
    control.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  try {
    await waitFor(window, `${q(rowError(PAPER))}?.textContent.includes('設定を保存できませんでした')`, "visible preference persistence failure");
    if (!await evaluate<boolean>(window, `localStorage.getItem('maginalia.renderer.preferences.v1') === globalThis.__settingsSmokePreferences
      && ${q(control(PAPER))}.value === globalThis.__settingsSmokePaper
      && document.querySelector('#export-paper-size').value === globalThis.__settingsSmokePaper
      && ${q(control(PAPER))}.getAttribute('aria-invalid') === 'true'`)) throw new Error("Failed preference write changed persisted or active export settings");

    await searchSettings(window, DIRECTION_ID);
    await evaluate(window, `(() => {
      globalThis.__settingsSmokeVertical = document.querySelector('#document-vertical').getAttribute('aria-pressed');
      const control = ${q(control(DIRECTION_ID))};
      control.value = control.value === 'vertical' ? 'horizontal' : 'vertical';
      control.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await waitFor(window, `!!${q(rowError(DIRECTION_ID))}`, "visible direction persistence failure");
    if (!await evaluate<boolean>(window, "document.querySelector('#document-vertical').getAttribute('aria-pressed') === globalThis.__settingsSmokeVertical && localStorage.getItem('maginalia.renderer.preferences.v1') === globalThis.__settingsSmokePreferences")) throw new Error("Failed strict direction write changed presentation");
  } finally {
    await evaluate(window, "Storage.prototype.setItem = globalThis.__settingsSmokeOriginalSetItem; delete globalThis.__settingsSmokeOriginalSetItem");
    await closeSettings(window);
  }
  await exerciseSettingsFileFailure(window);
}

/**
 * SET-14 (2): a shortcut write that fails. Shortcuts are stored by main (settings-file-store), which the page cannot break, so
 * the smoke (which runs in main) puts a directory where user-settings.json lives: the store's read-modify-write then fails with
 * a real filesystem error and the IPC call rejects. The file is put back afterwards, byte for byte.
 */
async function exerciseSettingsFileFailure(window: BrowserWindow): Promise<void> {
  console.log("MAGINALIA_SETTINGS_STAGE settings-file-write-failure");
  const taker = "maginalia.renderer.setHorizontal";
  const file = path.join(app.getPath("userData"), "settings", "user-settings.json");
  const aside = `${file}.smoke-aside`;
  const failedNotice = `${PANEL} .settings-panel-notice[data-notice-id="user:write-failed"]`;
  let movedAside = false;
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await rename(file, aside);
    movedAside = true;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(file);
  try {
    await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
    if (await evaluate<boolean>(window, `!!${q(failedNotice)}`)) throw new Error("The write failure notice was visible before any failing write");
    await recordShortcut(window, taker, "F6");
    await waitFor(window, `!!${q(failedNotice)}`, "visible shortcut file write failure notice");
    await waitFor(window, "document.querySelector('#document-status')?.dataset.state === 'error' && document.querySelector('#document-status').textContent.includes('保存できませんでした')", "write failure reported to the status line");
    if (!(await stat(file)).isDirectory()) throw new Error("The colliding directory was replaced during the failed write");
  } finally {
    await rm(file, { recursive: true, force: true });
    if (movedAside) await rename(aside, file);
  }
  // With the file back, the next change saves again (the notice says it retries then) and the retry clears the failure.
  await recordShortcut(window, taker, "F5");
  await waitFor(window, rowIncludes(taker, "Ctrl+Shift+F5"), `${taker} re-registered after the file came back`);
  await waitForSettingsFile((candidate) => candidate.keybindings?.overrides?.[taker] === "Mod+Shift+F5", `the retried ${taker} override`);
  await waitFor(window, `!${q(failedNotice)}`, "write failure notice cleared by the successful retry");
  await resetShortcut(window, taker);
  await waitForSettingsFile((candidate) => candidate.keybindings?.overrides?.[taker] === undefined, `the ${taker} override removed`);
}

/** Real Electron acceptance: native Menu callbacks, renderer IPC, OS key events and a second process profile restore. */
export async function runSettingsSmoke(window: BrowserWindow, restore: boolean): Promise<void> {
  window.show(); window.focus(); window.webContents.focus();
  await waitFor(window, "document.querySelector('#editor')?.dataset.smokeReady === 'true' && !!document.querySelector('#open-settings')", "Workbench ready");
  const groups = Menu.getApplicationMenu()?.items ?? [];
  if (groups.length < 7) throw new Error("Settings smoke requires all seven application menu groups");
  if (menuItem("maginalia.document.save").enabled) throw new Error("Save was enabled without a document");
  await focusNormalSearch(window);
  await assertInputChordCancelled(window, "s");
  await nativeClick(window, "maginalia.document.open");
  await waitFor(window, "document.querySelector('#document-status')?.dataset.state === 'saved'", "native Open Document handler");
  const originalText = await evaluate<string>(window, "document.querySelector('#editor').dataset.smokeText");

  // SET-01: the command opens a tab of the central pane, not a modal.
  await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
  if (await evaluate<boolean>(window, "!!document.querySelector('dialog[open]')")) throw new Error("Settings opened as a modal dialog");
  if (!await evaluate<boolean>(window, "!!document.querySelector('[data-settings-panel-tab] [role=tab][aria-selected=true]')")) throw new Error("The settings tab was not selected");
  const boundCommand = "maginalia.renderer.setVertical";
  await searchShortcuts(window, boundCommand);
  await waitFor(window, `!!${q(shortcutRow(boundCommand))}`, "bindable command without a default");

  if (!restore) {
    console.log("MAGINALIA_SETTINGS_STAGE assign");
    await armRecorder(window, boundCommand);
    // While a chord is being recorded the native menu must not run commands (risk 8).
    await waitForMenu("maginalia.document.open", false, "menu is inert while a shortcut is recorded");
    await key(window, "ESCAPE");
    await waitFor(window, `${q(recorder(boundCommand))}?.dataset.recording === 'false'`, "Esc cancels the recording");
    if (!await evaluate<boolean>(window, PANEL_VISIBLE)) throw new Error("Esc while recording closed the settings tab");
    await waitForMenu("maginalia.document.open", true, "menu is usable again after the recording ended");
    await recordShortcut(window, boundCommand, "F9");
    await waitFor(window, rowIncludes(boundCommand, "Ctrl+Shift+F9"), "saved no-default assignment");
    // The settings file (not localStorage) is the store, and it was written through the real IPC.
    await waitForSettingsFile((file) => file.keybindings?.overrides?.[boundCommand] === "Mod+Shift+F9", `the ${boundCommand} override`);
    if (await evaluate<boolean>(window, "localStorage.getItem('maginalia.keybindings.v1') !== null")) throw new Error("A shortcut was also written to the 0.2.0 localStorage key");
    await closeSettings(window);
    console.log("MAGINALIA_SETTINGS_STAGE shared-commands");
    await evaluate(window, "document.querySelector('#editor').dispatchEvent(new Event('maginalia-smoke-focus'))");
    await key(window, "F9", ["control", "shift"]);
    await waitFor(window, direction("vertical"), "effective binding in Monaco context");
    if (!/^(?:Ctrl|Control)\+Shift\+F9$/u.test(String(menuItem(boundCommand).accelerator))) throw new Error("Native menu did not display the effective shortcut");
    if (menuItem(boundCommand).registerAccelerator) throw new Error("Native accelerator would duplicate renderer key dispatch");

    await nativeClick(window, "maginalia.renderer.setHorizontal");
    await waitFor(window, direction("horizontal"), "native orientation command");
    await key(window, "P", ["control", "shift"]);
    await waitFor(window, "!document.querySelector('.command-palette')?.hidden", "effective palette shortcut");
    await evaluate(window, `(() => { const input = document.querySelector('.command-palette input'); input.value = 'Set Vertical Writing'; input.dispatchEvent(new Event('input', {bubbles:true})); })()`);
    await key(window, "ENTER");
    await waitFor(window, direction("vertical"), "palette shares orientation handler");
    await openSettings(window, "maginalia.help.cheatSheet", "cheatsheet");
    // Like 0.2.0, search the cheat sheet by the chord (SET-14 3(c)).
    await setInput(window, "#cheatsheet-search", "Ctrl+Shift+F9");
    await waitFor(window, `document.querySelector(${JSON.stringify(`${PANEL} .cheatsheet-row[data-command-id="${boundCommand}"]`)})?.textContent.includes('Ctrl+Shift+F9')`, "Cheat Sheet effective assignment");
    await closeSettings(window);

    console.log("MAGINALIA_SETTINGS_STAGE conflict-cancel");
    await openSettings(window, "maginalia.settings.shortcuts", "shortcuts");
    await armRecorder(window, boundCommand);
    await key(window, "S", ["control"]);
    await waitFor(window, `!!${q(`${PANEL} [data-action=replace-binding]`)}`, "explicit shortcut conflict");
    // The conflict is shown by the recorder, so Ctrl+S reached the recorder and did not run Save.
    await click(window, `${PANEL} [data-action='cancel-binding']`);
    await waitFor(window, rowIncludes(boundCommand, "Ctrl+Shift+F9"), "cancel preserves previous assignment");
    await closeSettings(window);

    console.log("MAGINALIA_SETTINGS_STAGE persist-value");
    await openSettings(window, "maginalia.settings.open");
    await searchSettings(window, PAPER);
    const target = await evaluate<string>(window, `${q(control(PAPER))}.value === 'A5' ? 'A4' : 'A5'`);
    await evaluate(window, `(() => { const control = ${q(control(PAPER))}; control.value = ${JSON.stringify(target)}; control.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await waitForSettingsFile((file) => file.values?.[PAPER] === target, `the ${PAPER} value ${target}`);
    await closeSettings(window);
  } else {
    console.log("MAGINALIA_SETTINGS_STAGE restart-reset");
    await waitFor(window, rowIncludes(boundCommand, "Ctrl+Shift+F9"), "override survived process restart through the settings file");
    await waitFor(window, `${q(recorder(boundCommand))}?.dataset.recording === 'false'`, "restored recorder is not armed");
    await click(window, resetBinding(boundCommand));
    await waitFor(window, `!${rowIncludes(boundCommand, "Ctrl+Shift+F9")}`, "reset binding");
    await waitForSettingsFile((file) => file.keybindings?.overrides?.[boundCommand] === undefined, `the ${boundCommand} override removed`);
    await closeSettings(window);
    await nativeClick(window, "maginalia.renderer.setHorizontal");
    await key(window, "F9", ["control", "shift"]);
    if (!await evaluate<boolean>(window, direction("horizontal"))) throw new Error("Reset shortcut still executed");

    console.log("MAGINALIA_SETTINGS_STAGE restart-value");
    await openSettings(window, "maginalia.settings.open");
    await searchSettings(window, PAPER);
    const restored = await evaluate<string>(window, `${q(control(PAPER))}.value`);
    if (restored !== "A5" && restored !== "A4") throw new Error(`Unexpected restored paper size ${restored}`);
    const stored = (await readSettingsFile())?.values?.[PAPER];
    if (stored !== restored) throw new Error(`The restored value ${restored} is not the settings file's value ${String(stored)}`);
    await click(window, `${PANEL} button[data-action="reset-setting"][data-setting-id="${PAPER}"]`);
    await waitForSettingsFile((file) => file.values?.[PAPER] === undefined, `the ${PAPER} value removed`);
    await closeSettings(window);
  }

  await exerciseNormalInputShortcuts(window);
  await exerciseStorageFailures(window);

  await openSettings(window, "maginalia.settings.open");
  await searchSettings(window, "用紙");
  // Focus lands on the tab and stays in the document; the tab is not a modal.
  if (!await evaluate<boolean>(window, "document.activeElement !== document.body && !!document.activeElement")) throw new Error("Settings tab did not take focus");
  await key(window, "TAB", ["shift"]);
  if (await evaluate<boolean>(window, "document.activeElement === document.body")) throw new Error("Keyboard focus was lost after Shift+Tab");
  // The confirmation is the modal part (SET-05): it traps focus, Esc dismisses it, and nothing is reset.
  await click(window, `${PANEL} button[data-action="reset-user"]`);
  await waitFor(window, "!!document.querySelector('dialog[role=alertdialog]')", "reset confirmation dialog");
  await waitFor(window, "document.querySelector('dialog[role=alertdialog]').contains(document.activeElement)", "confirmation dialog takes focus");
  await key(window, "TAB", ["shift"]);
  if (!await evaluate<boolean>(window, "document.querySelector('dialog[role=alertdialog]').contains(document.activeElement)")) throw new Error("Keyboard focus escaped the confirmation dialog");
  await key(window, "ESCAPE");
  await waitFor(window, "!document.querySelector('dialog[role=alertdialog]')", "Esc dismisses the confirmation");
  if (!await evaluate<boolean>(window, PANEL_VISIBLE)) throw new Error("Esc on the confirmation closed the settings tab");
  await closeSettings(window);
  const finalText = await evaluate<string>(window, "document.querySelector('#editor').dataset.smokeText");
  if (finalText !== originalText) throw new Error("Settings or command discovery modified the manuscript");
  console.log(`MAGINALIA_SETTINGS_EVIDENCE ${JSON.stringify({ restore, nativeMenu: true, keyboard: true, focus: true, unchangedManuscript: true, normalInputShortcuts: true, storageFailuresVisible: true, settingsFileFailureVisible: true, unboundDefaultHandled: true, settingsFileRoundTrip: true, tabNotModal: true })}`);
}
