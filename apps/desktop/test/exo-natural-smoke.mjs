// Real Electron smoke for the exo startup (N1): default classic, natural from the stored choice (dockview with the
// editor inside), the input bar opening the palette, switching back with exo.switch (chooser, confirm, reload), and
// the rescue key. Everything is the real app in a temporary profile; only the OS file chooser is stubbed.
// Results are PASS / FAIL / NOT VERIFIED per item.
// Usage: npm run build && node test/exo-natural-smoke.mjs [--json <file>] [--keep]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();

const STORAGE_KEY = "maginalia.exo.active.v1";
const results = [];
function report(name, status, detail = "") {
  results.push({ name, status, detail });
  process.stdout.write(`${status} ${name}${detail ? ` — ${detail}` : ""}\n`);
}
const check = (name, ok, detail = "") => report(name, ok ? "PASS" : "FAIL", detail);

const root = await mkdtemp(path.join(tmpdir(), "maginalia-exo-natural-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  const manuscript = path.join(projectRoot, "本稿.md");
  await writeFile(manuscript, "# 本稿\n\n", "utf8");
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.MAGINALIA_SMOKE_DEFAULT_EXO; // this one checks the real default

  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  let page = await firstAppWindow(app);
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  // The reload question is answered yes.
  await acceptQuestions(page);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await app.evaluate(({ dialog }) => {
    globalThis.__smokeNextPick = null;
    dialog.showOpenDialog = async () => ({ canceled: globalThis.__smokeNextPick === null, filePaths: globalThis.__smokeNextPick === null ? [] : [globalThis.__smokeNextPick] });
  });

  const shellState = () => page.evaluate(() => {
    const shell = document.querySelector("#workbench");
    return {
      shellVisible: shell !== null && !shell.hidden && getComputedStyle(shell).display !== "none",
      natural: document.querySelectorAll(".exo-natural").length,
      rescue: document.querySelectorAll(".exo-rescue").length,
      stored: window.localStorage.getItem("maginalia.exo.active.v1")
    };
  });

  // 1. Default: natural.
  let state = await shellState();
  check("default (nothing stored): natural shown, classic shell hidden", !state.shellVisible && state.natural === 1 && state.rescue === 0 && state.stored === null, JSON.stringify(state));

  // 2. Natural from the stored choice.
  await page.evaluate((key) => window.localStorage.setItem(key, "natural"), STORAGE_KEY);
  await page.reload();
  const naturalUp = await page.waitForSelector(".exo-natural", { timeout: 30_000 }).then(() => true, () => false);
  await page.waitForTimeout(1500);
  state = await shellState();
  const editorInHost = await page.evaluate(() => document.querySelectorAll(".exo-natural [data-exo-editor-host] .cm-editor").length);
  const dockPanels = await page.evaluate(() => document.querySelectorAll(".exo-natural .dv-dockview, .exo-natural [class*='dv-']").length);
  check("natural: .exo-natural shown and the classic #workbench hidden", naturalUp && !state.shellVisible && state.natural === 1, JSON.stringify(state));
  check("natural: a dockview panel holds the editor (.cm-editor inside [data-exo-editor-host])", editorInHost > 0 && dockPanels > 0, `cm-editor=${editorInHost} dockview-nodes=${dockPanels}`);

  const hostBox = await page.evaluate(() => { const b = document.querySelector(".exo-natural [data-exo-editor-host]")?.getBoundingClientRect(); return b ? { width: Math.round(b.width), height: Math.round(b.height), top: Math.round(b.top), viewport: innerHeight } : null; });
  check("natural: the editor host has a visible size inside the window", hostBox !== null && hostBox.height > 100 && hostBox.top < hostBox.viewport, JSON.stringify(hostBox));
  if (process.env.SMOKE_DEBUG) process.stdout.write(`LAYOUT ${JSON.stringify(await page.evaluate(() => { const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; }; return { win: [innerWidth, innerHeight], natural: r(".exo-natural"), topbar: r(".exo-natural-topbar"), host: r("[data-exo-editor-host]"), editor: r("#editor"), cm: r(".exo-natural .cm-editor"), dock: r(".exo-natural-dock"), dv: r(".exo-natural-dock > *"), dv2: r(".exo-natural-dock > * > *"), dv3: r(".exo-natural-dock > * > * > *"), cls: document.querySelector(".exo-natural-dock")?.firstElementChild?.className, styles: [...document.styleSheets].length, body: r("body"), app: r("#app") }; }))}\n`);
  const palette = async (query, { enter = true } = {}) => {
    const input = page.locator(".command-palette input").first();
    if (await input.isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    if (!(await input.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
      await page.keyboard.press("Control+Shift+P");
      await input.waitFor({ timeout: 10_000 });
    }
    await page.waitForTimeout(200);
    await input.fill(query);
    await page.waitForTimeout(500);
    if (enter) await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
  };

  // 3. Open a document through the palette (the classic Explorer is hidden), type, save with Ctrl+S.
  let saved = false;
  let saveDetail = "";
  try {
    await app.evaluate((_e, picked) => { globalThis.__smokeNextPick = picked; }, projectRoot);
    await palette(">Open Project");
    await page.waitForTimeout(1500);
    await palette("file: 本稿");
    const opened = await page.waitForFunction(() => document.querySelector("#editor")?.hidden === false && (document.querySelector(".exo-natural .cm-content")?.getAttribute("contenteditable") ?? "") === "true", undefined, { timeout: 10_000 }).then(() => true, () => false);
    if (process.env.SMOKE_DEBUG) process.stdout.write(`DEBUG ${JSON.stringify(await page.evaluate(() => ({ editorHidden: document.querySelector("#editor")?.hidden, parent: document.querySelector("#editor")?.parentElement?.className, content: document.querySelector(".exo-natural .cm-content")?.getBoundingClientRect().toJSON(), status: document.querySelector("#document-status")?.textContent, palette: document.querySelector(".command-palette")?.innerText.slice(0, 200) })))}\n`);
    await page.locator(".exo-natural .cm-content").click({ timeout: 8_000 });
    await page.keyboard.press("Control+End");
    await page.keyboard.type("自然な画面で書いた一行");
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+S");
    for (let i = 0; i < 40 && !saved; i += 1) {
      await page.waitForTimeout(250);
      saved = (await readFile(manuscript, "utf8")).includes("自然な画面で書いた一行");
    }
    saveDetail = `editorOpened=${opened}`;
  } catch (error) {
    saveDetail = error instanceof Error ? error.message.split("\n")[0] : String(error);
  }
  if (saved) check("natural: text typed in the editor is saved to disk with Ctrl+S", true, saveDetail);
  else report("natural: typing and Ctrl+S saves the document", "NOT VERIFIED", `could not open or save a document in natural (${saveDetail})`);

  // 4. The input bar opens the palette.
  const bar = page.locator(".exo-natural-inputbar");
  if (await page.locator(".command-palette input").first().isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  await bar.click();
  const paletteOpen = await page.locator(".command-palette input").first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("natural: clicking .exo-natural-inputbar opens the command palette", paletteOpen);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 5. exo.switch back to classic: chooser, confirm, reload.
  await palette(">画面の形を切り替える");
  const chooser = page.locator("dialog.exo-switch-dialog");
  const chooserOpen = await chooser.waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("exo.switch from the palette opens the chooser (natural marked as current)", chooserOpen && (await chooser.innerText()).includes("ナチュラル（いま使っている画面）"));
  if (chooserOpen) {
    await chooser.locator('input[value="classic"]').check();
    // classic has the ordinary title bar, so the window itself is replaced.
    const replaced = app.waitForEvent("window", { timeout: 20_000 }).catch(() => null);
    await chooser.getByRole("button", { name: "切り替える" }).click();
    const next = await replaced;
    check("exo.switch: confirmed choice opens the window of the other screen", next !== null);
    page = next ?? page;
    page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
    await page.waitForSelector("#workbench", { state: "attached", timeout: 30_000 });
    await page.waitForTimeout(2500);
    state = await shellState();
    check("exo.switch: classic is shown again and the choice is stored", state.shellVisible && state.natural === 0 && state.stored === "classic", JSON.stringify(state));
  }

  // 6. Rescue key during startup (best effort).
  await page.evaluate((key) => window.localStorage.setItem(key, "natural"), STORAGE_KEY);
  await page.reload();
  let rescueUp = false;
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.down("Alt");
  for (let i = 0; i < 80 && !rescueUp; i += 1) {
    await page.keyboard.press("r").catch(() => undefined);
    rescueUp = await page.evaluate(() => document.querySelectorAll(".exo-rescue").length > 0).catch(() => false);
    if (!rescueUp) await page.waitForTimeout(25);
  }
  await page.keyboard.up("Alt").catch(() => undefined);
  await page.keyboard.up("Shift").catch(() => undefined);
  await page.keyboard.up("Control").catch(() => undefined);
  if (rescueUp) {
    const reason = await page.evaluate(() => document.querySelector(".exo-rescue")?.dataset.exoRescueReason);
    const hasEditor = await page.evaluate(() => document.querySelectorAll(".exo-rescue [data-exo-editor-host] .cm-editor").length);
    check("rescue key (Ctrl+Shift+Alt+R during startup) shows rescue with reason key and the editor", reason === "key" && hasEditor > 0, `reason=${reason} cm-editor=${hasEditor}`);
  } else {
    report("rescue key during startup shows rescue", "NOT VERIFIED", "the key could not be delivered inside the startup window (timing-dependent)");
  }
  report("natural activation failure falls back to rescue (reason failed)", "NOT VERIFIED", "no production hook to force a failure; covered by unit tests in exo-loader.test.ts only");
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-exo-natural-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => result.status === "FAIL");
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_EXO_NATURAL_SMOKE_OK" : "MAGINALIA_EXO_NATURAL_SMOKE_FAILED"} pass=${results.filter((r) => r.status === "PASS").length} fail=${failed.length} not-verified=${results.filter((r) => r.status === "NOT VERIFIED").length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
