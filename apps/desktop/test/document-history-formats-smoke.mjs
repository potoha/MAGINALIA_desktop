// Real Electron smoke for undo and redo (#74) together with natural's manuscript toolbar (NTB): every kind of button is
// pressed once, and each press is one step back and one step forward, also after a change of tab, after a restart, and with
// two documents side by side. SHOTS=<folder> writes pictures. Usage: npm run build && node test/document-history-formats-smoke.mjs
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-history-formats-"));
const project = path.join(root, "研究");
const profile = path.join(root, "profile");
const manuscript = path.join(project, "本稿.md");
const original = "---\ntitle: 本稿\ntype: body\n---\n見出しにする行\n\n太くする行\n\n線を引く行\n\n注を付ける行\n\nつなぐ行の一\nつなぐ行の二\n\n全角にする ABC 123\n\n項目にする行\n\n表の前の行\n";
await mkdir(project, { recursive: true });
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(manuscript, original, "utf8");
await writeFile(path.join(project, "二章.md"), "---\ntitle: 二章\ntype: body\n---\n二章の段落。\n", "utf8");
await writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": "natural" }, keybindings: { overrides: {} } }), "utf8");
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let app;
let page;
const errors = [];
const shot = (name) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `history-formats-${name}.png`) }) : Promise.resolve());
async function until(probe, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
/** The text of the editor whose words include `mark`: two documents can stand side by side. */
const source = (mark = "つなぐ") => page.evaluate((words) => [...document.querySelectorAll(".exo-natural .cm-content")]
  .map((content) => (content.cmTile ?? content.cmView).view.state.doc.toString()).find((text) => text.includes(words)) ?? "", mark);
const files = () => page.locator('.exo-natural [data-panel="workspace"]');
const row = (name) => files().locator(".exo-natural-row", { hasText: name }).first();
const editor = () => page.locator(".exo-natural .cm-content");
const line = (text) => editor().locator(".cm-line", { hasText: text }).first();
const tool = (name) => page.locator(".exo-natural-toolbar").getByRole("button", { name });
const popup = () => page.locator(".exo-natural-popup");
const select = async (text) => { await line(text).click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End"); await page.waitForTimeout(300); };
const fromList = async (button, name) => { await tool(button).click(); await page.waitForTimeout(400); await popup().locator("sp-menu-item", { hasText: name }).first().click(); };
const press = async (name) => { await page.locator(`.exo-natural-${name}`).click(); await page.waitForTimeout(250); };
const short = (text) => JSON.stringify(text.slice(text.indexOf("---\n", 4) + 4));

async function start() {
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  page = await firstAppWindow(app);
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow, dialog }, folder) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setBounds({ x: 0, y: 0, width: 1440, height: 940 });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, project);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await files().getByRole("button", { name: "Project を開く" }).click();
  await row("本稿").click();
  await until(async () => (await source()) !== "");
  // The window comes up at its own size; ask again now that it is there.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 940 }));
  await page.waitForTimeout(1200);
}

/** Every text the manuscript went through, oldest first. */
const states = [];
async function walk(name, direction, from, to) {
  const wrong = [];
  const step = from < to ? 1 : -1;
  for (let at = from; at !== to; at += step) {
    await press(direction);
    const now = await source();
    if (now !== states[at + step]) { wrong.push(`${at}→${at + step}: ${short(now)} ≠ ${short(states[at + step])}`); break; }
  }
  check(name, wrong.length === 0, wrong.join(" / "));
}

