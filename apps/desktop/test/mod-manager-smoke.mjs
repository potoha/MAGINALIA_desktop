// MOD-01, MOD-02, MOD-03, MOD-04, MOD-05, MOD-06, MOD-07, MOD-08: the manager and the example MOD on the real app.
// Real Electron smoke for 0.2.17 MOD loader and manager: install the example MOD from a folder (warning
// confirmed), run its palette command on the selection, export through its hooks, turn it off (survives a
// restart, the command and the hooks stop), remove it to the trash, and install it again from a ZIP.
// The OS dialogs and the trash are stubbed in main; everything else is the real app and the real utility process.
// Usage: npm run build && node test/mod-manager-smoke.mjs [--json <file>] [--keep]
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, repositoryRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();
const { zipSync } = require("fflate");

const MOD_ID = "dev.maginalia.example-hooks";
const MAIN = "# 本稿\n\n詩の一節〔MOD例〕です。\n";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-mod-manager-smoke-"));
let app;
try {
  const exampleSource = path.join(root, "見本 MOD");
  await cp(path.join(repositoryRoot, "mods", MOD_ID), exampleSource, { recursive: true });
  const zipPath = path.join(root, "example.zip");
  const zipEntries = {};
  for (const name of await readdir(exampleSource)) zipEntries[`example-hooks/${name}`] = new Uint8Array(await readFile(path.join(exampleSource, name)));
  await writeFile(zipPath, zipSync(zipEntries));

  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  const manuscript = path.join(projectRoot, "本稿.md");
  await writeFile(manuscript, MAIN, "utf8");
  const exported = path.join(root, "書き出し.md");
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const launch = async () => {
    app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
    const page = await app.firstWindow();
    if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(1500);
    // The next folder/file a chooser returns is set per step; message boxes answer the first button
    // (導入する / ごみ箱へ移す); the trash deletes for real inside this temporary profile only.
    await app.evaluate(({ dialog, shell }, output) => {
      globalThis.__smokeNextPick = null;
      globalThis.__smokeBoxes = [];
      dialog.showOpenDialog = async () => ({ canceled: globalThis.__smokeNextPick === null, filePaths: globalThis.__smokeNextPick === null ? [] : [globalThis.__smokeNextPick] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
      dialog.showMessageBox = async (...args) => {
        const options = args.length > 1 ? args[1] : args[0];
        globalThis.__smokeBoxes.push({ message: options.message, detail: options.detail, buttons: options.buttons });
        return { response: 0 };
      };
      shell.trashItem = async (target) => {
        const fs = process.getBuiltinModule("node:fs/promises");
        globalThis.__smokeTrashed = [...(globalThis.__smokeTrashed ?? []), target];
        await fs.rm(target, { recursive: true, force: true });
      };
    }, exported);
    return page;
  };
  const nextPick = (value) => app.evaluate((_electron, picked) => { globalThis.__smokeNextPick = picked; }, value);
  const boxes = () => app.evaluate(() => globalThis.__smokeBoxes);

  let page = await launch();
  const palette = async (query, { enter = true } = {}) => {
    if (await page.locator("dialog[open]").count() > 0) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    // Windows (2026-12-08): right after a restart the first Ctrl+Shift+P can be lost or toggle a palette that is
    // still open, which timed out here. Close a visible palette first and press again once before giving up.
    const input = page.locator(".command-palette input").first();
    if (await input.isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    if (!(await input.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
      await page.keyboard.press("Control+Shift+P");
      await input.waitFor({ timeout: 10_000 });
    }
    await page.waitForTimeout(200);
    await input.fill(`>${query}`);
    await page.waitForTimeout(400);
    const text = await page.locator(".command-palette").first().innerText();
    if (enter) await page.keyboard.press("Enter");
    else await page.keyboard.press("Escape");
    await page.waitForTimeout(1000);
    return text;
  };
  const exists = async (target) => { try { await readdir(target); return true; } catch { return false; } };
  const modDir = path.join(profile, "mods", MOD_ID);

  const hit = await palette("もっど", { enter: false });
  const installHit = await palette("導入", { enter: false });
  check("the palette finds the MOD commands in Japanese", hit.includes("MOD の一覧と管理") && installHit.includes("MOD を導入する（フォルダから）") && installHit.includes("MOD を導入する（ZIP から）"), JSON.stringify(installHit.slice(0, 160)));

  await nextPick(exampleSource);
  await palette("MOD を導入する（フォルダから）");
  await page.waitForTimeout(1500);
  const installBoxes = await boxes();
  check("installing asks first, with the warning and the declared permissions",
    installBoxes.length === 1 && installBoxes[0].detail.includes("パソコンの中のファイル") && installBoxes[0].detail.includes("開いている文書の選択範囲を書き換える") && installBoxes[0].buttons[0] === "導入する",
    JSON.stringify(installBoxes[0]?.detail?.slice(0, 120)));
  check("the MOD folder is copied into userData/mods/<id>", await exists(modDir));

  await palette("MOD の一覧と管理");
  const manager = page.locator("dialog.mod-manager-dialog");
  await manager.waitFor({ timeout: 5_000 });
  await page.waitForTimeout(500);
  const managerText = await manager.innerText();
  check("the MOD list shows the MOD as 有効 with its permissions", managerText.includes("MOD の作り方の見本") && managerText.includes("状態: 有効") && managerText.includes("書き出すときに引用や本文の形を整える"), JSON.stringify(managerText.slice(0, 200)));
  await page.keyboard.press("Escape");

  await nextPick(projectRoot);
  await palette("Open Project");
  await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 });
  await page.getByText("本稿.md", { exact: true }).first().click();
  const opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("詩の一節"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the Project document opens", opened);

  // Select 「詩の一節」 and run the MOD command.
  await page.locator(".cm-line", { hasText: "詩の一節" }).click();
  await page.keyboard.press("Home");
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowRight");
  await palette("選択範囲を「」で囲む");
  await page.waitForTimeout(800);
  const afterCommand = await page.evaluate(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "");
  check("the MOD command replaced the selection through the editor", afterCommand.includes("「詩の一節」〔MOD例〕"), JSON.stringify(afterCommand.slice(0, 60)));
  const notice = await page.locator(".mod-notice").innerText().catch(() => "");
  check("the MOD's notice is shown", notice.includes("「」で囲みました（1 回目）"), JSON.stringify(notice));
  const stored = JSON.parse(await readFile(path.join(profile, "mod-data", `${MOD_ID}.json`), "utf8").catch(() => "{}"));
  check("the MOD's storage is kept in userData/mod-data, not in its folder", stored.wrapCount === 1, JSON.stringify(stored));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(400);
  const afterUndo = await page.evaluate(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "");
  check("one undo restores the text", afterUndo.includes("詩の一節〔MOD例〕") && !afterUndo.includes("「詩の一節」"), JSON.stringify(afterUndo.slice(0, 60)));

  await palette("Export Markdown");
  let exportedText = "";
  for (let i = 0; i < 40; i += 1) { try { exportedText = await readFile(exported, "utf8"); break; } catch { await page.waitForTimeout(250); } }
  check("export runs the MOD's export.document hook", exportedText.includes("詩の一節（MOD で置き換えました）です。"), JSON.stringify(exportedText));
  const manuscriptText = await readFile(manuscript, "utf8");
  check("the manuscript itself is untouched by the hook", manuscriptText.includes("〔MOD例〕"), JSON.stringify(manuscriptText));

  // Turn it off in the manager.
  await palette("MOD の一覧と管理");
  await manager.waitFor({ timeout: 5_000 });
  await page.waitForTimeout(400);
  await manager.locator(`li[data-mod-id="${MOD_ID}"] button[data-action="toggle"]`).click();
  await page.waitForTimeout(1500);
  const offText = await manager.innerText();
  check("turning it off shows 無効", offText.includes("状態: 無効"), JSON.stringify(offText.slice(0, 200)));
  await page.keyboard.press("Escape");
  const state = JSON.parse(await readFile(path.join(profile, "mods-state.json"), "utf8"));
  check("the off state is saved in userData/mods-state.json", JSON.stringify(state.disabled) === JSON.stringify([MOD_ID]), JSON.stringify(state));

  await app.close();
  page = await launch();
  const offHit = await palette("選択範囲を「」で囲む", { enter: false });
  check("after a restart the MOD stays off and its command is gone", !offHit.includes("選択範囲を「」で囲む（MOD の見本）"), JSON.stringify(offHit.slice(0, 120)));
  await nextPick(projectRoot);
  await palette("Open Project");
  await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 });
  await page.getByText("本稿.md", { exact: true }).first().click();
  await page.waitForTimeout(1500);
  await rm(exported, { force: true });
  await palette("Export Markdown");
  exportedText = "";
  for (let i = 0; i < 40; i += 1) { try { exportedText = await readFile(exported, "utf8"); break; } catch { await page.waitForTimeout(250); } }
  check("with the MOD off, export leaves the text as written", exportedText.includes("詩の一節〔MOD例〕です。"), JSON.stringify(exportedText));

  // Remove (palette picker), then install again from a ZIP.
  await app.evaluate(() => { globalThis.__smokeBoxes = []; });
  await palette("MOD を削除する");
  const prompt = page.locator("dialog.mod-prompt-dialog");
  await prompt.waitFor({ timeout: 5_000 });
  await prompt.locator(`button[data-item-id="${MOD_ID}"]`).click();
  await page.waitForTimeout(1500);
  const removeBoxes = await boxes();
  check("removing asks first and says the folder goes to the trash", removeBoxes.length === 1 && removeBoxes[0].detail.includes("ごみ箱"), JSON.stringify(removeBoxes[0]?.message));
  check("the MOD folder is gone and its off state forgotten", !(await exists(modDir)) && JSON.parse(await readFile(path.join(profile, "mods-state.json"), "utf8")).disabled.length === 0);

  await nextPick(zipPath);
  await palette("MOD を導入する（ZIP から）");
  await page.waitForTimeout(2000);
  const zipHit = await palette("選択範囲を「」で囲む", { enter: false });
  check("installing from a ZIP (one top folder) activates the MOD again", (await exists(modDir)) && zipHit.includes("選択範囲を「」で囲む（MOD の見本）"), JSON.stringify(zipHit.slice(0, 120)));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-mod-manager-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_MOD_MANAGER_SMOKE_OK" : "MAGINALIA_MOD_MANAGER_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
