// Real Electron check for the code-review "high" fixes (review #1 and #11).
// #11: the main window refuses to navigate away from MAGINALIA's own page.
// #1: closing the window right after typing (inside the autosave delay) still saves.
// Usage: npm run build && node test/review-high-probe.mjs [--json <file>] [--keep]
import { mkdtemp, mkdir, writeFile, readdir, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();
const shotsIndex = process.argv.indexOf("--shots");
const shots = shotsIndex > 0 ? process.argv[shotsIndex + 1] : await mkdtemp(path.join(tmpdir(), "maginalia-review-shots-"));
await mkdir(shots, { recursive: true });
const root = await mkdtemp(path.join(tmpdir(), "maginalia-review-probe-"));
const project = path.join(root, "卒論プロジェクト");
await mkdir(path.join(project, "資料", "図版"), { recursive: true });
await mkdir(path.join(project, ".git"), { recursive: true });
await writeFile(path.join(project, "第1章.md"), "---\ntype: body\ntitle: 第1章\n---\n# 第1章\n\n[[資料/メモ.md]]\n");
await writeFile(path.join(project, "第2章.md"), "# 第2章\n");
await writeFile(path.join(project, "第10章.md"), "# 第10章\n");
await writeFile(path.join(project, "資料", "メモ.md"), "# メモ\n");
await writeFile(path.join(project, "資料", "図版", "図1.png"), "png");
await writeFile(path.join(project, "資料", "論文.pdf"), "pdf");
await writeFile(path.join(project, "Thumbs.db"), "x");
await writeFile(path.join(project, ".DS_Store"), "x");
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail: String(detail) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: ["--no-sandbox", `--user-data-dir=${path.join(root, "profile")}`, mainPath] });
try {
  await app.evaluate(({ dialog }, folders) => {
    const queue = [...folders];
    dialog.showOpenDialog = async (...args) => { const next = queue.length > 1 ? queue.shift() : queue[0]; console.log("PICK", next); return { canceled: false, filePaths: [next] }; };
    dialog.showMessageBox = async (...args) => ({ response: 0, checkboxChecked: false });
  }, [path.join(root, "Workdesk"), path.join(root, "Shelf"), project]);
  await mkdir(path.join(root, "Workdesk")); await mkdir(path.join(root, "Shelf"));
  let page = await app.firstWindow();
  await page.waitForTimeout(2500);
  if (await page.isVisible("text=保存場所を選んで設定する").catch(() => false)) {
    await page.click("text=保存場所を選んで設定する");
    await page.waitForSelector("text=MAGINALIAを開く", { timeout: 30000 });
    await page.click("text=MAGINALIAを開く");
    await page.waitForTimeout(3000);
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const found = [];
      for (const w of app.windows()) { if (!w.isClosed() && !(w.url().includes("setup=first-run")) && await w.$("#explorer-tree").catch(() => null)) found.push(w); }
      if (found.length) { page = found[0]; break; }
    }
  }
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  page.on("dialog", (d) => { console.log("DIALOG", d.type(), JSON.stringify(d.message())); void d.accept().catch(() => {}); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(shots, "00-start.png") });
  // Register the Project in the Workdesk, then enter it from PROJECTS.
  await page.waitForSelector("#workdesk-register-project", { state: "attached", timeout: 30000 });
  await page.screenshot({ path: path.join(shots, "00a-tutorial-project.png") });
  if (await page.isVisible("#workdesk-home")) {
    await page.click("#workdesk-home");
    await page.waitForFunction(() => document.querySelector("#workspace-label")?.textContent === "Research Table", null, { timeout: 30000 });
    check("breadcrumb in the tutorial Project returns to the Research Table", true);
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(shots, "00b-workdesk.png") });
  const { readFile: rf } = await import("node:fs/promises");
  const deskMarkers = (await readdir(path.join(root, "Workdesk"))).filter((n) => n.endsWith(".magi"));
  const deskMarker = await rf(path.join(root, "Workdesk", deskMarkers[0]), "utf8");
  const deskId = /id = (\S+)/u.exec(deskMarker)[1];
  console.log("DESK", deskMarkers, deskId);
  await writeFile(path.join(project, "project.magi"), `version = 1\ntype = project\nid = 3f2a1c4e-1111-4111-8111-111111111111\nparent = ${deskId}\n`);
  await page.evaluate(() => { document.querySelector("#project-overflow").click(); document.querySelector("#workdesk-register-project").click(); });
  await page.waitForTimeout(3000);
  console.log("AFTER-REGISTER", await page.textContent("#workspace-error"), await page.textContent("#document-status").catch(() => ""), await page.textContent("#workspace-label"));
  await page.screenshot({ path: path.join(shots, "00c-after-register.png") });
  if (await page.textContent("#workspace-label") !== "Project") {
    await page.click('[data-workdesk-project-shortcut]:has-text("卒論プロジェクト")');
  }
  await page.waitForFunction(() => document.querySelector("#workspace-label")?.textContent === "Project", null, { timeout: 30000 });
  const crumb = await page.evaluate(() => { const b = document.querySelector("#workdesk-home"); return { hidden: b.hidden, disabled: b.disabled, text: b.textContent }; });
  check("inside the Project, the breadcrumb back button is shown", !crumb.hidden && !crumb.disabled, JSON.stringify(crumb));
  await page.waitForSelector('#explorer-tree [role="treeitem"]', { timeout: 20000, state: "attached" }); await page.screenshot({ path: path.join(shots, "00b-opened.png") });
  await page.waitForTimeout(800);
  // #1: type into a manuscript and close the window at once (before the autosave delay ends).
  await page.click('#explorer-tree [role="treeitem"]:has-text("第2章.md")');
  await page.waitForTimeout(1500);
  await page.click("#editor");
  await page.keyboard.press("Control+End");
  const marker = `閉じる直前の追記-${Date.now()}`;
  await page.keyboard.type(marker);
  // #11: navigation away from the app page is refused; IPC keeps working afterwards.
  const appUrl = page.url();
  await page.evaluate(() => { location.href = "file:///etc/hosts"; }).catch(() => {});
  await page.waitForTimeout(1500);
  check("#11 the main window stays on MAGINALIA's page after a navigation attempt", page.url() === appUrl, page.url());
  const popup = await page.evaluate(() => window.open("https://example.com") === null);
  check("#11 window.open is refused", popup);
  const exited = new Promise((resolve) => app.process().once("exit", () => resolve(true)));
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) if (window.webContents.getURL().includes("renderer/index.html")) window.close();
  });
  const closed = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(false), 30000))]);
  check("#1 the app exits after the close button", closed === true);
  const saved = await rf(path.join(project, "第2章.md"), "utf8");
  check("#1 text typed just before closing was saved", saved.includes(marker), JSON.stringify(saved.slice(-80)));
} finally {
  await app.close().catch(() => {});
  const jsonIndex = process.argv.indexOf("--json");
  if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2));
  if (!process.argv.includes("--keep")) await rm(root, { recursive: true, force: true }).catch(() => {});
}
const failed = results.filter((result) => !result.ok);
console.log(failed.length === 0 ? `ALL PASS (${results.length})` : `${failed.length} FAILED`);
process.exitCode = failed.length === 0 ? 0 : 1;
