// Real Electron smoke for natural's named layouts (N4): the 配置 menu, saving, the default, the settings section,
// exporting and importing with undo, and the dialogs. Persistence itself is in exo-natural-layout-smoke.mjs.
// Usage: npm run build && node test/exo-natural-workspaces-smoke.mjs
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-workspaces-"));
const profile = path.join(root, "profile");
let app;
let page;
const errors = [];

const readText = (file) => readFile(file, "utf8").catch(() => "");

async function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  page = await firstAppWindow(app);
  page.setDefaultTimeout(10_000);
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  // The settings are a window of their own in natural: watch it like the main one.
  app.on("window", (child) => {
    child.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    child.on("pageerror", (error) => errors.push(error.message));
    child.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  });
  let stderr = "";
  const child = app.process();
  child.stderr?.on("data", (data) => { stderr = `${stderr}${data}`.slice(-2000); });
  try {
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  } catch (error) {
    process.stdout.write(`STARTUP exit=${child.exitCode} signal=${child.signalCode} stderr=${stderr}\n`);
    throw error;
  }
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setBounds({ x: 0, y: 0, width: 1440, height: 940 }); });
  if (await page.evaluate(() => window.localStorage.getItem("maginalia.exo.active.v1")) !== "natural") {
    await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
    await page.reload();
  }
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await page.waitForTimeout(2000);
}
async function quit() {
  const stuck = setTimeout(() => { app?.process().kill(); }, 30_000);
  await app?.close().catch(() => undefined);
  clearTimeout(stuck);
  app = undefined;
}
const pick = (folder) => app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] }); }, folder);
async function command(id) {
  // The palette is the one way every command is reached.
  await page.keyboard.press("Control+Shift+P");
  await page.waitForTimeout(300);
  await page.keyboard.type(id);
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
}
async function openProject(folder) {
  await pick(folder);
  // Through the palette, so it works whatever the panes look like.
  await command("maginalia.project.open");
  await page.waitForTimeout(2500);
}
const tabs = () => page.evaluate(() => [...document.querySelectorAll(".exo-natural [data-tab-panel]")]
  .map((tab) => tab.getAttribute("data-tab-panel")).filter((id) => !id.startsWith("doc:")).sort().join(","));
const notice = () => page.locator(".exo-natural-status-notice").evaluate((node) => (node.hidden ? "" : node.textContent));
/** 表示 > 配置 > (item), with the mouse only. */
async function layoutMenu(item) {
  await page.locator('sp-action-menu[label="表示"]').click();
  await page.waitForTimeout(400);
  const parent = page.locator('sp-action-menu[label="表示"] > sp-menu-item', { hasText: /配置/ }).filter({ has: page.locator('sp-menu[slot="submenu"]') });
  await parent.scrollIntoViewIfNeeded();
  await parent.hover();
  await page.waitForTimeout(700);
  const target = parent.locator('sp-menu[slot="submenu"] > sp-menu-item').filter({ hasText: item }).first();
  const text = (await target.textContent()).trim();
  await target.click();
  await page.waitForTimeout(1000);
  return text;
}
const marked = async () => {
  await page.locator('sp-action-menu[label="表示"]').click();
  await page.waitForTimeout(400);
  const text = await page.evaluate(() => [...document.querySelectorAll('sp-action-menu[label="表示"] sp-menu[slot="submenu"] sp-menu-item')].map((node) => node.textContent.trim()).filter((value) => value.startsWith("✓")).join(","));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  return text;
};
const saveTo = (file) => app.evaluate(({ dialog }, picked) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: picked }); }, file);

