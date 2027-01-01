// NWN-01, NWN-02, NWN-03, NWN-04, NWN-05, NWN-06, NWN-07, NWN-08, NWN-09, NWN-10, NWN-11, NWN-12, NWN-13: native windows on the real app.
// NTB-01: the bar keeps its place after a resize.
// Real Electron smoke for natural's native windows (N5). Unit 1: the core foundation, driven through
// `window.maginalia.exoWindows` and `window.open`: which windows may open, what a child can reach, its events, and
// that no child outlives the main window; then natural's dedicated work windows. SHOTS=<folder> writes pictures.
// Usage: npm run build && node test/exo-natural-window-smoke.mjs
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-window-"));
const profile = path.join(root, "profile");
let app;
let page;
/** The Electron main process. `app.process()` is a cmd.exe wrapper on Windows, so killing it leaves Electron running. */
let mainPid;
const isRunning = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const exitedWithin = async (pid, ms) => {
  for (let waited = 0; waited < ms; waited += 250) {
    if (!isRunning(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return !isRunning(pid);
};
/** Stored directly, so it is set again before every reload: the settings file's hydrate puts its own value back. */
const chooseNatural = () => page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));

async function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  page = await firstAppWindow(app);
  watch(page, "main");
  app.on("window", (child) => watch(child, "child"));
  mainPid = await app.evaluate(() => process.pid);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await chooseNatural();
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await page.waitForTimeout(1500);
}

/** What the main renderer records: handshakes and window events. Again after a reload. */
const installRecorder = () => page.evaluate(() => {
  window.__smoke = { attached: [], closed: [], bounds: [], windows: {} };
  window.__maginaliaExoHost = { attach: (id, child) => { window.__smoke.attached.push(id); window.__smoke.windows[id] = child; } };
  window.maginalia.exoWindows.onClosed((event) => window.__smoke.closed.push(event.id));
  window.maginalia.exoWindows.onBounds((event) => window.__smoke.bounds.push(event));
});
const smoke = () => page.evaluate(() => ({ attached: window.__smoke.attached, closed: window.__smoke.closed, bounds: window.__smoke.bounds }));

/** `window.open` in the main renderer; true when a window came back. */
const openRaw = (url, name) => page.evaluate(([target, frame]) => window.open(target, frame) !== null, [url, name]);
const prepare = (id, extra = {}) => page.evaluate((request) => window.maginalia.exoWindows.prepare(request), { exoId: "natural", id, ...extra });
const childUrl = (id) => `exo/natural/window.html?w=${id}`;

const childWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
  .filter((window) => window.webContents.getURL().includes("/exo/"))
  .map((window) => ({
    url: window.webContents.getURL(), title: window.getTitle(), bounds: window.getBounds(), min: window.getMinimumSize(),
    menuBar: window.isMenuBarVisible(), pid: window.webContents.getOSProcessId()
  })));
const renderers = () => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().filter((metric) => metric.type === "Tab").length);

async function openChild(id, extra = {}) {
  const granted = await prepare(id, extra);
  const appeared = app.waitForEvent("window", { timeout: 15_000 });
  const opened = await openRaw(childUrl(id), `exo-natural-${id}`);
  const child = opened ? await appeared : null;
  if (child === null) appeared.catch(() => undefined);
  else await child.waitForLoadState("load");
  await page.waitForTimeout(500);
  return { granted, child };
}

// ------------------------------------------------------------ the dedicated work windows (unit 2)

/** Console errors and uncaught errors of the main page and of every child, while the work windows are exercised. */
const errors = [];
let watching = true;
const watch = (target, label) => {
  target.on("console", (message) => { if (watching && message.type() === "error") errors.push(`${label}: ${message.text()}`); });
  target.on("pageerror", (error) => { if (watching) errors.push(`${label}: ${error.message}`); });
  void acceptQuestions(target);
};
const shot = (target, name) => (process.env.SHOTS ? target.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : Promise.resolve());

/** Every command goes through the palette, the one way all of them are reached. */
async function command(id) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("index.html")).focus());
  await page.bringToFront();
  await page.keyboard.press("Control+Shift+P");
  await page.waitForTimeout(300);
  await page.keyboard.type(id);
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
}
const isWork = (view) => (target) => !target.isClosed() && target.url().endsWith(`window.html?w=work-${view}`);
const workPage = (view) => app.windows().find(isWork(view));
async function waitWork(view, ms = 15_000) {
  for (let waited = 0; waited < ms; waited += 200) {
    const found = workPage(view);
    if (found !== undefined) {
      await found.waitForSelector(".exo-natural-child-content > *", { timeout: ms });
      await page.waitForTimeout(500);
      return found;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`no ${view} window`);
}
/** A slow PC takes a while to take a window down; a window that stays is reported by the check after this. */
async function waitClosed(view, ms = 15_000) {
  for (let waited = 0; waited < ms && await childInfo(view) !== undefined; waited += 200) await page.waitForTimeout(200);
}
const childInfo = async (view) => (await childWindows()).find((window) => window.url.endsWith(`w=work-${view}`));
const onChild = (view, action, argument) => app.evaluate(({ BrowserWindow }, [suffix, name, value]) => {
  const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().endsWith(suffix));
  if (name === "setBounds") window.setBounds(value);
  if (name === "close") window.close();
  if (name === "views") return window.contentView.children.length;
  return window.getBounds();
}, [`w=work-${view}`, action, argument]);
const near = (a, b) => ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) <= 2);
const allContents = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().length);
const openProject = async (folder) => {
  await app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] }); }, folder);
  await command("maginalia.project.open");
  await page.waitForTimeout(2000);
};

const settingsBounds = { x: 60, y: 60, width: 900, height: 640 };

