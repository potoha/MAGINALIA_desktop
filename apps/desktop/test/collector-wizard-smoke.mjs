// WIZ-01, WIZ-03, WIZ-04, WIZ-11, WIZ-13
// COL-13
// Real Electron check of the 3-step Collector wizard (Collector shrink K2 / C5).
// The main-process Collector handler is replaced by a fake that answers like an installed Windows
// build, so the steps render on any OS. Registry, browsers and Windows paths are NOT exercised here
// (Windows notebook). Usage: npm run build && node test/collector-wizard-smoke.mjs [--shots <dir>]
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required");
}
const { _electron } = loadPlaywright();
const shotsIndex = process.argv.indexOf("--shots");
const shots = shotsIndex > 0 ? process.argv[shotsIndex + 1] : await mkdtemp(path.join(tmpdir(), "maginalia-collector-shots-"));
await mkdir(shots, { recursive: true });
const root = await mkdtemp(path.join(tmpdir(), "maginalia-collector-probe-"));
await mkdir(path.join(root, "Workdesk"));
await mkdir(path.join(root, "Shelf"));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: ["--no-sandbox", `--user-data-dir=${path.join(root, "profile")}`, mainPath] });
try {
  await app.evaluate(({ dialog }, folders) => {
    const queue = [...folders];
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [queue.length > 1 ? queue.shift() : queue[0]] });
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  }, [path.join(root, "Workdesk"), path.join(root, "Shelf")]);
  let page = await app.firstWindow();
  await page.waitForTimeout(2500);
  if (await page.isVisible("text=保存場所を選んで設定する").catch(() => false)) {
    await page.click("text=保存場所を選んで設定する");
    await page.waitForSelector("text=MAGINALIAを開く", { timeout: 30000 });
    await page.click("text=MAGINALIAを開く");
    await page.waitForTimeout(2500);
    page = (await app.windows()).at(-1);
  }
  // Fake main-process answers: installed, registered for Chrome only, old folder present, contact after the first check.
  await app.evaluate(({ ipcMain }) => {
    let checks = 0;
    globalThis.__collectorRequests = [];
    ipcMain.removeHandler("maginalia:collector-link");
    ipcMain.handle("maginalia:collector-link", async (_event, request) => {
      globalThis.__collectorRequests.push(request);
      if (request.intent === "status") {
        checks += 1;
        return { kind: "status", status: { available: true, registration: { chrome: "ours", edge: "absent" }, extensionVersion: "0.3.0", legacyFolderPresent: true, lastContact: checks >= 3 ? { contactedAt: new Date().toISOString(), extensionVersion: "0.3.0", hostVersion: "0.2.1" } : null } };
      }
      if (request.intent === "openBrowserExtensions") return { kind: "browser-extensions", browser: request.browser ?? "chrome", result: "opened" };
      return { kind: "folder", intent: request.intent, result: "done" };
    });
    ipcMain.removeHandler("maginalia:collector-configure-save-destination");
    ipcMain.handle("maginalia:collector-configure-save-destination", async () => ({ kind: "configured", writesEnabled: true }));
  });
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send("maginalia:application-menu-command", "maginalia.collector.setup");
  });
  await page.waitForSelector("#collector-wizard[open]", { timeout: 10000 });
  await page.waitForSelector("text=手順 1 / 3");
  check("wizard opens from the File menu command at step 1", true);
  check("heading has focus", await page.evaluate(() => document.activeElement?.id === "collector-wizard-title"));
  await page.screenshot({ path: path.join(shots, "collector-step1.png") });
  await page.click('#collector-wizard button:text-is("保存先を確認する")');
  await page.waitForSelector("text=保存先を確認しました");
  check("save destination result is announced", await page.isVisible("#collector-wizard [role=status] >> text=保存先を確認しました"));
  await page.click('#collector-wizard button:text-is("次へ")');
  await page.waitForSelector("text=手順 2 / 3");
  check("step 2 shows Chrome's words", await page.isVisible("text=chrome://extensions"));
  check("step 2 offers the old folder", await page.isVisible("text=以前のフォルダーを開く"));
  await page.click('#collector-wizard button:text-is("Microsoft Edge")');
  check("choosing Edge switches the words", await page.isVisible("text=「展開して読み込み」"));
  await page.click('#collector-wizard button:text-is("Microsoft Edge で拡張機能の画面を開く")');
  await page.waitForSelector("text=ブラウザーで拡張機能の画面を開きました");
  await page.click('#collector-wizard button:text-is("フォルダーの場所をコピー")');
  await page.waitForSelector("text=フォルダーの場所をコピーしました");
  await page.screenshot({ path: path.join(shots, "collector-step2.png") });
  await page.click('#collector-wizard button:text-is("次へ")');
  await page.waitForSelector("text=手順 3 / 3");
  await page.click('#collector-wizard button:text-is("つながったか確かめる")');
  await page.waitForSelector("text=まだ拡張機能からの連絡がありません");
  check("first check: not yet connected", true);
  await page.click('#collector-wizard button:text-is("つながったか確かめる")');
  await page.waitForSelector("text=つながりました");
  check("second check: connected", true);
  await page.screenshot({ path: path.join(shots, "collector-step3.png") });
  const requests = await app.evaluate(() => globalThis.__collectorRequests);
  check("requests carry intents only", requests.every((request) => Object.keys(request).every((key) => key === "intent" || key === "browser")), JSON.stringify(requests));
  check("edge launcher was asked for", requests.some((request) => request.intent === "openBrowserExtensions" && request.browser === "edge"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape closes the wizard", !(await page.isVisible("#collector-wizard").catch(() => false)));
  // Opening it again (after the run through step 3) starts at step 1, not where the last run ended.
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send("maginalia:application-menu-command", "maginalia.collector.setup");
  });
  await page.waitForSelector("#collector-wizard[open]", { timeout: 10000 });
  await page.waitForSelector("text=手順 1 / 3", { timeout: 10000 });
  check("opening it again starts at step 1", !(await page.isVisible("text=手順 3 / 3").catch(() => false)));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
} finally {
  await app.close().catch(() => {});
}
console.log(`screenshots: ${shots}`);
const failed = results.filter((result) => !result.ok);
console.log(failed.length === 0 ? `MAGINALIA_COLLECTOR_WIZARD_SMOKE_OK ${results.length}` : `MAGINALIA_COLLECTOR_WIZARD_SMOKE_FAIL ${failed.length}/${results.length}`);
process.exitCode = failed.length === 0 ? 0 : 1;
