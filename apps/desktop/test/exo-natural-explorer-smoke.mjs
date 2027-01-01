// NFL-01, NFL-02, NFL-03, NFL-04, NFL-05, NFL-06: the ファイル panel with the real mouse and keyboard.
// Real Electron smoke for the ファイル panel of natural: the same points explorer-smoke.mjs checks in classic (S01-S18 of
// PR #173), done here with the real mouse and keyboard, and what only natural has (its own window, the shared memory).
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/exo-natural-explorer-smoke.mjs
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-explorer-"));
const desk = path.join(root, "机");
const project = path.join(root, "卒論プロジェクト");
await mkdir(desk);
await mkdir(path.join(project, "資料", "図版"), { recursive: true });
await mkdir(path.join(project, ".git"));
await writeFile(path.join(project, "第1章.md"), "# 第1章\n\n[[資料/メモ.md]]\n");
await writeFile(path.join(project, "第2章.md"), "# 第2章\n\n本文。\n");
await writeFile(path.join(project, "第10章.md"), "# 第10章\n");
await writeFile(path.join(project, "資料", "メモ.md"), "# メモ\n");
await writeFile(path.join(project, "資料", "図版", "図1.png"), "png");
await writeFile(path.join(project, "資料", "論文.pdf"), "pdf");
await writeFile(path.join(project, "Thumbs.db"), "x");
await writeFile(path.join(project, ".DS_Store"), "x");

const profile = path.join(root, "profile");
await mkdir(profile);
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
// The settings file wins over the page's own storage from the second start on.
await mkdir(path.join(profile, "settings"));
await writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": "natural" }, keybindings: { overrides: {} } }), "utf8");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
const page = await firstAppWindow(app);
page.setDefaultTimeout(8000);
const errors = [];
const confirms = [];
app.on("window", (window) => window.on("pageerror", (error) => errors.push(error.message)));
page.on("pageerror", (error) => errors.push(error.message));
/** Answers yes to the question shown in this window's page, and keeps its words. */
async function answerYes(target, where = "") {
  const question = target.locator("dialog.core-name-dialog[open]");
  await question.waitFor();
  confirms.push(`${where}${await question.innerText()}`);
  await question.locator(".exo-switch-dialog-ok").click();
}

const exists = (...parts) => access(path.join(project, ...parts)).then(() => true, () => false);
async function until(probe, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
const shot = (name, target = page) => (process.env.SHOTS ? target.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : Promise.resolve());
const pick = (folder) => app.evaluate(({ dialog }, picked) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
}, folder);
const files = page.locator('.exo-natural [data-panel="workspace"]');
const rowIn = (panel, name) => panel.locator('[role="treeitem"]').filter({ has: page.locator(".exo-natural-row-label").getByText(name, { exact: true }) });
const row = (name) => rowIn(files, name);
const rowsIn = (panel) => panel.locator("[data-entry]").evaluateAll((rows) => rows.map((entry) => `${entry.getAttribute("aria-level")}:${entry.querySelector(".exo-natural-row-label").textContent}`));
const rows = () => rowsIn(files);
const focused = () => page.evaluate(() => document.activeElement?.querySelector?.(".exo-natural-row-label")?.textContent ?? document.activeElement?.tagName);
const button = (name) => files.getByRole("button", { name, exact: true });
const nameInput = files.locator(".exo-natural-naming input");
const showAll = files.getByRole("checkbox", { name: "すべてのファイルを表示" });
const popup = page.locator(".exo-natural-popup sp-menu-item");
const manuscript = page.locator(".exo-natural .cm-content").first();
const report = () => page.locator(".exo-natural-status-report").innerText();
const back = files.locator(".exo-natural-file-back");

