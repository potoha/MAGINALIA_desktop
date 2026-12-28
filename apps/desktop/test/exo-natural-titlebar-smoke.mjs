// Real Electron smoke for natural's top band as the title bar (N5, NWN-12): the frame chosen from the settings file,
// the window buttons' room and colours, replacing the main window when 「画面の形」 changes, and core's strip.
// SHOTS=<folder> writes pictures (OS capture, so the window buttons are in them when the OS draws them).
// Usage: npm run build && node test/exo-natural-titlebar-smoke.mjs
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-titlebar-"));
const profile = path.join(root, "profile");
const project = path.join(root, "研究");
const manuscript = path.join(project, "原稿.md");
const errors = [];
let app;
let page;
let mainPid;
const isRunning = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const watch = (target) => {
  target.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  target.on("pageerror", (error) => errors.push(error.message));
  void acceptQuestions(target);
};

async function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  app.on("window", watch);
  page = await firstAppWindow(app);
  watch(page);
  mainPid = await app.evaluate(() => process.pid);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2500);
}

const isMain = (target) => !target.isClosed() && target.url().includes("/renderer/index.html");
const mains = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
  .filter((window) => window.webContents.getURL().includes("/renderer/index.html")).length);
const allWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const windowInfo = () => app.evaluate(({ BrowserWindow, Menu }) => {
  const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().includes("/renderer/index.html"));
  return {
    id: window.id, bounds: window.getBounds(), content: window.getContentBounds(), maximized: window.isMaximized(),
    visible: window.isVisible(), menuBar: window.isMenuBarVisible(), menu: Menu.getApplicationMenu() !== null
  };
});
const onMain = (name, value) => app.evaluate(({ BrowserWindow }, [action, argument]) => {
  const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().includes("/renderer/index.html"));
  if (action === "setBounds") window.setBounds(argument);
  if (action === "maximize") window.maximize();
  if (action === "unmaximize") window.unmaximize();
}, [name, value]);
const overlayVisible = () => page.evaluate(() => navigator.windowControlsOverlay?.visible === true);

async function command(id) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/renderer/index.html")).focus());
  await page.bringToFront();
  await page.keyboard.press("Control+Shift+P");
  await page.waitForTimeout(300);
  await page.keyboard.type(id);
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1200);
}

async function shot(name) {
  if (!process.env.SHOTS) return;
  await mkdir(process.env.SHOTS, { recursive: true });
  // The OS picture of the window includes its buttons; a page screenshot does not.
  const data = await app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
    const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().includes("/renderer/index.html"));
    window.moveTop();
    window.focus();
    const scale = screen.getDisplayMatching(window.getBounds()).scaleFactor;
    const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: Math.round(window.getBounds().width * scale), height: Math.round(window.getBounds().height * scale) } });
    const source = sources.find((entry) => entry.id === window.getMediaSourceId());
    return source === undefined || source.thumbnail.isEmpty() ? null : source.thumbnail.toPNG().toString("base64");
  });
  if (data !== null) await writeFile(path.join(process.env.SHOTS, `titlebar-${name}.png`), Buffer.from(data, "base64"));
  await page.screenshot({ path: path.join(process.env.SHOTS, `titlebar-page-${name}.png`) });
}