const workScenarios = {
  async settings() {
    await command("maginalia.settings.open");
    const child = await waitWork("settings");
    check("設定 opens one window with its title", (await childWindows()).length === 1 && (await childInfo("settings")).title === "設定 — MAGINALIA", (await childInfo("settings")).title);
    await command("maginalia.settings.open");
    check("opening 設定 again adds no window", (await childWindows()).length === 1);
    const panel = await child.locator(".settings-panel").boundingBox();
    check("the settings panel in the child is visible and wide", await child.locator(".settings-panel").isVisible() && panel.width > 300, `${Math.round(panel.width)}px`);
    check("the main window shows no settings tab", await page.locator(".settings-panel").count() === 0 && await page.locator("[data-settings-open]").count() === 0);
    check("the child has no logo", await child.locator(".exo-natural-brand").count() === 0);
    await shot(child, "settings-960");

    const scale = child.locator('select[data-setting-id="maginalia.exo.scale"]');
    await scale.selectOption("large");
    await page.waitForTimeout(800);
    const scales = [await page.evaluate(() => document.documentElement.getAttribute("data-exo-scale")), await child.evaluate(() => document.documentElement.getAttribute("data-exo-scale")),
      await child.evaluate(() => document.querySelector("sp-theme").getAttribute("scale")), await page.evaluate(() => document.querySelector("sp-theme.exo-natural-sp-theme").getAttribute("scale"))];
    check("changing 文字とボタンの大きさ in the child applies to both windows", scales.every((value) => value === "large"), scales.join());
    await scale.selectOption("medium");

    await command("maginalia.settings.shortcuts");
    check("a category command shows its category in the window", await child.locator('.settings-panel-nav-item[data-category="shortcuts"][aria-current="true"]').count() === 1 && (await childWindows()).length === 1);

    await child.locator(".settings-panel-search-input").click();
    await child.keyboard.type("ab");
    check("typing in the child stays in its field", (await child.locator(".settings-panel-search-input").inputValue()).endsWith("ab"));
    await child.locator(".settings-panel-search-input").fill("");

    // Every application menu install gives the child windows the menu again (Windows).
    const contentOf = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find((entry) => entry.webContents.getURL().endsWith("w=work-settings")).getContentBounds());
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().endsWith("w=work-settings"));
      const original = window.setMenu.bind(window);
      globalThis.__menuCalls = [];
      window.setMenu = (menu) => { globalThis.__menuCalls.push(menu === null ? "none" : "menu"); original(menu); };
    });
    const contentBefore = await contentOf();
    await child.getByRole("button", { name: /ユーザー設定をすべて/u }).first().click();
    await page.waitForTimeout(600);
    const menuCalls = await app.evaluate(() => globalThis.__menuCalls);
    check("after an application menu update the child has no menu again, and its content does not move",
      menuCalls.at(-1) === "none" && JSON.stringify(await contentOf()) === JSON.stringify(contentBefore), `${menuCalls.join()} ${JSON.stringify([contentBefore, await contentOf()])}`);
    check("a confirmation asked from the window opens in it", await child.locator("dialog.settings-confirm-dialog").count() === 1 && await page.locator("dialog.settings-confirm-dialog").count() === 0);
    await child.locator("dialog.settings-confirm-dialog [data-action=cancel]").click();

    await child.locator(".settings-panel-nav-item", { hasText: "配置" }).click();
    await page.waitForTimeout(500);
    const save = child.locator(".exo-natural-layouts").getByRole("button", { name: "今の配置を保存…" });
    const look = await save.evaluate((node) => ({ height: node.getBoundingClientRect().height, background: getComputedStyle(node).backgroundColor }));
    check("the 配置 buttons are styled in the child", look.height > 0 && !["rgba(0, 0, 0, 0)", "transparent"].includes(look.background), JSON.stringify(look));
    const spectrum = await child.evaluate(async () => {
      const button = document.createElement("sp-button");
      button.textContent = "確認";
      document.querySelector("sp-theme").append(button);
      await button.updateComplete;
      const result = { defined: customElements.get("sp-button") !== undefined, height: button.getBoundingClientRect().height, background: getComputedStyle(button).backgroundColor };
      button.remove();
      return result;
    });
    check("Spectrum is registered and styled in the child", spectrum.defined && spectrum.height > 0 && !["rgba(0, 0, 0, 0)", "transparent"].includes(spectrum.background), JSON.stringify(spectrum));
    await save.click();
    await page.waitForTimeout(500);
    check("the 配置 question is asked in the child", await child.locator("dialog.exo-natural-dialog").count() === 1 && await page.locator("dialog.exo-natural-dialog").count() === 0);
    await child.locator("dialog.exo-natural-dialog").getByRole("button", { name: "やめる" }).click();
    await shot(child, "settings-layouts");

    const canvas = () => child.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim());
    const before = await canvas();
    await command("テーマ: 夜");
    check("a theme change reaches the child", await canvas() !== before && await child.evaluate(() => document.querySelector("sp-theme").getAttribute("color")) === "dark", `${before} -> ${await canvas()}`);
    await child.locator(".settings-panel-nav-item").first().click();
    await shot(child, "settings-night");
    await command("テーマ: 紙");

    await child.keyboard.press("Control+Shift+P");
    await page.waitForTimeout(800);
    check("Ctrl+Shift+P in the child opens the palette of the main window", await page.locator(".command-palette").isVisible());
    await page.keyboard.press("Escape");

    await onChild("settings", "setBounds", { x: 40, y: 40, width: 640, height: 420 });
    await page.waitForTimeout(600);
    await child.locator(".settings-panel-nav-item").first().click();
    await shot(child, "settings-640");
    const small = await child.locator(".settings-panel").boundingBox();
    const overflow = await child.evaluate(() => document.querySelector(".exo-natural-child-content").scrollWidth - document.querySelector(".exo-natural-child-content").clientWidth);
    check("at 640x420 the panel fits without sideways scrolling", small.width > 300 && overflow <= 1, `${Math.round(small.width)}px, ${overflow}`);
  },

  async exportWindow() {
    await page.locator('sp-action-menu[label="書き出す"]').click();
    await page.waitForTimeout(500);
    await page.locator('sp-action-menu[label="書き出す"] > sp-menu-item', { hasText: "書き出しの設定" }).click();
    const child = await waitWork("export");
    check("書き出し opens its own window with the document's name", (await childWindows()).length === 2 && /^書き出し：.*原稿.* — MAGINALIA$/u.test((await childInfo("export")).title), (await childInfo("export")).title);
    await command("maginalia.export.openSettings");
    check("opening 書き出し again adds no window", (await childWindows()).length === 2);
    const categories = await child.locator(".settings-panel-nav-item").allTextContents();
    check("the export window has the export rows, 注の書式設定 and presets only", categories.join() === "書き出し,注の書式設定,書き出しプリセット", categories.join());
    await shot(child, "export-960");
    await child.locator('select[data-setting-id="maginalia.export.orientation"]').selectOption("landscape");
    await page.waitForTimeout(500);
    const other = workPage("settings");
    await other.locator(".settings-panel-nav-item", { hasText: /^書き出し$/u }).click();
    check("both windows follow the same settings", await other.locator('select[data-setting-id="maginalia.export.orientation"]').inputValue() === "landscape");
    await command("maginalia.exportPreset.open");
    check("the presets command shows the presets", await child.locator('.settings-panel-nav-item[data-category="export-presets"][aria-current="true"]').count() === 1,
      (await child.locator('.settings-panel-nav-item[aria-current="true"]').allTextContents()).join());
    await shot(child, "export-presets");
    await child.locator(".export-presets-open-settings").click();
    await page.waitForTimeout(400);
    check("書き出し設定を開く stays in the export window", await child.locator('.settings-panel-nav-item[data-category="書き出し"][aria-current="true"]').count() === 1 && (await childWindows()).length === 2);
    await child.locator('select[data-setting-id="maginalia.export.orientation"]').selectOption("portrait");
    await onChild("export", "setBounds", { x: 60, y: 60, width: 640, height: 420 });
    await page.waitForTimeout(600);
    await shot(child, "export-640");
  },

  async mods() {
    await command("maginalia.mods.manage");
    const child = await waitWork("mods");
    check("MOD 管理 opens its own window", (await childWindows()).length === 3 && (await childInfo("mods")).title === "MOD 管理 — MAGINALIA", (await childInfo("mods")).title);
    await command("maginalia.mods.manage");
    check("opening MOD 管理 again adds no window", (await childWindows()).length === 3);
    check("it has the list and the install buttons, and the main window no dialog", await child.locator(".mod-manager-list").isVisible() &&
      await child.getByRole("button", { name: "フォルダから導入…" }).isVisible() && await child.getByRole("button", { name: "ZIP から導入…" }).isVisible() &&
      await page.locator("#mod-manager-dialog[open]").count() === 0);
    await shot(child, "mods-960");
    await onChild("mods", "setBounds", { x: 80, y: 80, width: 640, height: 420 });
    await page.waitForTimeout(600);
    await shot(child, "mods-640");
  },

  async reviewer() {
    const before = await allContents();
    await command("maginalia.shelf.openReviewer");
    const child = await waitWork("reviewer");
    check("レビュワー opens its own window", (await childWindows()).length === 4 && (await childInfo("reviewer")).title === "レビュワー — MAGINALIA", (await childInfo("reviewer")).title);
    let views = 0;
    let message = "";
    for (let waited = 0; waited < 60_000; waited += 500) {
      views = await onChild("reviewer", "views");
      message = await child.locator(".reviewer-window-message").evaluate((node) => (node.hidden ? "" : node.textContent));
      if (!message.includes("開いています")) break;
      await page.waitForTimeout(500);
    }
    const shown = message === "" && views >= 1;
    check(`the Reviewer shows ${shown ? "its view" : "the unavailable message and もう一度"}`, shown || (message.includes("利用できません") && await child.getByRole("button", { name: "もう一度" }).isVisible()), `views ${views}, ${message}`);
    if (shown) {
      const fit = () => app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().endsWith("w=work-reviewer"));
        const [width, height] = window.getContentSize();
        return { view: window.contentView.children.at(-1).getBounds(), width, height };
      });
      const fills = (at) => at.view.x <= 2 && at.view.y <= 2 && Math.abs(at.view.width - at.width) <= 2 && Math.abs(at.view.height - at.height) <= 2;
      check("the Reviewer fills its window", fills(await fit()), JSON.stringify(await fit()));
      await onChild("reviewer", "setBounds", { x: 70, y: 70, width: 700, height: 500 });
      await page.waitForTimeout(800);
      check("… and follows its size", fills(await fit()), JSON.stringify(await fit()));
    }
    check("the central service view stays hidden", await page.locator("#central-service-view").evaluate((node) => node.hidden));
    await command("maginalia.shelf.openReviewer");
    check("opening レビュワー again adds no window", (await childWindows()).length === 4);
    await shot(child, "reviewer");
    await command("maginalia.settings.open");
    check("設定 asks nothing while the Reviewer has its own window", await page.locator("dialog.settings-confirm-dialog").count() === 0 && await workPage("settings").locator("dialog.settings-confirm-dialog").count() === 0);

    await onChild("reviewer", "close");
    await page.waitForTimeout(1200);
    check("closing one child leaves the others", (await childWindows()).length === 3);
    check("the Reviewer's view went with its window", await allContents() <= before, `${before} -> ${await allContents()}`);
    await command("maginalia.shelf.openReviewer");
    await waitWork("reviewer");
    check("レビュワー opens again", (await childWindows()).length === 4);
    await command("maginalia.shelf.closeReviewer");
    check("エディターに戻る closes the Reviewer window", (await childWindows()).length === 3 && workPage("reviewer") === undefined);
  },

  async closing() {
    const documents = await documentTabs();
    await workPage("export").keyboard.press("Control+w").catch(() => undefined);
    await page.waitForTimeout(1200);
    check("Ctrl+W in a child closes it, not the document",
      (await childWindows()).length === 2 && documents.length === 1 && !documents.includes("doc:none") && (await documentTabs()).join() === documents.join(), `${documents} -> ${await documentTabs()}`);
    await onChild("mods", "close");
    await waitClosed("mods");
    await command("maginalia.settings.close");
    await waitClosed("settings");
    check("設定を閉じる closes the window", (await childWindows()).length === 0, (await childWindows()).map((window) => window.url).join());
  },

  async dialogGone() {
    const resetAll = (target) => target.getByRole("button", { name: /ユーザー設定をすべて/u }).first();
    await command("maginalia.settings.open");
    let child = await waitWork("settings");
    await resetAll(child).click();
    await child.locator("dialog.settings-confirm-dialog").waitFor();
    await onChild("settings", "close");
    await page.waitForTimeout(1000);
    await command("maginalia.settings.open");
    child = await waitWork("settings");
    await resetAll(child).click();
    await page.waitForTimeout(600);
    check("a question left open in a closed window does not block the next one", await child.locator("dialog.settings-confirm-dialog").count() === 1);
    await child.locator("dialog.settings-confirm-dialog [data-action=cancel]").click();
    await command("maginalia.settings.close");
  },

  async positions() {
    await command("maginalia.settings.open");
    await waitWork("settings");
    await onChild("settings", "setBounds", settingsBounds);
    await page.waitForTimeout(600);
    const moved = await onChild("settings", "bounds");
    await onChild("settings", "close");
    await page.waitForTimeout(800);
    await command("maginalia.settings.open");
    await waitWork("settings");
    check("reopening restores the position and size", near(await onChild("settings", "bounds"), moved), JSON.stringify([moved, await onChild("settings", "bounds")]));
    // Moved and closed at once: the position is still kept.
    const again = { x: 90, y: 70, width: 820, height: 600 };
    await onChild("settings", "setBounds", again);
    const placed = await onChild("settings", "bounds");
    await onChild("settings", "close");
    await page.waitForTimeout(800);
    check("no errors in the main window or the children", errors.length === 0, errors.slice(0, 5).join(" | "));

    watching = false;
    await app.close();
    await launch();
    await command("maginalia.settings.open");
    await waitWork("settings");
    check("the position is restored after a restart", near(await onChild("settings", "bounds"), placed), JSON.stringify([placed, await onChild("settings", "bounds")]));
    await command("maginalia.settings.close");
  }
};