try {
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setBounds({ x: 0, y: 0, width: 1440, height: 940 }); });
  await page.waitForTimeout(1000);

  // ------------------------------------------------------------ the Research Table and its Projects
  await pick(desk);
  await page.locator('.exo-natural sp-action-menu[label="ヘルプ"]').click();
  await page.locator('.exo-natural sp-action-menu[label="ヘルプ"] > sp-menu-item', { hasText: "機能の一覧を開く" }).click();
  const functions = page.locator('.exo-natural [data-panel="functions"]');
  await functions.locator("details").filter({ has: page.locator('[data-function="maginalia.workdesk.create"]') }).locator("summary").click();
  await functions.locator('[data-function="maginalia.workdesk.create"]').click();
  const dialog = page.locator("dialog.core-name-dialog[open]");
  await dialog.locator('[data-field="title"]').fill("わたしの机");
  await dialog.locator("button[type=submit]").click();
  await page.locator('[data-tab-panel="workspace"]').first().click();
  await button("今ある Project を加える…").waitFor();
  const marker = (await readdir(desk, { recursive: true })).find((name) => name.endsWith(".magi"));
  const deskId = /id = (\S+)/u.exec(await readFile(path.join(desk, marker), "utf8"))[1];
  await writeFile(path.join(project, "project.magi"), `version = 1\ntype = project\nid = 3f2a1c4e-1111-4111-8111-111111111111\nparent = ${deskId}\n`);
  await pick(project);
  await button("今ある Project を加える…").click();
  if (!(await until(() => row("第1章.md").isVisible(), 3000))) await row("卒論プロジェクト").click();
  await row("第1章.md").waitFor();

  // ------------------------------------------------------------ S01-S05: way back, order, folding, show all
  check("S02 inside the Project, the way back to the Research Table is shown", await back.innerText() === "‹ わたしの机", await back.innerText());
  await back.click();
  check("S01 it returns to the Research Table", await until(() => button("新しい Project…").isVisible()));
  check("S17 and is gone there", await back.count() === 0);
  check("the Research Table is called by its name", (await files.locator(".exo-natural-file-place").innerText()).trim() === "わたしの机");
  await row("卒論プロジェクト").click();
  await row("第1章.md").waitFor();
  check("S03 folders first, natural order, no hidden or system files", same(await rows(), ["1:資料", "1:第1章.md", "1:第2章.md", "1:第10章.md"]), JSON.stringify(await rows()));
  await shot("nex-1-project");
  await row("資料").click();
  await row("メモ.md").waitFor();
  check("S04 a click opens the folder in place; a PDF is not shown", same(await rows(), ["1:資料", "2:図版", "2:メモ.md", "1:第1章.md", "1:第2章.md", "1:第10章.md"]), JSON.stringify(await rows()));
  await showAll.check();
  await row("論文.pdf").waitFor();
  check("S05 show all: the PDF, still no hidden or system files", (await rows()).includes("2:論文.pdf") && !(await rows()).some((entry) => /\.git|DS_Store|Thumbs/u.test(entry)), JSON.stringify(await rows()));
  await shot("nex-2-show-all");
  await showAll.uncheck();
  check("S05b and back", await until(async () => !(await rows()).includes("2:論文.pdf")));

  // ------------------------------------------------------------ S06-S08: keys
  await row("資料").focus();
  await page.keyboard.press("ArrowLeft");
  check("S06 ArrowLeft folds", await until(async () => await row("資料").getAttribute("aria-expanded") === "false") && await focused() === "資料", await focused());
  await page.keyboard.press("ArrowRight");
  check("S07 ArrowRight opens", await until(async () => await row("資料").getAttribute("aria-expanded") === "true") && await focused() === "資料", await focused());
  await page.keyboard.press("ArrowDown");
  check("S08 ArrowDown goes into the folder", await until(async () => await focused() === "図版"), await focused());
  for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"]) await page.keyboard.press(key);
  check("S08b keys pressed one after another each count", await until(async () => await focused() === "メモ.md"), await focused());
  await page.keyboard.press("End");
  check("S08c End goes to the last row", await until(async () => await focused() === "第10章.md"), await focused());
  check("one row is the stop for Tab", await files.locator('[data-entry][tabindex="0"]').count() === 1);
  await page.keyboard.press("Shift+F10");
  check("the menu key opens the row's menu", await until(async () => await popup.count() > 0));
  await page.keyboard.press("Escape");
  check("Escape gives the focus back to the row", await until(async () => await focused() === "第10章.md"), await focused());

  // ------------------------------------------------------------ S09-S13: names in the list
  await row("メモ.md").click();
  await page.waitForTimeout(800);
  await button("新しいフォルダー…").click();
  await nameInput.waitFor();
  await shot("nex-3-new-folder");
  check("the name box has the focus", await nameInput.evaluate((input) => document.activeElement === input));
  await page.keyboard.type("先行研究");
  await page.keyboard.press("Enter");
  check("S09 a new folder is named in the list and made beside the selected file", await until(() => exists("資料", "先行研究")));
  check("S09b it is selected and has the focus", await until(async () => await focused() === "先行研究"), await focused());

  await row("メモ.md").focus();
  await page.keyboard.press("F2");
  await nameInput.waitFor();
  const selection = await nameInput.evaluate((input) => input.value.slice(input.selectionStart, input.selectionEnd));
  check("S10 F2 opens the name in the list, selected without its extension", selection === "メモ", selection);
  await page.keyboard.press("Escape");
  check("S10b Escape leaves it as it was", await until(async () => await nameInput.count() === 0) && await exists("資料", "メモ.md") && await focused() === "メモ.md", await focused());
  await page.keyboard.press("F2");
  await nameInput.waitFor();
  await page.keyboard.type("研究");
  // Something else changes meanwhile (autosave, status): the box must stay.
  await page.evaluate(() => { document.querySelector("#document-status").textContent += " "; });
  await page.waitForTimeout(400);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Enter");
  check("S11 the name keeps .md and the file is renamed", await until(() => exists("資料", "研究メモ.md")) && !(await exists("資料", "メモ.md")), (await readdir(path.join(project, "資料"))).join(" "));
  const tabs = () => page.locator(".exo-natural .dv-tab").allInnerTexts();
  check("S12 its open tab follows", await until(async () => (await tabs()).some((tab) => tab.includes("研究メモ"))) && !(await tabs()).some((tab) => tab.trim() === "メモ.md"), (await tabs()).join(" / "));
  check("S13 says which links still have the old name", await until(async () => (await report()).startsWith("1 件の文書が")), await report());
  await shot("nex-4-renamed");

  await button("新しいフォルダー…").click();
  await nameInput.fill("離れて決まる");
  await manuscript.click();
  check("leaving the box keeps the name", await until(() => exists("資料", "離れて決まる")));

  // ------------------------------------------------------------ S14: right click
  await row("第2章.md").click({ button: "right" });
  await popup.first().waitFor();
  const menu = await popup.evaluateAll((items) => items.map((item) => item.textContent.trim()));
  check("S14 right click lists what classic lists", same(menu, ["開く", "同期ブロックとして挿入", "新しいメモ…", "新しいフォルダー…", "名前を変更…", "ごみ箱へ移動…"]), JSON.stringify(menu));
  // A folder that appears outside the app (put back from the recycle bin) shows when the window is returned to.
  await mkdir(path.join(project, "戻したもの"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  check("S14b the list is read again on the way back to the window", await until(async () => (await rows()).includes("1:戻したもの")), JSON.stringify(await rows()));
  await rm(path.join(project, "戻したもの"), { recursive: true });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await until(async () => !(await rows()).includes("1:戻したもの"));
  await shot("nex-5-menu");
  await popup.filter({ hasText: "名前を変更…" }).click();
  await nameInput.waitFor();
  await page.waitForTimeout(500);
  check("S14b 名前を変更 from the menu is typed in the list", await nameInput.evaluate((input) => document.activeElement === input) && await nameInput.inputValue() === "第2章.md");
  await page.keyboard.press("Escape");

  // ------------------------------------------------------------ S15: drag, with the real mouse
  async function drag(from, to, position) {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 4, { steps: 3 });
    await page.mouse.move(b.x + (position?.x ?? b.width / 2), b.y + (position?.y ?? b.height / 2), { steps: 8 });
    // Playwright sends the last dragover together with the drop, so the mark is read as the drop comes in.
    await page.evaluate(() => {
      window.droppedOn = null;
      document.addEventListener("drop", () => { window.droppedOn = document.querySelector("[data-drop] .exo-natural-row-label")?.textContent ?? null; }, { capture: true, once: true });
    });
    await page.mouse.up();
    return page.evaluate(() => window.droppedOn);
  }
  const marked = await drag(row("第10章.md"), row("資料"));
  check("S15 a file dragged onto a folder moves there", await until(() => exists("資料", "第10章.md")) && !(await exists("第10章.md")));
  check("S15b the folder was marked during the drag", marked === "資料", String(marked));
  check("S15c the moved file is in the list, inside the folder", await until(async () => (await rows()).includes("2:第10章.md")), JSON.stringify(await rows()));
  await drag(row("第10章.md"), row("第1章.md"));
  check("S15d dropped in the list outside the folders, it goes to the top level", await until(() => exists("第10章.md")) && await until(async () => (await rows()).includes("1:第10章.md")), JSON.stringify(await rows()));
  await drag(row("資料"), row("図版"));
  await page.waitForTimeout(500);
  check("S15e a folder does not go into itself", await exists("資料", "図版"));

  await row("第2章.md").click();
  await until(async () => (await manuscript.innerText()).includes("本文。"));
  await page.waitForTimeout(500);
  await drag(row("第10章.md"), manuscript, { x: 200, y: 60 });
  check("a document dragged into the manuscript becomes a synced block", await until(async () => /第10章/u.test(await readFile(path.join(project, "第2章.md"), "utf8")), 12_000), (await readFile(path.join(project, "第2章.md"), "utf8")).replace(/\n/gu, "⏎"));
  check("and the file stays where it was", await exists("第10章.md"));

  // ------------------------------------------------------------ S16: Recycle Bin
  await row("先行研究").focus();
  await page.keyboard.press("Delete");
  await answerYes(page);
  check("S16 Delete moves a folder to the Recycle Bin after asking", await until(async () => !(await exists("資料", "先行研究"))) && confirms.at(-1)?.includes("ごみ箱から元に戻せます。") === true, confirms.at(-1)?.replace(/\n/gu, " "));
  check("S16b it is gone from the list", await until(async () => !(await rows()).includes("2:先行研究")));

  // ------------------------------------------------------------ in a window of its own
  const [child] = await Promise.all([
    app.waitForEvent("window"),
    (async () => {
      await page.locator('.dv-groupview:has([data-panel="workspace"]) .exo-natural-ops').click();
      await page.locator('.dv-groupview:has([data-panel="workspace"]) .exo-natural-ops sp-menu-item', { hasText: "別のウィンドウで開く" }).first().click();
    })()
  ]);
  child.setDefaultTimeout(8000);
  const childFiles = child.locator('[data-panel="workspace"]');
  const childRow = (name) => childFiles.locator('[role="treeitem"]').filter({ has: child.locator(".exo-natural-row-label").getByText(name, { exact: true }) });
  await childRow("離れて決まる").waitFor();
  await childRow("離れて決まる").focus();
  await child.keyboard.press("F2");
  await childFiles.locator(".exo-natural-naming input").waitFor();
  await child.keyboard.type("別の窓");
  await child.keyboard.press("Enter");
  check("in its own window: F2 renames", await until(() => exists("資料", "別の窓")));
  await childRow("別の窓").focus();
  await child.keyboard.press("Delete");
  await answerYes(child, "child: ");
  check("in its own window: Delete asks there and works", await until(async () => !(await exists("資料", "別の窓"))) && confirms.at(-1)?.startsWith("child: ") === true, confirms.at(-1)?.replace(/\n/gu, " "));
  await shot("nex-6-window", child);
  await child.getByRole("button", { name: "メインのウィンドウに戻す" }).click();
  await row("資料").waitFor();

  // ------------------------------------------------------------ memory, and S18
  await showAll.check();
  await page.waitForTimeout(500);
  await page.reload();
  await row("資料").waitFor({ timeout: 30_000 });
  check("open folders and 'show all' are remembered", await until(async () => (await rows()).includes("2:論文.pdf")) && await showAll.isChecked(), JSON.stringify(await rows()));
  await back.click();
  await button("新しい Project…").waitFor();
  await files.locator('[data-section="projects"]').click();
  check("S18 the list of Projects folds", await until(async () => await row("卒論プロジェクト").count() === 0) && await files.locator('[data-section="projects"]').getAttribute("aria-expanded") === "false");
  check("S18b its heading keeps the focus", await page.evaluate(() => document.activeElement?.getAttribute("data-section")) === "projects");
  await shot("nex-7-home");
  await files.locator('[data-section="projects"]').click();
  await row("卒論プロジェクト").waitFor();
  check("no uncaught errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  await page.screenshot({ path: path.join(process.env.SHOTS ?? tmpdir(), "nex-failure.png") }).catch(() => undefined);
  check("the smoke ran to its end", false, error instanceof Error ? error.message.split("\n").slice(0, 6).join(" ") : String(error));
} finally {
  const stuck = setTimeout(() => { app.process().kill(); }, 15_000);
  await app.close().catch(() => undefined);
  clearTimeout(stuck);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.stdout.write(`MAGINALIA_EXO_NATURAL_EXPLORER_SMOKE_${failed === 0 ? "OK" : "FAILED"} fail=${failed}\n`);
process.exitCode = failed === 0 ? 0 : 1;