/** Where the window buttons are (right of the title bar area), and every header part that reaches under them. */
const headerLayout = () => page.evaluate(() => {
  const overlay = navigator.windowControlsOverlay;
  const area = overlay.getTitlebarAreaRect();
  const header = document.querySelector(".exo-natural-topbar");
  const parts = [...header.querySelectorAll(":scope > *, .exo-natural-menubar > *, .exo-natural-inputbar > *")]
    .filter((node) => !node.classList.contains("exo-natural-location") && node.getBoundingClientRect().width > 0);
  const boxes = parts.map((node) => ({ name: node.className || node.tagName, box: node.getBoundingClientRect() }));
  const outer = [...header.children].filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.getBoundingClientRect());
  return {
    innerWidth: window.innerWidth,
    buttonsFrom: area.x + area.width,
    areaHeight: area.height,
    headerHeight: header.getBoundingClientRect().height,
    under: boxes.filter(({ box }) => box.right > area.x + area.width + 0.5 || box.left < -0.5).map(({ name, box }) => `${name}@${Math.round(box.right)}`),
    overlapping: outer.slice(1).filter((box, index) => box.left < outer[index].right - 0.5).length,
    tall: boxes.filter(({ box }) => box.bottom > header.getBoundingClientRect().bottom + 0.5).map(({ name }) => name),
    // A menu label that wrapped to two lines.
    wrapped: [...header.querySelectorAll("sp-action-menu")].filter((node) => node.getBoundingClientRect().height > 45).length,
    input: Math.round(header.querySelector(".exo-natural-inputbar").getBoundingClientRect().width)
  };
});

async function layoutAt(width, scale) {
  await page.evaluate((value) => document.documentElement.setAttribute("data-exo-scale", value), scale);
  await onMain("setBounds", { x: 20, y: 20, width, height: 700 });
  await page.waitForTimeout(800);
  const layout = await headerLayout();
  check(`header clear of the window buttons at ${width} (${scale})`,
    layout.under.length === 0 && layout.overlapping === 0 && layout.tall.length === 0 && layout.wrapped === 0, JSON.stringify(layout));
  check(`overlay is as high as the header at ${width} (${scale})`, Math.abs(layout.areaHeight - (layout.headerHeight - 1)) <= 1, `${layout.areaHeight} / ${layout.headerHeight}`);
  await shot(`${width}-${scale}`);
}

const regions = () => page.evaluate(() => {
  const of = (selector) => {
    const node = document.querySelector(selector);
    return node === null ? "missing" : getComputedStyle(node).getPropertyValue("-webkit-app-region") || getComputedStyle(node).getPropertyValue("app-region");
  };
  return {
    header: of(".exo-natural-topbar"), brand: of(".exo-natural-brand"), menu: of(".exo-natural-menu"), undo: of(".exo-natural-undo"),
    input: of(".exo-natural-inputbar"), export: of(".exo-natural-export")
  };
});

/** What a person sees of the open work: the place in the header, the document tabs and the manuscript. */
const openState = () => page.evaluate(() => ({
  location: document.querySelector(".exo-natural-location")?.textContent ?? "",
  tabs: [...document.querySelectorAll('.exo-natural-tab[data-tab-panel^="doc:"] .exo-natural-tab-title')].map((node) => node.textContent).join(),
  text: document.querySelector("#editor")?.textContent.includes("本文") === true
}));

/** The real command: the chooser, then the confirmation (accepted by the dialog listener). */
async function switchTo(target, { expectNew }) {
  const before = (await windowInfo()).id;
  const appeared = expectNew ? app.waitForEvent("window", { timeout: 30_000 }) : null;
  await command("exo.switch");
  await page.locator(`.exo-switch-dialog input[value="${target}"]`).check();
  await page.locator(".exo-switch-dialog-ok").click().catch(() => undefined);
  if (appeared !== null) page = await appeared;
  await page.waitForSelector(target === "natural" ? ".exo-natural .dv-dockview" : "#workbench:not([hidden])", { timeout: 30_000 });
  await page.waitForTimeout(3000);
  return (await windowInfo()).id !== before;
}

