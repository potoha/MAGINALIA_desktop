// Real Electron smoke for natural's layout persistence (N4 part 1): per-Project layouts, restart, the Workdesk-less
// app layout, the default layout file, a broken file, and what the saved JSON contains.
// Usage: npm run build && node test/exo-natural-layout-smoke.mjs
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-layout-"));
const profile = path.join(root, "profile");
let app;
let page;
const errors = [];

const layoutPath = (project) => path.join(project, ".maginalia", "exo", "natural", "layout.json");
const readText = (file) => readFile(file, "utf8").catch(() => "");

async function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  page = await firstAppWindow(app);
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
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
async function closePanel(id, wait = 1800) {
  await page.locator(`.exo-natural [data-tab-panel="${id}"]`).click();
  await page.waitForTimeout(300);
  const group = page.locator(".exo-natural .dv-groupview", { has: page.locator(`[data-tab-panel="${id}"]`) });
  await group.locator("sp-action-menu.exo-natural-ops").click();
  await page.waitForTimeout(500);
  await page.getByRole("menuitem", { name: "このパネルを閉じる" }).first().click();
  await page.waitForTimeout(wait);
}

try {
  const projects = {};
  for (const name of ["研究A", "研究B", "研究C"]) {
    projects[name] = path.join(root, name);
    await mkdir(projects[name], { recursive: true });
    await writeFile(path.join(projects[name], `${name}の原稿.md`), `# ${name}\n\n本文。\n`, "utf8");
  }
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");

  await launch();
  const initial = await tabs();
  await openProject(projects["研究A"]);
  check("opening a Project without a layout writes nothing", await readText(layoutPath(projects["研究A"])) === "");
  await closePanel("outline");
  const savedA = await readText(layoutPath(projects["研究A"]));
  check("a change is saved into the Project", savedA.includes("maginalia-exo-layout") && !savedA.includes('"id": "outline"'));
  check("the saved file holds no paths, file names or focus", savedA !== "" && !savedA.includes(root.split(path.sep).pop()) && !savedA.includes("研究") && !savedA.includes("activeGroup") && !/doc:(?!none)/.test(savedA));
  const layoutA = await tabs();

  await openProject(projects["研究B"]);
  const openedB = await tabs();
  check("another Project opens with the default, not A's", openedB === initial, openedB);
  await closePanel("record");
  const savedB = await readText(layoutPath(projects["研究B"]));
  check("B's change goes to B only", savedB !== "" && await readText(layoutPath(projects["研究A"])) === savedA);
  const layoutB = await tabs();

  await openProject(projects["研究A"]);
  check("A comes back with A's layout", await tabs() === layoutA, await tabs());
  await openProject(projects["研究B"]);
  check("B comes back with B's layout", await tabs() === layoutB, await tabs());

  // Change and switch at once: the waiting save must reach B, not A.
  await closePanel("preflight", 0);
  await openProject(projects["研究A"]);
  check("a change made just before switching is saved to its own Project",
    !(await readText(layoutPath(projects["研究B"]))).includes('"id": "preflight"') && await readText(layoutPath(projects["研究A"])) === savedA);

  // Quit right after a change, then start again.
  await openProject(projects["研究A"]);
  await closePanel("preflight", 100);
  const beforeQuit = await tabs();
  await quit();
  check("a change made just before quitting is saved", !(await readText(layoutPath(projects["研究A"]))).includes('"id": "preflight"'));
  await launch();
  await openProject(projects["研究A"]);
  check("after a restart A has the same layout", await tabs() === beforeQuit, await tabs());

  // The default layout file is what a Project without one opens with.
  const appFolder = path.join(profile, "exo", "natural");
  await mkdir(appFolder, { recursive: true });
  await writeFile(path.join(appFolder, "default-layout.json"), await readText(layoutPath(projects["研究A"])), "utf8");
  await openProject(projects["研究C"]);
  check("a Project without a layout opens with the default file", await tabs() === beforeQuit && await readText(layoutPath(projects["研究C"])) === "", await tabs());

  // A broken file: the app starts, the default is used, the file is kept, one notice.
  await quit();
  await writeFile(layoutPath(projects["研究B"]), "{ こわれた", "utf8");
  await rm(path.join(appFolder, "default-layout.json"));
  await launch();
  await openProject(projects["研究B"]);
  const kept = (await readdir(path.dirname(layoutPath(projects["研究B"])))).filter((name) => name.startsWith("layout.broken-"));
  check("a broken file is kept under a new name", kept.length === 1 && await readText(path.join(path.dirname(layoutPath(projects["研究B"])), kept[0])) === "{ こわれた", kept.join(","));
  check("… the default layout is used and one notice says so", await tabs() === initial && (await notice()).includes("読めなかった"), await notice());

  // Floating panel, split documents and a hidden pane come back too.
  await openProject(projects["研究C"]);
  await page.locator('.exo-natural [data-panel="workspace"]').getByText("研究Cの原稿.md").click();
  await page.waitForTimeout(1500);
  await page.locator('.exo-natural [data-tab-panel="record"]').click();
  await page.locator(".exo-natural .dv-groupview", { has: page.locator('[data-tab-panel="record"]') }).locator("sp-action-menu.exo-natural-ops").click();
  await page.waitForTimeout(500);
  await page.getByRole("menuitem", { name: "浮かせる" }).first().click();
  await page.waitForTimeout(800);
  await command("natural.editor.splitRight");
  await command("natural.pane.toggleLeft");
  await page.waitForTimeout(1800);
  // Proportions of the dock, not pixels: the window may not be the same size after a restart.
  const arrangement = () => page.evaluate(() => [...document.querySelectorAll(".exo-natural .dv-groupview")].map((group) => {
    const whole = document.querySelector(".exo-natural-dock").getBoundingClientRect();
    const box = group.getBoundingClientRect();
    const ids = [...group.querySelectorAll("[data-tab-panel]")].map((tab) => tab.getAttribute("data-tab-panel").replace(/^doc:[^~]+/, "doc")).join("+");
    // A floating window comes back with dockview's 2px border added, so only its presence is compared.
    return group.closest(".dv-resize-container") ? `${ids}:floating` : `${ids}:${Math.round(box.width / whole.width * 25)}x${Math.round(box.height / whole.height * 25)}`;
  }).sort().join(" "));
  const arranged = await arrangement();
  await quit();
  const savedC = await readText(layoutPath(projects["研究C"]));
  await launch();
  await openProject(projects["研究C"]);
  await page.waitForTimeout(1000);
  const restored = await arrangement();
  check("floating panel, split documents and the hidden pane are restored", restored === arranged, `${arranged} | ${restored}`);
  check("restoring alone rewrites nothing", await readText(layoutPath(projects["研究C"])) === savedC);
  await command("natural.pane.toggleLeft");
  const width = await page.locator('.exo-natural [data-panel="workspace"]').evaluate((node) => node.getBoundingClientRect().width);
  check("the hidden left pane is still known after a restart and can be shown again", width > 100, String(width));
  check("no notice for a good file", await notice() === "", await notice());

  if (errors.length > 0) process.stdout.write(`CONSOLE ${errors.slice(0, 8).join("\nCONSOLE ")}\n`);
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL smoke stopped: ${error.stack}\n`);
  process.stdout.write(`CONSOLE ${errors.slice(0, 8).join("\nCONSOLE ")}\n`);
} finally {
  await quit();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