const documentTabs = () => page.locator('.exo-natural [data-tab-panel^="doc:"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-tab-panel")));
const mainAction = (name, value) => app.evaluate(({ BrowserWindow }, [action, argument]) => {
  const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().includes("index.html"));
  if (action === "setBounds") window.setBounds(argument);
  if (action === "close") window.close();
}, [name, value]);
const windowEntries = async (project) => JSON.parse(await readFile(path.join(project, ".maginalia", "exo", "natural", "layout.json"), "utf8")).windows;
/** The context bar floats inside the frame that holds the editor, in its middle and above the text. */
const barPlace = () => page.evaluate(() => {
  const bar = document.querySelector(".exo-natural-toolbar").getBoundingClientRect();
  const frame = document.querySelector("[data-exo-editor-host]").closest(".dv-groupview").getBoundingClientRect();
  const text = document.querySelector("[data-exo-editor-host] .cm-editor").getBoundingClientRect();
  return { off: Math.round(bar.x + bar.width / 2 - (frame.x + frame.width / 2)), inside: bar.x >= frame.x && bar.right <= frame.right && bar.top > frame.top, clear: bar.bottom <= text.top, height: Math.round(bar.height) };
});

// ------------------------------------------------------------ the header, the context bar, places and quotations

const QUOTE_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
async function createConfiguredShelf(shelfRoot) {
  const isbn13 = "9780000000002";
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "試験の本棚", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "books", `${isbn13}.json`), `${JSON.stringify({ type: "book", version: "0.1", id: `isbn:${isbn13}`, isbn13, title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020 })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "annotations", "annotation-0.json"), `${JSON.stringify({
    type: "annotation", version: "0.1", id: QUOTE_ID, source: `isbn:${isbn13}`, location: { page: 42 }, quote: "思想は時代の子である", privateMemo: "",
    deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: "smoke-annotation", digest: "sha256:window-smoke-0" } }
  })}\n`, "utf8");
  await writeFile(path.join(profile, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelfRoot)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");
}

async function extraScenarios(project) {
  watching = true;
  errors.length = 0;
  await command("natural.layout.reset");

  await mainAction("setBounds", { x: 20, y: 20, width: 1440, height: 860 });
  await page.waitForTimeout(1200);
  const wide = await barPlace();
  check("at 1440 the context bar floats in the middle of the manuscript's frame, clear of the text", Math.abs(wide.off) <= 1 && wide.inside && wide.clear, JSON.stringify(wide));
  const location = await page.evaluate(() => {
    const node = document.querySelector(".exo-natural-location");
    return { text: node.textContent, cut: [node, ...node.children].some((part) => part.scrollWidth > part.clientWidth + 1), width: Math.round(node.getBoundingClientRect().width) };
  });
  check("at 1440 現在地 is shown whole", !location.cut && location.width > 0, JSON.stringify(location));
  await shot(page, "main-1440");
  await mainAction("setBounds", { x: 20, y: 20, width: 1100, height: 720 });
  await page.waitForTimeout(1200);
  const narrow = await barPlace();
  check("after a resize the context bar is still there, as one row", Math.abs(narrow.off) <= 1 && narrow.inside && narrow.clear && narrow.height === wide.height, JSON.stringify(narrow));

  // Return places: floating and bottom.
  const floating = () => page.locator('.dv-resize-container [data-tab-panel="record"]').count();
  await command("natural.panel.show");
  await operate(page, "record", "浮かせる");
  await operate(page, "record", "別のウィンドウで開く");
  await waitPanels(1);
  await command("natural.window.returnAll");
  await page.waitForTimeout(1000);
  check("a panel taken from a floating frame returns floating", await floating() === 1);
  await command("natural.layout.reset");
  await operate(page, "record", "下ペインへ移す");
  const below = () => page.evaluate(() => {
    const top = (selector) => document.querySelector(selector).closest(".dv-groupview").getBoundingClientRect().top;
    return top('[data-tab-panel="record"]') > top('[data-tab-panel^="doc:"]') + 100;
  });
  const wasBelow = await below();
  await operate(page, "record", (await tabsIn(page, "record")).length > 1 ? SHELF_ONLY : "別のウィンドウで開く");
  await waitPanels(1);
  await command("natural.window.returnAll");
  await page.waitForTimeout(1000);
  check("a panel taken from the bottom pane returns there", wasBelow && await page.locator('[data-tab-panel="record"]').count() === 1 && await below());
  await command("natural.layout.reset");
  await page.waitForTimeout(1000);

  // Ctrl+W in a panel window returns the panel; the document stays.
  await operate(page, "library", SHELF_ONLY);
  let [child] = await waitPanels(1);
  const documents = await documentTabs();
  await child.locator('[data-tab-panel="library"]').click();
  await child.keyboard.press("Control+w").catch(() => undefined);
  await page.waitForTimeout(1500);
  check("Ctrl+W in a panel window returns the panel and keeps the document",
    (await childWindows()).length === 0 && await page.locator('[data-tab-panel="library"]').count() === 1 && documents.length === 1 && !documents.includes("doc:none") && (await documentTabs()).join() === documents.join(),
    `${documents} -> ${await documentTabs()}`);

  // A quotation chosen in the 本棚 window goes into the manuscript of the main window.
  await createConfiguredShelf(path.join(root, "shelf"));
  await operate(page, "library", SHELF_ONLY);
  [child] = await waitPanels(1);
  await page.locator("[data-document-panel] .cm-content").first().click();
  await page.keyboard.press("Control+End");
  const search = child.locator("input.exo-natural-search");
  await search.click();
  await child.keyboard.type("思想");
  await child.keyboard.press("Enter");
  const row = child.locator(".exo-natural-row", { hasText: "思想は時代の子である" });
  const found = await row.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("the 本棚 window lists the quotation", found, await child.locator('[data-panel="library"]').innerText());
  if (found) {
    await row.click();
    await page.waitForTimeout(1000);
    await child.locator(".exo-natural-panel-action", { hasText: "選んだ引用を挿入" }).click();
    await page.waitForTimeout(2000);
    await command("maginalia.document.save");
    // 二章 is the manuscript on screen.
    const text = await readFile(path.join(project, "二章.md"), "utf8");
    check("「選んだ引用を挿入」 in the window puts the quotation into the main manuscript", text.includes("maginalia:quote-ref") && text.includes(QUOTE_ID), JSON.stringify(text));
  }

  // The window survives a reload, a switch of the screen form and closing the main window.
  await child.evaluate(() => undefined);
  await page.waitForTimeout(2000);
  const kept = async (name) => check(name, (await windowEntries(project)).map((entry) => entry.panels.join()).join(";") === "library", JSON.stringify(await windowEntries(project)));
  watching = false;
  await chooseNatural();
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await openProject(project);
  await waitPanels(1);
  await kept("layout.json keeps the window over a reload of the main window");

  const switchTo = async (target) => {
    const appeared = app.waitForEvent("window", { timeout: 30_000 });
    await command("exo.switch");
    await page.locator(`.exo-switch-dialog input[value="${target}"]`).check();
    await page.locator(".exo-switch-dialog-ok").click().catch(() => undefined);
    page = await appeared;
    watch(page, "main");
    await page.waitForSelector(target === "natural" ? ".exo-natural .dv-dockview" : "#workbench:not([hidden])", { timeout: 30_000 });
    await page.waitForTimeout(3000);
  };
  // A switch needs natural as the stored setting too, not only what chooseNatural puts in localStorage.
  await app.close();
  const settingsFile = path.join(profile, "settings", "user-settings.json");
  const settings = JSON.parse(await readFile(settingsFile, "utf8"));
  settings.values = { ...settings.values, "maginalia.exo.active": "natural" };
  await writeFile(settingsFile, `${JSON.stringify(settings)}\n`, "utf8");
  await launch();
  await openProject(project);
  await waitPanels(1);
  await switchTo("classic");
  await kept("layout.json keeps the window over a switch to classic");
  await switchTo("natural");
  await openProject(project);
  await waitPanels(1);
  await kept("the window is back after switching to natural again");

  await mainAction("close").catch(() => undefined);
  check("closing the main window with a panel window open quits", await exitedWithin(mainPid, 30_000));
  await kept("layout.json keeps the window when the main window is closed");
  await launch();
  await openProject(project);
  [child] = await waitPanels(1);
  check("after closing by the main window the panel window is restored", await child.locator('[data-tab-panel="library"]').count() === 1 && await page.locator('[data-tab-panel="library"]').count() === 0);
  await command("natural.window.returnAll");
  await page.waitForTimeout(1500);
}

// ------------------------------------------------------------ panel windows (unit 3)

const panelWindowPages = () => app.windows().filter((target) => !target.isClosed() && /window\.html\?w=w\d+$/u.test(target.url()));
async function waitPanels(count, ms = 15_000) {
  for (let waited = 0; waited < ms; waited += 200) {
    const found = panelWindowPages();
    if (found.length === count && (await childWindows()).length === count) {
      for (const target of found) await target.waitForSelector(".exo-natural-panelwin [data-panel]", { timeout: ms });
      await page.waitForTimeout(500);
      return found;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`expected ${count} panel windows, got ${panelWindowPages().length}`);
}
const panelPage = (panel) => (async () => {
  for (const target of panelWindowPages()) if (await target.locator(`[data-tab-panel="${panel}"]`).count() === 1) return target;
  throw new Error(`no window holds ${panel}`);
})();
const tabsIn = (target, panel) => target.evaluate((id) => [...document.querySelector(`[data-tab-panel="${id}"]`)?.closest(".dv-groupview")?.querySelectorAll("[data-tab-panel]") ?? []].map((tab) => tab.getAttribute("data-tab-panel")), panel);
/** By mouse: the tab, the frame's 操作 menu, the entry. */
async function operate(target, panel, label) {
  await target.locator(`[data-tab-panel="${panel}"]`).click();
  const frame = target.locator(".dv-groupview", { has: target.locator(`[data-tab-panel="${panel}"]`) });
  await frame.locator("sp-action-menu.exo-natural-ops").click();
  await target.waitForTimeout(500);
  await frame.locator("sp-action-menu.exo-natural-ops > sp-menu-item").getByText(label, { exact: true }).click();
  await page.waitForTimeout(1000);
}
const onPanels = (target, action, value) => app.evaluate(({ BrowserWindow }, [url, name, argument]) => {
  const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL() === url);
  if (name === "setBounds") window.setBounds(argument);
  if (name === "close") window.close();
  return window.getBounds();
}, [target.url(), action, value]);
const metrics = () => app.evaluate(({ app: electronApp }) => {
  const all = electronApp.getAppMetrics();
  return { kb: all.reduce((sum, metric) => sum + metric.memory.workingSetSize, 0), renderers: all.filter((metric) => metric.type === "Tab").length };
});
const settledMetrics = async () => { await page.waitForTimeout(6000); return metrics(); };
const SHELF_ONLY = "別のウィンドウで開く（このパネルだけ）";
const WHOLE = "別のウィンドウで開く（枠ごと）";
const BACK = "メインのウィンドウに戻す";

async function panelScenarios(project, other) {
  watching = true;
  errors.length = 0;
  await openProject(project);
  await command("natural.layout.reset");
  const order = ["library", "references", "properties"];
  check("the shelf frame starts with its three tabs", (await tabsIn(page, "library")).join() === order.join(), (await tabsIn(page, "library")).join());

  await operate(page, "library", SHELF_ONLY);
  let [child] = await waitPanels(1);
  check("本棚 opens in a window of its own, titled after it", (await childWindows())[0].title === "本棚 — MAGINALIA" && await page.locator('[data-tab-panel="library"]').count() === 0, (await childWindows())[0].title);
  const search = child.locator("input.exo-natural-search");
  await search.click();
  await child.keyboard.type("夏目");
  await child.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  check("typing and Enter in the child's search box keep the value", await search.inputValue() === "夏目", await search.inputValue());
  await shot(child, "panel-one-light");

  await page.locator('sp-action-menu[label="表示"]').click();
  await page.waitForTimeout(500);
  const item = page.locator('sp-action-menu[label="表示"] > sp-menu-item', { hasText: "本棚" }).first();
  check("表示 lists the panel in a window as open, without a copy in the dock", (await item.textContent()).startsWith("✓") && await page.locator('[data-tab-panel="library"]').count() === 0, await item.textContent());
  check("表示 offers to bring every window back", await page.locator('sp-action-menu[label="表示"] sp-menu[slot="submenu"] > sp-menu-item', { hasText: "別ウィンドウを全部メインに戻す" }).count() === 1);
  await page.keyboard.press("Escape");

  await onPanels(child, "close");
  await page.waitForTimeout(1500);
  check("closing the child puts 本棚 back in the same frame and tab index", (await childWindows()).length === 0 && (await tabsIn(page, "library")).join() === order.join(), (await tabsIn(page, "library")).join());
  check("the query ran: the main shelf shows it", await page.locator('[data-panel="library"] input.exo-natural-search').inputValue() === "夏目");

  await operate(page, "library", WHOLE);
  [child] = await waitPanels(1);
  check("the whole frame opens in one window, tabs in order", (await tabsIn(child, "library")).join() === order.join() && (await childWindows())[0].title === "本棚・注と引用・文書の情報 — MAGINALIA", (await childWindows())[0].title);
  await shot(child, "panel-three-light");
  await onPanels(child, "setBounds", { x: 60, y: 60, width: 280, height: 200 });
  await page.waitForTimeout(800);
  await shot(child, "panel-three-280-light");
  const overflow = await child.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("at 280x200 the window does not scroll sideways", overflow <= 1, `${overflow}`);
  await command("テーマ: 夜");
  await shot(child, "panel-three-280-dark");
  await onPanels(child, "setBounds", { x: 60, y: 60, width: 480, height: 600 });
  await page.waitForTimeout(800);
  await shot(child, "panel-three-dark");
  await operate(child, "references", "このパネルをメインに戻す");
  check("このパネルをメインに戻す returns one panel", await page.locator('[data-tab-panel="references"]').count() === 1 && (await childWindows())[0].title === "本棚・文書の情報 — MAGINALIA", (await childWindows())[0].title);
  await child.locator(".exo-natural-panelwin-header").getByText(BACK).click();
  await page.waitForTimeout(1500);
  check("メインのウィンドウに戻す brings the frame back", (await childWindows()).length === 0 && (await tabsIn(page, "library")).join() === order.join(), (await tabsIn(page, "library")).join());

  await operate(page, "library", SHELF_ONLY);
  await waitPanels(1);
  await shot(await panelPage("library"), "panel-one-dark");
  await command("テーマ: 紙");
  await operate(page, "workspace", "別のウィンドウで開く");
  await waitPanels(2);
  await command("natural.window.returnAll");
  await page.waitForTimeout(1000);
  check("returnAll brings both windows back", (await childWindows()).length === 0 && (await tabsIn(page, "library")).join() === order.join() && await page.locator('[data-tab-panel="workspace"]').count() === 1);

  // A command from a child acts on the main window, and the main window's state reaches the child.
  await operate(page, "workspace", "別のウィンドウで開く");
  await operate(page, "outline", "別のウィンドウで開く");
  await waitPanels(2);
  const files = await panelPage("workspace");
  await files.locator(".exo-natural-row", { hasText: "二章" }).click();
  await page.waitForTimeout(2000);
  check("a row chosen in the child opens the document in the main window", await page.locator('[data-tab-panel^="doc:"]', { hasText: "二章" }).count() === 1);
  await page.locator("[data-document-panel] .cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n\n## 追加の見出し\n");
  await page.waitForTimeout(1500);
  check("a change in the main window shows in the child", await (await panelPage("outline")).locator(".exo-natural-row", { hasText: "追加の見出し" }).count() === 1);
  await command("maginalia.document.save");
  await command("natural.window.returnAll");

  // Saved with the Project and restored.
  await operate(page, "library", WHOLE);
  [child] = await waitPanels(1);
  await child.locator('[data-tab-panel="references"]').click();
  await onPanels(child, "setBounds", { x: 120, y: 90, width: 520, height: 480 });
  await page.waitForTimeout(2500);
  const placed = await onPanels(child, "bounds");
  check("no errors in the main window or the children (panels)", errors.length === 0, errors.slice(0, 5).join(" | "));
  watching = false;
  await app.close();
  const file = path.join(project, ".maginalia", "exo", "natural", "layout.json");
  const text = await readFile(file, "utf8");
  const saved = JSON.parse(text).windows;
  check("layout.json keeps the window after quitting", saved.length === 1 && saved[0].panels.join() === order.join() && saved[0].active === "references", JSON.stringify(saved));
  check("layout.json holds no paths or document names", !text.includes("研究") && !text.includes("原稿.md") && !text.includes("二章") && !text.includes(root.replace(/\\/gu, "\\\\")));

  await launch();
  await openProject(project);
  [child] = await waitPanels(1);
  const front = await child.locator(".dv-active-tab [data-tab-panel]").getAttribute("data-tab-panel");
  check("reopening the Project opens the same window, tabs, front tab and bounds", (await tabsIn(child, "library")).join() === order.join() && front === "references" && near(await onPanels(child, "bounds"), placed) && await page.locator('[data-tab-panel="library"]').count() === 0,
    `${front} ${JSON.stringify([placed, await onPanels(child, "bounds")])}`);
  await openProject(other);
  await page.waitForTimeout(1500);
  check("another Project has its own windows", (await childWindows()).length === 0 && await page.locator('[data-tab-panel="library"]').count() === 1);
  await openProject(project);
  [child] = await waitPanels(1);
  check("switching back brings the window back", (await tabsIn(child, "library")).join() === order.join() && await page.locator('[data-tab-panel="library"]').count() === 0);

  await command("natural.layout.reset");
  await page.waitForTimeout(1500);
  check("配置を初期に戻す puts the panels back in the dock", (await childWindows()).length === 0 && (await tabsIn(page, "library")).join() === order.join());
  await command("natural.layout.undo");
  [child] = await waitPanels(1);
  check("元に戻す opens the window again", (await tabsIn(child, "library")).join() === order.join() && await page.locator('[data-tab-panel="library"]').count() === 0);
  await command("natural.window.returnAll");

  const before = await settledMetrics();
  for (const panel of ["library", "workspace", "outline"]) await operate(page, panel, panel === "library" ? SHELF_ONLY : "別のウィンドウで開く");
  await waitPanels(3);
  const after = await settledMetrics();
  process.stdout.write(`INFO memory with 3 panel windows: ${(before.kb / 1024).toFixed(1)} MB -> ${(after.kb / 1024).toFixed(1)} MB (delta ${((after.kb - before.kb) / 1024).toFixed(1)} MB, target 30 MB)\n`);
  check("three panel windows add no renderer process", after.renderers === before.renderers, `${before.renderers} -> ${after.renderers}`);
  await command("natural.window.returnAll");
  check("no child window is left", (await childWindows()).length === 0);
}

const scenarios = {
  async opening() {
    const before = await renderers();
    const { granted, child } = await openChild("w1");
    check("a granted page opens", granted.kind === "granted" && child !== null, JSON.stringify(granted));
    const [info] = await childWindows();
    check("the child has no preload API", await child.evaluate(() => typeof window.maginalia === "undefined" && typeof window.require === "undefined"));
    check("the child reaches its opener, and the handshake names the window", (await smoke()).attached.join() === "w1", (await smoke()).attached.join());
    check("no renderer process was added", await renderers() === before && info.pid === await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("index.html")).webContents.getOSProcessId()), `renderers ${before} -> ${await renderers()}`);
    check("the child has no menu bar, its minimum size and a title", !info.menuBar && info.min[0] === 280 && info.min[1] === 200 && info.title === "MAGINALIA", JSON.stringify(info));

    for (const target of ["../../index.html", "https://example.com/"]) {
      await child.evaluate((url) => { window.location.href = url; }, target);
      await page.waitForTimeout(500);
    }
    check("the child cannot navigate away or open windows", (await childWindows())[0]?.url.endsWith("window.html?w=w1") === true && await child.evaluate(() => window.open("window.html", "other") === null));

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/exo/")).setBounds({ x: 40, y: 50, width: 520, height: 430 }));
    await page.waitForTimeout(800);
    const moved = (await smoke()).bounds.at(-1);
    check("moving the child reports its bounds", moved?.id === "w1" && Math.abs(moved.bounds.width - 520) <= 2 && Math.abs(moved.bounds.x - 40) <= 2, JSON.stringify(moved));

    const again = await prepare("w1");
    check("asking again for an open id focuses it instead", again.kind === "open" && (await childWindows()).length === 1);

    await page.evaluate(() => window.maginalia.exoWindows.close("w1"));
    await page.waitForTimeout(800);
    check("close(id) closes it and reports it", (await childWindows()).length === 0 && (await smoke()).closed.join() === "w1");
  },

  async denials() {
    check("a used grant does not open a second time", !await openRaw(childUrl("w1"), "exo-natural-w1"));
    check("no grant: denied", !await openRaw(childUrl("w2"), "exo-natural-w2"));
    await prepare("w3");
    check("another frame name: denied", !await openRaw(childUrl("w3"), "exo-natural-w4"));
    await prepare("w5");
    check("another exo's page: denied", !await openRaw("exo/classic/window.html?w=w5", "exo-natural-w5"));
    await prepare("w6");
    check("another page: denied", !await openRaw("index.html", "exo-natural-w6"));
    await prepare("w7");
    check("a web address: denied", !await openRaw("https://example.com/exo/natural/window.html", "exo-natural-w7"));
    check("a bad id or exo is refused", (await prepare("../x")).kind === "refused" && (await prepare("w8", { exoId: "other" })).kind === "refused");
    check("nothing opened", (await childWindows()).length === 0);
  },

  async bounds() {
    const { granted, child } = await openChild("work-export", { bounds: { x: 90_000, y: -90_000, width: 50, height: 50 } });
    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const b = granted.bounds;
    check("an off-screen request lands on the primary display", child !== null && b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height, JSON.stringify(b));
    const [info] = await childWindows();
    check("a work window has the larger minimum size", info.min[0] === 640 && info.min[1] === 420, info.min.join("x"));
  },

  async blank() {
    const { child } = await openChild("w11");
    await child.evaluate(() => { window.location.href = "about:blank"; }).catch(() => undefined);
    await page.waitForTimeout(800);
    check("a child that reaches about:blank is closed", !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((window) => window.webContents.getURL() === "about:blank"))));
  },

  async teardown() {
    await openChild("w9");
    const foreign = `file:///${root.replace(/\\/gu, "/")}/foreign.html`;
    await page.evaluate((url) => { window.location.href = url; }, foreign);
    await page.waitForTimeout(1500);
    check("a navigation the main window refuses keeps the children", (await childWindows()).length === 1 && page.url().includes("index.html"), `${(await childWindows()).length} ${page.url()}`);
    await chooseNatural();
    await page.reload();
    await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
    await page.waitForTimeout(1500);
    check("reloading the main window closes every child", (await childWindows()).length === 0, `${(await childWindows()).length}`);
    await installRecorder();

    await openChild("w10");
    await openChild("work-settings");
    check("two children are open before closing the main window", (await childWindows()).length === 2);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("index.html")).close()).catch(() => undefined);
    check("closing the main window quits the application", await exitedWithin(mainPid, 30_000));
  }
};