async function main() {
  await mkdir(path.join(profile, "settings"), { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  await writeFile(path.join(profile, "settings", "user-settings.json"),
    `${JSON.stringify({ version: 1, values: { "maginalia.exo.active": "natural" }, keybindings: { overrides: {} } })}\n`, "utf8");
  await mkdir(project, { recursive: true });
  await writeFile(manuscript, "# 研究\n\n本文。\n", "utf8");

  await launch();
  check("a profile that says natural gets a hidden title bar", await overlayVisible());
  // The screen follows localStorage: classic in a hidden frame has core's strip.
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "classic"));
  await page.reload();
  const strip = page.locator(".core-title-strip");
  await strip.waitFor({ timeout: 15_000 }).catch(() => undefined);
  check("classic in a hidden frame has the strip", await strip.count() === 1, `${await strip.count()}`);
  if (await strip.count() === 1) {
    const box = await strip.boundingBox();
    const bench = await page.locator("#workbench").boundingBox();
    check("classic in a hidden frame has the strip and starts below it", box.y === 0 && bench.y >= box.height - 0.5, `${JSON.stringify(box)} ${bench.y}`);
    await shot("strip-classic");
  }
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await page.waitForTimeout(1500);
  check("natural shows no strip", await page.locator(".core-title-strip").count() === 0);

  await app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] }); }, project);
  await command("maginalia.project.open");
  await page.waitForTimeout(2500);
  // A profile without a Workdesk asks for one at every start: answered with "cancel", so the Project is restored.
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });

  const info = await windowInfo();
  const inner = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  check("the content is as high as the window and there is no menu bar", Math.abs(info.bounds.height - inner.height) <= 1 && info.menu,
    `window ${info.bounds.height}, content ${inner.height}, menu ${info.menu}`);
  const computed = await regions();
  check("only the band drags; its controls do not", computed.header === "drag" && ["brand", "menu", "undo", "input", "export"].every((key) => computed[key] === "no-drag"), JSON.stringify(computed));
  const settingsRegion = await page.evaluate(() => [...document.querySelectorAll(".exo-natural-topbar sp-action-button")].every((node) => getComputedStyle(node).getPropertyValue("-webkit-app-region") === "no-drag"));
  check("every header button is no-drag", settingsRegion);

  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL().includes("/renderer/index.html"));
    globalThis.__overlayCalls = [];
    const original = window.setTitleBarOverlay.bind(window);
    window.setTitleBarOverlay = (options) => { globalThis.__overlayCalls.push(options); original(options); };
  });
  const calls = () => app.evaluate(() => globalThis.__overlayCalls);
  await command("テーマ: 夜");
  await page.waitForTimeout(600);
  const night = (await calls()).at(-1);
  const shown = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".exo-natural-topbar"));
    return { background: style.backgroundColor, color: style.color };
  });
  const asRgb = (hex) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;
  check("a theme change recolours the window buttons with the header's colours",
    night !== undefined && asRgb(night.color) === shown.background && asRgb(night.symbolColor) === shown.color, `${JSON.stringify(night)} ${JSON.stringify(shown)}`);

  await layoutAt(1440, "medium");
  await layoutAt(960, "medium");
  await layoutAt(880, "medium");
  await layoutAt(960, "large");
  check("the overlay grows with 文字とボタンの大きさ", (await calls()).at(-1)?.height === 51, JSON.stringify((await calls()).at(-1)));
  await layoutAt(880, "large");
  await layoutAt(1440, "large");
  await command("テーマ: 紙");
  await layoutAt(960, "medium");
  await layoutAt(1440, "medium");

  // A menu that opens over the band's edge and a dialog stay clickable.
  await page.locator('sp-action-menu[label="表示"]').click();
  await page.waitForTimeout(500);
  const itemRegion = await page.locator('sp-action-menu[label="表示"] > sp-menu-item').first().evaluate((node) => getComputedStyle(node).getPropertyValue("-webkit-app-region"));
  check("menu entries are no-drag", itemRegion === "no-drag", itemRegion);
  await page.keyboard.press("Escape");

  // A panel window: Escape in it leaves the main window's editor-only mode alone (its command is the classic screen's own).
  const editorOnly = () => page.evaluate(() => document.querySelector("#workbench").dataset.editorOnly);
  const wasOnly = await editorOnly();
  const childAppeared = app.waitForEvent("window", { timeout: 15_000 });
  await command("maginalia.settings.open");
  const child = await childAppeared;
  await child.waitForSelector(".settings-panel", { timeout: 15_000 });
  await child.locator(".settings-panel-nav-item").first().click();
  await child.keyboard.press("Escape");
  await page.waitForTimeout(500);
  check("Escape in a child does not toggle editor-only mode", wasOnly !== undefined && await editorOnly() === wasOnly, `${wasOnly} -> ${await editorOnly()}`);

  await onMain("setBounds", { x: 60, y: 50, width: 1100, height: 720 });
  await page.waitForTimeout(500);
  console.log("before a reload", JSON.stringify(await openState()));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const stateBefore = await openState();
  const placed = (await windowInfo()).bounds;
  await page.evaluate(() => document.querySelector("#editor").querySelector(".cm-content, textarea")?.focus());
  await page.locator("#editor .cm-content, #editor .view-lines").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("切替直前の一文。");
  const replaced = await switchTo("classic", { expectNew: true });
  check("natural -> classic replaces the window", replaced && await mains() === 1 && await allWindows() === 1 && isRunning(mainPid), `${await mains()} main, ${await allWindows()} all`);
  check("text typed just before switching is saved", (await readFile(manuscript, "utf8")).includes("切替直前の一文。"));
  const classic = await windowInfo();
  check("classic has an ordinary frame with the menu bar", !await overlayVisible() && classic.menuBar && classic.content.height < classic.bounds.height - 20,
    `${classic.bounds.height} / ${classic.content.height}, menu bar ${classic.menuBar}`);
  check("the new window is where the old one was", ["x", "y", "width", "height"].every((key) => Math.abs(classic.bounds[key] - placed[key]) <= 2), `${JSON.stringify(placed)} ${JSON.stringify(classic.bounds)}`);
  check("classic start shows no strip", await page.locator(".core-title-strip").count() === 0);
  await shot("classic");

  await onMain("maximize");
  await page.waitForTimeout(800);
  console.log("maximized before", (await windowInfo()).maximized, JSON.stringify((await windowInfo()).bounds));
  const back = await switchTo("natural", { expectNew: true });
  check("classic -> natural replaces the window", back && await mains() === 1 && await allWindows() === 1 && await overlayVisible());
  check("the maximized state is kept", (await windowInfo()).maximized, JSON.stringify((await windowInfo()).bounds));
  await onMain("unmaximize");
  await page.waitForTimeout(800);
  const stateAfter = await openState();
  check("after two switches the Project and documents are as after a reload", JSON.stringify(stateAfter) === JSON.stringify(stateBefore), `${JSON.stringify(stateBefore)} ${JSON.stringify(stateAfter)}`);
  // The rescue key in a hidden frame.
  await page.addInitScript(() => {
    const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, shiftKey: true, altKey: true }));
    document.addEventListener("readystatechange", () => queueMicrotask(press));
    window.addEventListener("DOMContentLoaded", press);
  });
  await page.reload();
  const rescued = await page.waitForSelector(".exo-rescue", { timeout: 15_000 }).then(() => true, () => false);
  if (rescued) {
    await page.waitForTimeout(800);
    const bar = await page.locator(".core-title-strip").boundingBox();
    const screen = await page.locator(".exo-rescue").boundingBox();
    check("rescue in a hidden frame sits under the strip", bar !== null && screen.y >= bar.height - 0.5, `${JSON.stringify(bar)} ${screen.y}`);
    await shot("rescue");
  } else {
    check("rescue started", false, "the rescue screen did not appear");
  }
  check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
  await app.close();
}

try {
  await main();
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL smoke stopped — ${error instanceof Error ? error.stack : String(error)}\n`);
} finally {
  if (mainPid !== undefined && isRunning(mainPid)) process.kill(mainPid);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
}
process.stdout.write(failed === 0 ? "exo natural titlebar smoke: PASS\n" : `exo natural titlebar smoke: ${failed} FAIL\n`);
process.exit(failed === 0 ? 0 : 1);