try {
  const projects = {};
  for (const name of ["研究A", "研究B"]) {
    projects[name] = path.join(root, name);
    await mkdir(projects[name], { recursive: true });
    await writeFile(path.join(projects[name], `${name}の原稿.md`), `# ${name}\n\n本文。\n`, "utf8");
  }
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");

  await launch();
  await openProject(projects["研究A"]);
  const writing = await tabs();
  check("執筆 is marked at first", (await marked()) === "✓ 執筆", await marked());

  await layoutMenu("原稿だけ");
  check("表示 > 配置 > 原稿だけ leaves only the documents", (await tabs()) === "", await tabs());
  check("… and is marked", (await marked()) === "✓ 原稿だけ", await marked());
  check("… header and footer stay", await page.locator(".exo-natural-topbar").isVisible() && await page.locator(".exo-natural-statusbar").isVisible());
  await layoutMenu("執筆");
  check("one menu choice goes back to 執筆", (await tabs()) === writing, await tabs());

  // Rebuilding the dock moves the editor; what is typed next must still go into the manuscript.
  await page.locator(".exo-natural .cm-content").click();
  await page.keyboard.press("Control+End");
  await command("natural.layout.reset");
  await page.keyboard.type("続きを書く");
  await page.waitForTimeout(500);
  check("typing goes on in the manuscript after the layout changed", (await page.locator(".exo-natural .cm-content").innerText()).includes("続きを書く"));

  await layoutMenu("引用集め");
  await layoutMenu("今の配置を保存");
  const input = page.locator("dialog.exo-natural-dialog input");
  check("saving asks for a name", await input.isVisible());
  await input.fill("夜の配置");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  check("the saved layout is current", (await marked()) === "✓ 夜の配置", `${await marked()} ${await notice()}`);
  const listFile = path.join(profile, "exo", "natural", "workspaces.json");
  check("… and is in workspaces.json without paths", (await readText(listFile)).includes("夜の配置") && !(await readText(listFile)).includes("研究"));
  const night = await tabs();

  await layoutMenu("今の配置を既定にする");
  await openProject(projects["研究B"]);
  check("after 今の配置を既定にする a new Project opens with it", (await tabs()) === night, await tabs());
  await layoutMenu("原稿だけ");
  await layoutMenu("配置を初期に戻す");
  check("配置を初期に戻す goes to the default", (await tabs()) === night, await tabs());
  await page.locator(".exo-natural-status-notice-action").click();
  await page.waitForTimeout(1000);
  check("元に戻す in the footer brings the arrangement back", (await tabs()) === "", await tabs());

  await layoutMenu("校正");
  const proof = await tabs();
  const exported = path.join(root, "書き出し.maginalia-layout.json");
  await saveTo(exported);
  await layoutMenu("JSON で書き出す");
  const json = await readText(exported);
  check("export writes the file without paths or names of documents", json.includes('"name": "校正"') && !json.includes("研究") && !json.includes(path.basename(root)), await notice());
  await quit();

  // As on another computer: a new userData.
  await launch();
  await openProject(projects["研究A"]);
  await page.locator('sp-action-menu[label="表示"]').hover();
  check("the own layout is still listed after a restart", await page.evaluate(() => document.querySelector('sp-action-menu[label="表示"]').textContent.includes("夜の配置")));
  await layoutMenu("執筆");

  // The settings section.
  await command("maginalia.settings.open");
  const settings = app.windows().find((target) => target.url().endsWith("window.html?w=work-settings"));
  await settings.locator('.settings-panel-nav-item', { hasText: "配置" }).click();
  await page.waitForTimeout(400);
  const section = settings.locator(".settings-panel .exo-natural-layouts");
  check("the settings have 配置", await section.isVisible() && (await section.innerText()).includes("今の配置: 執筆"), (await section.innerText()).slice(0, 120));
  if (process.env.SHOTS) await settings.screenshot({ path: path.join(process.env.SHOTS, "settings.png") });
  await pick(exported);
  await section.getByRole("button", { name: "JSON から読み込む…" }).click();
  await page.waitForTimeout(1500);
  check("import puts the file on screen", (await tabs()) === proof && (await notice()).includes("読み込みました"), `${await tabs()} ${await notice()}`);
  // The panel, not the section: in a narrow split frame the settings' right column has no width.
  check("… the settings stay open and follow", await settings.locator(".settings-panel").isVisible() && (await section.innerText()).includes("今の配置: 校正"));
  await page.locator(".exo-natural-status-notice-action").click();
  await page.waitForTimeout(1200);
  check("… and can be undone", (await tabs()) === writing, await tabs());
  const bad = path.join(root, "ちがう.json");
  await writeFile(bad, "{}", "utf8");
  await pick(bad);
  await section.getByRole("button", { name: "JSON から読み込む…" }).click();
  await page.waitForTimeout(800);
  check("a file that is not a layout changes nothing and says so", (await tabs()) === writing && (await notice()).includes("読み込めませんでした"), await notice());
  await command("maginalia.settings.close");

  // The manager dialog, by its reading.
  await page.keyboard.press("Control+Shift+P");
  await page.waitForTimeout(300);
  await page.keyboard.type("haichiwokanri");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  const manager = page.locator("dialog.exo-natural-layout-dialog");
  check("配置を管理 opens by its reading", await manager.isVisible());
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "manager.png") });
  const row = manager.locator('li[data-layout="夜の配置"]');
  await row.getByRole("button", { name: "「夜の配置」の名前を変える" }).click();
  await page.locator("dialog.exo-natural-dialog:not(.exo-natural-layout-dialog) input").fill("朝の配置");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  check("rename", await manager.locator('li[data-layout="朝の配置"]').count() === 1 && await row.count() === 0);
  await manager.getByRole("button", { name: "「朝の配置」を削除する" }).click();
  await page.waitForTimeout(800);
  check("delete", await manager.locator('li[data-layout="朝の配置"]').count() === 0 && !(await readText(listFile)).includes("朝の配置"));
  check("bundled layouts have no rename or delete", await manager.getByRole("button", { name: "「執筆」を削除する" }).count() === 0);
  await manager.getByRole("button", { name: "閉じる" }).click();
  // The dialog removes itself on its "close" event, which comes a task later.
  await manager.waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined);
  check("the dialog closes", await manager.count() === 0);

  check("no console errors", errors.length === 0, errors.slice(0, 4).join(" | "));
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL smoke stopped: ${error.stack}\nCONSOLE ${errors.slice(0, 8).join("\nCONSOLE ")}\n`);
  if (process.env.SHOTS) await page?.screenshot({ path: path.join(process.env.SHOTS, "fail.png") }).catch(() => undefined);
} finally {
  await quit();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