try {
  await start();
  // The bar is as wide as the middle pane: with the right pane away every button stands on it.
  await page.keyboard.press("Control+Shift+P");
  const palette = page.locator(".command-palette input").first();
  await palette.waitFor();
  await palette.fill("右ペイン");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await line("見出しにする行").click();
  await tool(/^表/u).waitFor();
  states.push(await source());
  const did = async (name, action) => {
    const before = await source();
    await action();
    const changed = await until(async () => (await source()) !== before, 3000);
    await page.waitForTimeout(700);
    states.push(await source());
    check(`${name} changes the manuscript`, changed, short(before));
  };
  await did("見出し, first press", async () => { await line("見出しにする行").click(); await tool(/^見出し（押すたびに/u).click(); });
  await did("見出し, second press", () => tool(/^見出し（押すたびに/u).click());
  await did("見出し, third press", () => tool(/^見出し（押すたびに/u).click());
  await did("太字", async () => { await select("太くする行"); await tool(/^太字/u).click(); });
  await did("下線", async () => { await select("線を引く行"); await tool(/^下線/u).click(); });
  await did("ハイライト on top of it", () => tool(/^ハイライト/u).click());
  await did("書式を消す", () => tool("書式を消す").click());
  await did("注", async () => { await line("注を付ける行").click(); await page.keyboard.press("End"); await fromList("注", "注"); });
  await did("行を結合", async () => { await line("つなぐ行の一").click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+ArrowDown"); await page.keyboard.press("Shift+End"); await page.waitForTimeout(300); await fromList("道具箱", "行を結合"); });
  await did("全角にする", async () => { await select("全角にする"); await fromList("道具箱", "全角にする"); });
  await did("チェックリスト", async () => { await line("項目にする行").click(); await fromList("箇条書きの一覧", "チェックリスト"); });
  await did("表", async () => {
    await line("表の前の行").click(); await page.keyboard.press("End");
    await tool(/^表/u).click();
    await page.locator('.exo-natural-table-window [data-columns="3"]').nth(3).click();
  });
  await did("typing in the first cell", () => page.keyboard.insertText("甲"));
  const last = states.length - 1;
  await shot("all");

  await walk("undo takes one press back at a time, to the start", "undo", last, 0);
  await walk("redo brings each back", "redo", 0, last);

  await row("二章").click();
  await until(async () => (await source("二章の段落")) !== "");
  await row("本稿").click();
  await until(async () => (await source()) !== "");
  await page.waitForTimeout(500);
  await walk("after a change of tab, undo goes on", "undo", last, 5);
  await walk("and redo", "redo", 5, last - 2);
  await until(async () => (await readFile(manuscript, "utf8")) === states[last - 2]);
  await page.waitForTimeout(500);
  await app.close();

  await start();
  check("after a restart the manuscript is as it was left", await source() === states[last - 2], short(await source()));
  await walk("after a restart, redo still has the table and the cell", "redo", last - 2, last);
  await walk("after a restart, undo goes back to the start", "undo", last, 0);
  await walk("and forward again", "redo", 0, last);

  // Side by side: each side keeps its own steps.
  await row("二章").click();
  await until(async () => (await source("二章の段落")) !== "");
  await editor().first().click({ button: "right" });
  await popup().getByText("右に並べて開く").click();
  await page.waitForTimeout(1200);
  await shot("split");
  await line("二章の段落").click();
  await tool("見出し 2").click();
  await page.waitForTimeout(700);
  check("in a split the heading goes to the side being edited", (await source("二章の段落")).includes("## 二章の段落。"));
  await press("undo");
  check("undo takes back that side's step", !(await source("二章の段落")).includes("##"), await source("二章の段落"));
  await press("redo");
  check("redo brings it back", (await source("二章の段落")).includes("## 二章の段落。"), await source("二章の段落"));
  await row("本稿").click();
  await until(async () => (await source()) !== "");
  await page.waitForTimeout(500);
  check("the other document is untouched by it", await source() === states[last], short(await source()));
  await walk("and still has its own steps", "undo", last, last - 3);
  check("no error in the window", errors.length === 0, errors.join(" / "));
} catch (error) {
  await shot("failure").catch(() => undefined);
  check("the smoke ran to its end", false, String(error).slice(0, 600));
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.stdout.write(failed === 0 ? "document history formats smoke: PASS\n" : `document history formats smoke: ${failed} FAILED\n`);
process.exitCode = failed === 0 ? 0 : 1;
