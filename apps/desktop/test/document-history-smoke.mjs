// Real Electron smoke for the earlier states of a document (#64), in natural and with the mouse for everything but typing:
// the manuscript is wiped, found again under ファイル → この文書の前の状態を見る…, restored, the restore taken back, and
// all of it still there after a restart and after a rename. Undo and redo (#74) belong to each document: they are there
// again after a change of tab and after a restart, and the end of a branch left by writing on after undo is kept. No `.git` appears in the Project.
// Requirements: DHI-03, DHI-04, DHI-06, DHI-08, DHI-09, DHI-10.
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/document-history-smoke.mjs
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-document-history-"));
const project = path.join(root, "研究");
const manuscript = path.join(project, "本稿.md");
const first = `# 本稿\n\n${"鴎外の日記を読む。".repeat(40)}\n\n漱石の手紙と比べる。\n`;
await mkdir(project);
await writeFile(manuscript, first, "utf8");
await writeFile(path.join(project, "別稿.md"), "# 別稿\n\n別の本文。\n", "utf8");
const profile = path.join(root, "profile");
await mkdir(profile);
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let app;
let page;
const errors = [];
async function until(probe, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
const shot = (name) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : Promise.resolve());
const onDisk = (file = manuscript) => readFile(file, "utf8");
const editor = () => page.locator(".exo-natural .cm-content").first();
const row = (name) => page.locator('.exo-natural [data-panel="workspace"] .exo-natural-row').filter({ hasText: name }).first();
const dialog = () => page.locator("dialog.document-history-dialog[open]");
const entries = () => dialog().locator(".document-history-entry");

async function start() {
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  page = await firstAppWindow(app);
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow, dialog: native }, folder) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setBounds({ x: 0, y: 0, width: 1440, height: 940 });
    native.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, project);
  await page.waitForTimeout(1000);
  await page.locator('.exo-natural [data-panel="workspace"]').getByRole("button", { name: "Project を開く" }).click();
}
async function openHistory() {
  const menu = page.locator('.exo-natural sp-action-menu[label="ファイル"]');
  await menu.click();
  await menu.locator("sp-menu-item", { hasText: "この文書の前の状態を見る" }).first().click();
  await dialog().waitFor();
  await page.waitForTimeout(400);
}

