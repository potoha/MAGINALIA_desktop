// Real Electron smoke for the history tree panel (#74): every step stands in the list, going back and writing on makes a
// branch that opens under ▶, a press moves the manuscript there, and the tree is the same after a restart.
// Requirements: DHI-11, DHI-12.
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/history-tree-smoke.mjs
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-history-tree-"));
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
const panel = () => page.locator('.exo-natural [data-panel="historyTree"]');
const rows = () => panel().locator(".exo-natural-row");
const words = async () => (await rows().allInnerTexts()).map((text) => text.split("\n")[0].trim());
const tab = () => page.locator('.exo-natural [data-tab-panel="historyTree"]').first();
/** One step of its own: the editor joins what is typed without a pause. */
async function write(text) {
  await page.keyboard.type(text);
  await page.waitForTimeout(900);
}
async function open() {
  await row("本稿.md").click();
  await until(async () => (await editor().innerText()).includes("鴎外"));
  await tab().click();
  await panel().waitFor();
}

try {
  await start();
  await open();
  await shot("history-tree-empty");
  check("an unchanged document has only its beginning", JSON.stringify(await words()) === '["● はじめの状態"]', JSON.stringify(await words()));

  await editor().click();
  await page.keyboard.press("Control+End");
  await write("alpha.");
  await write("bravo.");
  check("each step is a row, the newest on top", JSON.stringify(await words()) === '["● 「bravo.」を追加","「alpha.」を追加","はじめの状態"]', JSON.stringify(await words()));

  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(600);
  check("undo only moves in the tree", JSON.stringify(await words()) === '["「bravo.」を追加","● 「alpha.」を追加","はじめの状態"]', JSON.stringify(await words()));
  await write("charlie.");
  check("writing on after undo keeps the other line, folded", JSON.stringify(await words()) === '["● 「charlie.」を追加","▶ 別の分岐（1 手）","「alpha.」を追加","はじめの状態"]', JSON.stringify(await words()));
  await rows().filter({ hasText: "別の分岐" }).click();
  await page.waitForTimeout(400);
  check("▶ opens it", (await words())[1] === "▼ 別の分岐（1 手）" && (await words())[2] === "「bravo.」を追加", JSON.stringify(await words()));
  await shot("history-tree-branch");

  await rows().filter({ hasText: "bravo." }).click();
  check("a press puts the manuscript in that state", await until(async () => (await onDisk()).endsWith("alpha.bravo.")), JSON.stringify((await onDisk()).slice(-30)));
  await page.waitForTimeout(400);
  check("and that line is the straight one now", (await words())[0] === "● 「bravo.」を追加" && (await words())[1] === "▶ 別の分岐（1 手）", JSON.stringify(await words()));
  await page.keyboard.press("Control+Z");
  check("Ctrl+Z takes the move back", await until(async () => (await onDisk()).endsWith("alpha.charlie.")), JSON.stringify((await onDisk()).slice(-30)));
  await page.waitForTimeout(600);
  check("without adding a step", (await words()).filter((text) => text.includes("追加")).length === 3 && (await words())[0] === "● 「charlie.」を追加", JSON.stringify(await words()));

  await app.close();
  await start();
  await open();
  await page.waitForTimeout(800);
  check("the tree is there after a restart", (await words())[0] === "● 「charlie.」を追加" && (await words()).includes("▶ 別の分岐（1 手）"), JSON.stringify(await words()));
  await rows().filter({ hasText: "はじめの状態" }).click();
  check("and every state can still be reached", await until(async () => (await onDisk()) === first), JSON.stringify((await onDisk()).slice(-30)));
  await shot("history-tree-restart");
  check("no .git in the Project", !(await readdir(project)).includes(".git"));
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the smoke ran to its end", false, String(error));
  await shot("history-tree-failure");
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.stdout.write(failed === 0 ? "history tree smoke: PASS\n" : `history tree smoke: ${failed} FAILED\n`);
process.exit(failed === 0 ? 0 : 1);
