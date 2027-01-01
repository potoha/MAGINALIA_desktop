// NTB-06: editing a table on the real screen.
// Real Electron smoke for editing a drawn table (EDT-18): the bars are never on the screen, and typing (also with a
// Requirements: EDT-18 (specs/cm6-editor.md).
// Japanese input method), the keys, the mouse tools, the menu and the clipboard work in the cells.
// Usage: npm run build && node test/editor-table-smoke.mjs [--shots <dir>] [--keep]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = (() => {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
})();
const shotsIndex = process.argv.indexOf("--shots");
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;

const LONG = "欧米の制度を取り入れながら、旧来の身分の仕組みを改めていった時期であり、のちの議論の前提になる長い説明がここに入る。".repeat(2);
const TABLE = [
  "| 年 | 出来事 | 備考 |",
  "|---|:---:|---:|",
  "| 1868 | **明治** | 一 |",
  `| 1912 | 大正改元 | ${LONG} |`,
  "|  | [[資料\\|史料]] |  |"
].join("\n");
const FIXTURE = `# 検証用の原稿\n\n前の段落。\n\n${TABLE}\n\n末尾の段落\n`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-table-smoke-"));
const fixture = path.join(root, "表.md");
let app;
try {
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  await writeFile(fixture, FIXTURE, "utf8");
  const profile = path.join(root, "profile");
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => check("no error in the page", false, error.message));
  page.on("console", (message) => { if (message.type() === "error") process.stdout.write(`CONSOLE ${message.text()}\n`); });
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1300, 900); w.center(); });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("末尾の段落"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");

  const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); await page.waitForTimeout(60); };
  const shot = async (name) => { if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }); };
  const cell = (row, column) => page.locator(`.cm-md-table-row[data-table-row="${row}"] > [data-table-column="${column}"]`).first();
  const saved = async () => { await page.waitForTimeout(80); await page.keyboard.press("Control+S"); await page.waitForTimeout(350); return readFile(fixture, "utf8"); };
  const tableOf = (text) => text.slice(text.indexOf("|"), text.lastIndexOf("|") + 1);
  /** The cell the caret is in, as "row:column". */
  const where = () => page.evaluate(() => {
    const node = getSelection()?.anchorNode;
    const element = (node instanceof Element ? node : node?.parentElement)?.closest("[data-table-column]");
    return element ? `${element.parentElement.dataset.tableRow}:${element.dataset.tableColumn}` : "outside";
  });
  const visible = () => page.locator(".maginalia-cm6 .cm-content").innerText();
  const undoAll = async () => { for (let i = 0; i < 12; i += 1) await page.keyboard.press("Control+Z"); const text = await saved(); if (text !== FIXTURE) check("undo brings the first text back", false, text); };

  // ---- drawing
  check("no bar or divider row is shown", !/\||---/u.test(await visible()), await visible());
  const grid = await page.evaluate(() => [...document.querySelectorAll(".cm-md-table-row")].map((row) => [...row.querySelectorAll(":scope > .cm-md-cell")].map((item) => { const box = item.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right), Math.round(box.top), Math.round(box.bottom)]; })));
  check("the columns line up and the rows touch", grid.length === 4 && [0, 1, 2].every((column) => grid.every((row) => row.length === 3 && Math.abs(row[column][0] - grid[0][column][0]) <= 1 && Math.abs(row[column][1] - grid[0][column][1]) <= 1)) && grid.every((row, index) => index === 0 || Math.abs(row[0][2] - grid[index - 1][0][3]) <= 1), JSON.stringify(grid));
  check("a long cell wraps inside its column", grid[2][2][3] - grid[2][2][2] > 50, JSON.stringify(grid[2]));
  await shot("1-drawn");

  // ---- clicking and typing
  await cell(1, 0).click();
  check("a click puts the caret in the cell", await where() === "1:0", await where());
  check("the bars stay hidden with the caret in the table", !/\||---/u.test(await visible()), await visible());
  await press("End");
  await page.keyboard.type("年 x");
  check("typing goes into the cell", (await saved()).includes("| 1868年 x | **明治** |"), tableOf(await saved()));
  await shot("2-typing");
  await undoAll();
  await cell(3, 0).click();
  check("a click in an empty cell puts the caret in it", await where() === "3:0", await where());
  await page.keyboard.type("a|b");
  check("a typed bar is text, not a new cell", (await saved()).includes("| a\\|b | [[") && (await visible()).includes("a|b"), tableOf(await saved()));
  await undoAll();

  // ---- a Japanese input method
  const cdp = await page.context().newCDPSession(page);
  const compose = async (steps, commit) => {
    for (const text of steps) { await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }); await page.waitForTimeout(50); }
    if (commit !== undefined) { await cdp.send("Input.insertText", { text: commit }); await page.waitForTimeout(120); }
  };
  await cell(3, 0).click();
  await compose(["し", "しょう", "しょうわ"]);
  check("the text being composed is shown in the cell", (await cell(3, 0).innerText()).includes("しょうわ"), await cell(3, 0).innerText());
  await shot("3-ime");
  await cdp.send("Input.insertText", { text: "昭和" });
  await page.waitForTimeout(120);
  await compose(["が", "がん"], "元年");
  check("composed text is written once, in an empty cell", (await saved()).includes("\n| 昭和元年 | [["), tableOf(await saved()));
  await press("Tab");
  check("Tab after composing goes to the next cell", await where() === "3:1", await where());
  await cell(1, 1).click();
  await press("End");
  await compose(["い", "いしん"], "維新");
  await compose(["「"], "「");
  await compose(["あ"], "亜");
  await press("Enter");
  await compose(["ん"], "ん");
  check("composing works at the end of a formatted cell, and Enter leaves a 「」 pair first", (await saved()).includes("| **明治**維新「亜」ん | 一 |"), tableOf(await saved()));
  await undoAll();

  // ---- keys
  await cell(0, 0).click();
  const walk = [];
  for (let i = 0; i < 4; i += 1) { await press("Tab"); walk.push(await where()); }
  await press("Shift+Tab");
  walk.push(await where());
  check("Tab and Shift+Tab go from cell to cell", walk.join(" ") === "0:1 0:2 1:0 1:1 1:0", walk.join(" "));
  await press("Enter");
  check("Enter goes to the cell below", await where() === "2:0", await where());
  await press("ArrowUp");
  check("ArrowUp goes to the cell above", await where() === "1:0", await where());
  await press("End", "ArrowRight");
  check("ArrowRight at the end of a cell goes to the next", await where() === "1:1", await where());
  await press("Home", "ArrowLeft");
  check("ArrowLeft at the start of a cell goes back", await where() === "1:0", await where());
  await cell(2, 2).click({ position: { x: 30, y: 12 } });
  await press("ArrowDown");
  check("ArrowDown moves within a cell of several lines first", await where() === "2:2", await where());
  for (let i = 0; i < 12 && await where() === "2:2"; i += 1) await press("ArrowDown");
  check("... and then to the cell below", await where() === "3:2", await where());
  await press("ArrowUp");
  check("ArrowUp comes back into the cell of several lines", await where() === "2:2", await where());
  await cell(0, 1).click();
  await press("ArrowUp");
  check("ArrowUp leaves the table at the top", await where() === "outside", await where());
  await press("ArrowDown");
  check("ArrowDown enters the table", (await where()).startsWith("0:"), await where());
  await cell(3, 1).click();
  await press("ArrowDown");
  check("ArrowDown leaves the table at the bottom", await where() === "outside", await where());
  await press("ArrowUp");
  check("ArrowUp enters the table", (await where()).startsWith("3:"), await where());
  await cell(1, 0).click();
  await press("Home", "Backspace", "Control+Backspace", "End", "Delete", "Control+Delete");
  check("Backspace and Delete at the edge of a cell change nothing", await saved() === FIXTURE, await saved());
  await press("End", "Shift+Enter");
  await page.keyboard.type("改行");
  check("Shift+Enter breaks the line inside the cell", (await saved()).includes("| 1868<br>改行 |") && (await cell(1, 0).innerText()).replace(/\s+/gu, " ").includes("1868 改行"), tableOf(await saved()));
  await shot("4-break");
  await undoAll();
  await cell(3, 2).click();
  await press("Tab");
  check("Tab in the last cell adds a row", await where() === "4:0" && (await saved()).includes("|  | [[資料\\|史料]] |  |\n|  |  |  |\n"), `${await where()} ${tableOf(await saved())}`);
  await undoAll();
  await cell(3, 1).click();
  await press("Enter");
  check("Enter in the last row adds a row, in the same column", await where() === "4:1", await where());
  await undoAll();

  // ---- selecting
  const from = await cell(1, 0).boundingBox();
  const to = await cell(2, 1).boundingBox();
  await page.mouse.move(from.x + 12, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + 14, { steps: 6 });
  await page.mouse.up();
  const chosen = () => page.locator(".cm-md-cell-selected").count();
  check("dragging over cells selects them as a block", await chosen() === 4, String(await chosen()));
  await shot("5-selected");
  await press("Control+C");
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  check("selected cells are copied as a table", copied === "| 1868 | **明治** |\n| --- | :---: |\n| 1912 | 大正改元 |", copied);
  await press("Delete");
  check("Delete empties the selected cells and keeps the table", (await saved()).includes("|  |  | 一 |\n|  |  | 欧米"), tableOf(await saved()));
  await undoAll();
  await app.evaluate(({ clipboard }) => clipboard.writeText("甲\t乙\r\n丙\t丁\r\n"));
  await cell(3, 1).click();
  await press("Control+V");
  check("cells copied from a spreadsheet are pasted into cells", (await saved()).includes("| 甲 | 乙 |\n|  | 丙 | 丁 |"), tableOf(await saved()));
  await undoAll();
  await cell(1, 1).click({ clickCount: 3 });
  check("three clicks select the whole table", await chosen() === 12, String(await chosen()));
  await press("Backspace");
  check("... and Backspace deletes it", !(await saved()).includes("|"), await saved());
  await undoAll();

  // ---- the mouse tools
  await cell(2, 1).hover();
  const rowHandle = page.locator(".cm-md-table-row-handle");
  const columnHandle = page.locator(".cm-md-table-column-handle");
  check("the tools appear while the pointer is on the table", await rowHandle.isVisible() && await columnHandle.isVisible() && await page.locator(".cm-md-table-add-row").isVisible());
  await shot("6-tools");
  await rowHandle.click();
  check("the handle selects its row", await chosen() === 3, String(await chosen()));
  await cell(2, 1).hover();
  await columnHandle.click();
  check("the handle selects its column", await chosen() === 4, String(await chosen()));
  const drag = async (handle, target, where_) => {
    const start = await handle.boundingBox();
    const box = await target.boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(where_ === "before-row" ? start.x + 5 : box.x + box.width - 4, where_ === "before-row" ? box.y + 4 : start.y + 5, { steps: 8 });
    await shot(`7-drag-${where_}`);
    await page.mouse.up();
    await page.waitForTimeout(100);
  };
  await cell(2, 0).hover();
  await drag(rowHandle, cell(1, 0), "before-row");
  check("dragging the handle moves the row", /\| 1912 [^\n]*\n\| 1868 /u.test(await saved()), tableOf(await saved()));
  await undoAll();
  await cell(1, 0).hover();
  await drag(columnHandle, cell(0, 1), "after-column");
  check("dragging the handle moves the column", (await saved()).includes("| 出来事 | 年 | 備考 |\n| :---: | --- | ---: |"), tableOf(await saved()));
  await undoAll();
  await cell(1, 1).hover();
  await page.locator(".cm-md-table-add-row").click();
  check("＋ below adds a row, with the caret in it", await where() === "4:0", await where());
  await cell(1, 1).hover();
  await page.locator(".cm-md-table-add-column").click();
  check("＋ at the side adds a column, with the caret in it", await where() === "0:3", await where());
  await undoAll();
  await cell(2, 1).click({ button: "right" });
  await page.waitForTimeout(250);
  const menu = page.locator(".workbench-context-menu").first();
  const menuText = await menu.innerText();
  await shot("8-menu");
  check("the right button offers the table's operations", ["上に行を足す", "この列を中央揃え", "並べ替え", "表を消す"].every((word) => menuText.includes(word)), await menu.innerText());
  await menu.getByText("この行を消す").click();
  check("... for the cell that was clicked", !(await saved()).includes("1912") && await where() === "2:1", `${await where()} ${tableOf(await saved())}`);
  await undoAll();

  // ---- around the table, and by hand
  await page.locator(".cm-line", { hasText: "末尾の段落" }).click();
  await press("Home", "Backspace", "Backspace");
  check("Backspace behind the table selects it, not a bar", await chosen() === 12 || (await saved()).includes(TABLE), String(await chosen()));
  await undoAll();
  await press("Control+End");
  await page.keyboard.type("| 甲 | 乙 |");
  await press("Enter");
  await page.keyboard.type("|---|---|");
  await press("Enter");
  await page.keyboard.type("一");
  check("a table typed by hand becomes a table, and Enter starts its first row", (await saved()).endsWith("| 甲 | 乙 |\n|---|---|\n| 一 |  |"), (await saved()).slice(-40));
  await press("ArrowDown");
  await page.keyboard.type("続き");
  check("ArrowDown leaves a table at the end of the text", (await saved()).endsWith("| 一 |  |\n\n続き"), (await saved()).slice(-30));
  await undoAll();
  await undoAll();
  check("everything can be undone", await saved() === FIXTURE);
} catch (error) {
  check("the smoke ran to the end", false, error instanceof Error ? error.stack : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep")) await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