try {
  await start();
  await row("本稿.md").click();
  await until(async () => (await editor().innerText()).includes("鴎外"));

  await openHistory();
  check("nothing kept yet is said in words, and there is nothing to press but 閉じる", (await dialog().innerText()).includes("まだ残っている状態はありません") && await dialog().locator("button:visible").count() === 1);
  await dialog().getByRole("button", { name: "閉じる" }).click();

  await editor().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("add");
  await until(async () => (await onDisk()).includes("add"));
  await page.keyboard.press("Control+A");
  await page.keyboard.type("oops");
  check("the manuscript is wiped and saved like that", await until(async () => (await onDisk()).trim() === "oops"), JSON.stringify((await onDisk()).slice(0, 30)));

  await openHistory();
  await shot("history-dialog");
  const words = await entries().allInnerTexts();
  check("the state before the wipe and the first state are listed", words.length === 2 && words[0].includes("大きく消す前"), JSON.stringify(words));
  check("the lines that are gone are marked", await dialog().locator("mark").count() >= 2);
  await dialog().getByRole("button", { name: "この状態に戻す" }).click();
  check("one press brings the manuscript back, on the screen and on disk", await until(async () => (await onDisk()).includes("add") && (await onDisk()).startsWith(first.trimEnd())) && (await editor().innerText()).includes("漱石の手紙"));
  await shot("history-restored");

  await page.keyboard.press("Control+Z");
  check("Ctrl+Z takes the restore back", await until(async () => (await onDisk()).trim() === "oops"));
  await openHistory();
  check("what the restore replaced is in the list too", (await entries().allInnerTexts()).some((text) => text.includes("前の状態に戻す前")), JSON.stringify(await entries().allInnerTexts()));
  await entries().filter({ hasText: "大きく消す前" }).last().click();
  await until(() => dialog().getByRole("button", { name: "この状態に戻す" }).isEnabled());
  await dialog().getByRole("button", { name: "この状態に戻す" }).click();
  await until(async () => (await onDisk()).includes("add"));

  await row("本稿.md").click({ button: "right" });
  await page.getByText("名前を変更…", { exact: true }).last().click();
  const name = page.locator('.exo-natural [data-panel="workspace"] .exo-natural-naming input');
  await name.waitFor();
  await name.fill("改稿.md");
  await name.press("Enter");
  await until(async () => (await readdir(project)).includes("改稿.md"));
  await page.waitForTimeout(800);
  await app.close();

  await start();
  await row("改稿.md").click();
  await until(async () => (await editor().innerText()).includes("鴎外"));
  await openHistory();
  const later = await entries().allInnerTexts();
  check("after a rename and a restart the states are still there", later.some((text) => text.includes("大きく消す前")) && later.length >= 3, JSON.stringify(later));
  await page.keyboard.press("Escape");
  check("Esc closes it and changes nothing", await dialog().count() === 0 && (await onDisk(path.join(project, "改稿.md"))).includes("add"));
  const renamed = path.join(project, "改稿.md");
  const type = async (text) => { await editor().click(); await page.keyboard.press("Control+End"); await page.keyboard.type(text); };
  const steps = async (name, times) => {
    for (let index = 0; index < times; index += 1) await page.locator(`.exo-natural-${name}`).click({ timeout: 2000 }).catch(() => undefined);
  };
  await type("KEPT");
  await until(async () => (await onDisk(renamed)).includes("KEPT"));
  await page.waitForTimeout(700);
  await page.keyboard.type("UNDONE");
  await until(async () => (await onDisk(renamed)).includes("UNDONE"));
  await steps("undo", 1);
  await until(async () => !(await onDisk(renamed)).includes("UNDONE"));

  await row("別稿.md").click();
  await until(async () => (await editor().innerText()).includes("別の本文"));
  await steps("undo", 1);
  await page.waitForTimeout(300);
  check("undo in another document does not touch it with these steps", (await editor().innerText()).includes("別の本文") && !(await editor().innerText()).includes("鴎外"));
  await row("改稿.md").click();
  await until(async () => (await editor().innerText()).includes("KEPT"));
  await steps("redo", 1);
  check("after a change of tab, redo still works", await until(async () => (await onDisk(renamed)).includes("KEPTUNDONE")));
  await steps("undo", 1);
  await until(async () => !(await onDisk(renamed)).includes("UNDONE"));
  await app.close();

  await start();
  await row("改稿.md").click();
  await until(async () => (await editor().innerText()).includes("KEPT"));
  await page.waitForTimeout(500);
  await steps("redo", 1);
  check("after a restart, redo still works", await until(async () => (await onDisk(renamed)).includes("KEPTUNDONE")));
  await steps("undo", 2);
  check("after a restart, undo still works, step by step", await until(async () => !(await onDisk(renamed)).includes("KEPT")) && (await onDisk(renamed)).includes("add"));
  await app.close();

  await writeFile(renamed, (await onDisk(renamed)).replace("add", "added elsewhere"), "utf8");
  await start();
  await row("改稿.md").click();
  await until(async () => (await editor().innerText()).includes("added elsewhere"));
  await page.waitForTimeout(500);
  check("a file changed by another program is shown as it is on disk", (await editor().innerText()).includes("added elsewhere"));
  await steps("undo", 1);
  check("and the change is one more undo step", await until(async () => (await onDisk(renamed)).includes("add") && !(await onDisk(renamed)).includes("elsewhere")));

  await type("a branch that is long enough to miss");
  await until(async () => (await onDisk(renamed)).includes("enough to miss"));
  await steps("undo", 1);
  await until(async () => !(await onDisk(renamed)).includes("enough to miss"));
  await type("other");
  await until(async () => (await onDisk(renamed)).includes("other"));
  await openHistory();
  await shot("history-branch");
  const branch = entries().filter({ hasText: "取り消して書き直す前" }).first();
  await branch.click();
  check("the end of the abandoned branch is in the list", await until(async () => (await dialog().locator(".document-history-preview").innerText()).includes("enough to miss")));
  await page.keyboard.press("Escape");
  const inside = await readdir(project, { recursive: true });
  check("nothing but the manuscript was written into the Project", !inside.some((entry) => entry.includes(".git") || entry.includes(".gz")), inside.join(" "));
  check("no error in the window", errors.length === 0, errors.join(" / "));
} catch (error) {
  await shot("history-failure").catch(() => undefined);
  check("the smoke ran to its end", false, String(error).slice(0, 400));
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.stdout.write(failed === 0 ? "document history smoke: PASS\n" : `document history smoke: ${failed} FAILED\n`);
process.exitCode = failed === 0 ? 0 : 1;
