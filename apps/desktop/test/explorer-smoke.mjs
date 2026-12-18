// Real Electron check of the File Explorer (0.2.x explorer improvement) and the Workdesk breadcrumb.
// Driven by Playwright's Electron support; folder pickers are answered in the main process.
// Usage: npm run build && node test/explorer-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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
const shots = shotsIndex > 0 ? process.argv[shotsIndex + 1] : await mkdtemp(path.join(tmpdir(), "maginalia-explorer-shots-"));
await mkdir(shots, { recursive: true });
const root = await mkdtemp(path.join(tmpdir(), "maginalia-explorer-probe-"));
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
  const rowsText = () => page.$$eval('#explorer-tree [role="treeitem"][data-explorer-entry-id]', (rows) => rows.map((r) => `${r.getAttribute("aria-level")}:${r.querySelector(".explorer-entry-title")?.textContent}`));
  let rows = await rowsText();
  check("default view: folders first, natural order, hidden/system files not shown", JSON.stringify(rows) === JSON.stringify(["1:資料", "1:第1章.md", "1:第2章.md", "1:第10章.md"]), JSON.stringify(rows));
  await page.screenshot({ path: path.join(shots, "01-project-collapsed.png") });
  await page.click('#explorer-tree [role="treeitem"]:has-text("資料")');
  await page.waitForTimeout(300);
  rows = await rowsText();
  check("click folder expands, pdf hidden by default", rows.includes("2:メモ.md") && rows.includes("2:図版") && !rows.some((r) => r.includes("論文")), JSON.stringify(rows));
  await page.check("#explorer-show-all");
  await page.waitForTimeout(300);
  rows = await rowsText();
  check("show all: pdf shown, .git/.DS_Store/Thumbs.db still hidden", rows.includes("2:論文.pdf") && !rows.some((r) => /\.git|DS_Store|Thumbs/.test(r)), JSON.stringify(rows));
  await page.screenshot({ path: path.join(shots, "02-show-all.png") });
  await page.uncheck("#explorer-show-all");
  // Keyboard: focus 資料, ArrowLeft collapses.
  await page.focus('#explorer-tree [role="treeitem"]:has-text("資料")');
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(200);
  check("ArrowLeft collapses", (await page.getAttribute('#explorer-tree [role="treeitem"]:has-text("資料")', "aria-expanded")) === "false");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  check("ArrowRight expands", (await page.getAttribute('#explorer-tree [role="treeitem"]:has-text("資料")', "aria-expanded")) === "true");
  await page.keyboard.press("ArrowDown");
  const focusedTitle = await page.evaluate(() => document.activeElement?.querySelector(".explorer-entry-title")?.textContent);
  check("ArrowDown moves into children (folders included)", focusedTitle === "図版", String(focusedTitle));
  // New folder inline inside 資料 (selected 図版 is a folder → inside 図版). Select 資料 first.
  await page.click('#explorer-tree [role="treeitem"]:has-text("メモ.md")');
  await page.waitForTimeout(500);
  await page.evaluate(() => { document.querySelector("#project-new").click(); document.querySelector("#explorer-new-folder").click(); });
  await page.waitForSelector(".explorer-name-input", { timeout: 5000 });
  await page.screenshot({ path: path.join(shots, "03-new-folder-inline.png") });
  await page.keyboard.type("先行研究");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  let exists = await access(path.join(project, "資料", "先行研究")).then(() => true, () => false);
  check("New Folder (inline, no window.prompt) creates beside the selected file", exists);
  // Rename メモ.md via F2 while it is open.
  await page.focus('#explorer-tree [role="treeitem"]:has-text("メモ.md")');
  await page.keyboard.press("F2");
  await page.waitForSelector(".explorer-name-input", { timeout: 5000 });
  const selection = await page.evaluate(() => { const i = document.activeElement; return i instanceof HTMLInputElement ? i.value.slice(i.selectionStart, i.selectionEnd) : null; });
  check("F2 opens inline rename with the name (not extension) selected", selection === "メモ", String(selection));
  await page.keyboard.type("研究メモ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1200);
  const files = await readdir(path.join(project, "資料"));
  check("rename keeps .md and renames on disk", files.includes("研究メモ.md") && !files.includes("メモ.md"), JSON.stringify(files));
  const tabs = await page.$$eval("#document-tabs [data-document-tab]", (t) => t.map((x) => x.textContent));
  check("open tab follows the rename", tabs.some((t) => t?.includes("研究メモ")), JSON.stringify(tabs));
  const warning = await page.textContent("#workspace-error");
  check("warns about links that still name the old path", (warning ?? "").includes("1 件"), String(warning));
  await page.screenshot({ path: path.join(shots, "04-renamed-with-warning.png") });
  // Context menu on a row.
  await page.click('#explorer-tree [role="treeitem"]:has-text("第2章.md")', { button: "right" });
  await page.waitForTimeout(300);
  const menu = await page.$$eval('[role="menu"]:not([hidden]) [role="menuitem"]', (items) => items.filter((i) => i.offsetParent !== null).map((i) => i.textContent?.trim()));
  check("right-click menu lists explorer commands", ["開く", "新しいフォルダー", "名前を変更", "ごみ箱へ移動"].every((t) => menu.includes(t)), JSON.stringify(menu));
  await page.screenshot({ path: path.join(shots, "05-context-menu.png") });
  await page.keyboard.press("Escape");
  // Drag 第10章.md into 資料.
  const moved = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#explorer-tree [role="treeitem"]')];
    const source = rows.find((r) => r.textContent.includes("第10章.md"));
    const target = rows.find((r) => r.querySelector(".explorer-entry-title")?.textContent === "資料");
    if (!source || !target) return false;
    const dt = new DataTransfer();
    source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true;
  });
  await page.waitForTimeout(1200);
  exists = await access(path.join(project, "資料", "第10章.md")).then(() => true, () => false);
  check("drag a file onto a folder moves it", moved && exists);
  // Delete folder 先行研究 via command (confirm accepted by dialog handler).
  await page.click('#explorer-tree [role="treeitem"]:has-text("先行研究")');
  await page.evaluate(() => { window.confirm = (message) => { window.__lastConfirm = message; return true; }; });
  await page.keyboard.press("Delete");
  await page.waitForTimeout(1500);
  exists = await access(path.join(project, "資料", "先行研究")).then(() => true, () => false);
  check("Delete key moves a folder to the Recycle Bin (after a plain-language confirm)", !exists);
  await page.screenshot({ path: path.join(shots, "06-final.png") });
  await page.click("#workdesk-home");
  await page.waitForFunction(() => document.querySelector("#workspace-label")?.textContent === "Research Table", null, { timeout: 30000 });
  const back = await page.evaluate(() => document.querySelector("#workdesk-home").hidden);
  check("breadcrumb returns to the Research Table and hides itself there", back === true);
  await page.click('.explorer-section-toggle:has-text("PROJECTS")');
  await page.waitForTimeout(300);
  check("PROJECTS section collapses", await page.$("[data-workdesk-project-shortcut]") === null);
  await page.screenshot({ path: path.join(shots, "07-workdesk-projects-collapsed.png") });
} finally {
  await app.close().catch(() => {});
  if (!process.argv.includes("--keep")) await rm(root, { recursive: true, force: true }).catch(() => {});
}
const failed = results.filter((r) => !r.ok).length;
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
console.log(`${results.length - failed}/${results.length} PASS (screenshots: ${shots})`);
if (!failed) console.log("MAGINALIA_ELECTRON_EXPLORER_SMOKE_OK");
process.exitCode = failed ? 1 : 0;