try {
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const project = path.join(root, "研究");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "原稿.md"), "# 研究\n\n本文。\n", "utf8");
  await launch();
  await openProject(project);
  await workScenarios.settings();
  await workScenarios.exportWindow();
  await workScenarios.mods();
  await workScenarios.reviewer();
  await workScenarios.closing();
  await workScenarios.dialogGone();
  await workScenarios.positions();
  const other = path.join(root, "別の研究");
  await mkdir(other, { recursive: true });
  await writeFile(path.join(other, "序.md"), "# 別\n", "utf8");
  await writeFile(path.join(project, "二章.md"), "# 二章\n\n本文。\n", "utf8");
  await panelScenarios(project, other);
  await openProject(project);
  await extraScenarios(project);
  // The core foundation below replaces natural's handshake with a recorder.
  await installRecorder();
  await scenarios.opening();
  await scenarios.denials();
  await scenarios.bounds();
  await page.evaluate(() => window.maginalia.exoWindows.close("work-export"));
  await scenarios.blank();
  await scenarios.teardown();
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL smoke stopped — ${error instanceof Error ? error.stack : String(error)}\n`);
} finally {
  if (mainPid !== undefined && isRunning(mainPid)) process.kill(mainPid);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
}
process.stdout.write(failed === 0 ? "exo natural window smoke: PASS\n" : `exo natural window smoke: ${failed} FAIL\n`);
process.exit(failed === 0 ? 0 : 1);
