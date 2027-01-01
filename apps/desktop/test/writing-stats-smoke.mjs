// STA-01, STA-02, STA-04, STA-05, STA-06, STA-07, STA-08, STA-09, STA-10
// Real Electron smoke for 0.2.14 「執筆の記録」 (#76): type ASCII and an IME composition in a Project document,
// delete one character, undo, export; the record counts typed 5 / deleted 1 / exported 1 (undo and the IME preedit
// are not counted), nothing while off, survives a restart, and can be cleared. The manuscript is never touched.
// Usage: npm run build && node test/writing-stats-smoke.mjs [--json <file>] [--keep]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;




const MAIN = "# 本稿\n\n本文の段落。\n";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-writing-stats-smoke-"));
let app;
try {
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
    await app.evaluate(({ dialog }, [folder, output]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
    }, [projectRoot, exported]);
    return page;
  };
  let page = await launch();
  const palette = async (query) => {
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
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    return text;
  };
  const today = async () => {
    await palette("執筆の記録を見る");
    const dialog = page.locator("dialog.writing-stats-dialog");
    await dialog.waitFor({ timeout: 5_000 });
    await dialog.getByRole("tab", { name: "表" }).click();
    const cells = await dialog.locator('tr[data-period="今日"] td').allInnerTexts();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    return cells.map((cell) => Number(cell.replace(/,/gu, "")));
  };
  const openManuscript = async () => {
    await palette("Open Project");
    await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 });
    await page.getByText("本稿.md", { exact: true }).first().click();
    return page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("本文の段落"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  };
  check("the Project and the manuscript open", await openManuscript());
  const hit = await palette("記録");
  check("palette finds 執筆の記録を見る", hit.includes("執筆の記録を見る"), JSON.stringify(hit.slice(0, 80)));
  check("a fresh record is empty", JSON.stringify(await today()) === JSON.stringify([0, 0, 0, 0, 0, 0]));

  await page.locator(".cm-line", { hasText: "本文の段落" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("abc");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "しんぶん", selectionStart: 4, selectionEnd: 4 });
  await page.waitForTimeout(100);
  await cdp.send("Input.imeSetComposition", { text: "新聞", selectionStart: 2, selectionEnd: 2 });
  await page.waitForTimeout(100);
  await cdp.send("Input.insertText", { text: "新聞" });
  await page.waitForTimeout(200);
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(200);
  let counts = await today();
  check("typing counts characters once; an IME composition counts only its result; Backspace counts as deleted", counts[0] === 5 && counts[1] === 1, JSON.stringify(counts));
  await page.locator(".cm-line", { hasText: "本文の段落" }).click();
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(300);
  counts = await today();
  check("undo is not counted as writing or deleting", counts[0] === 5 && counts[1] === 1, JSON.stringify(counts));
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(600);
  await palette("Export Markdown");
  for (let i = 0; i < 40; i += 1) { try { await readFile(exported, "utf8"); break; } catch { await page.waitForTimeout(250); } }
  await page.waitForTimeout(400);
  counts = await today();
  check("a successful export is counted", counts[3] === 1, JSON.stringify(counts));
  const notice = page.locator(".writing-stats-notice");
  await palette("称号を見る");
  const view = page.locator("dialog.writing-stats-dialog");
  await view.waitFor({ timeout: 5_000 });
  const firstExport = view.locator('li[data-id="exported-1"]');
  check("称号を見る opens the titles, with the rule and the day of a reached one", await firstExport.getAttribute("data-reached") === "true" && /はじめて書き出した[\s\S]*\d+年\d+月\d+日/u.test(await firstExport.innerText()), JSON.stringify(await firstExport.innerText()));
  const covered = view.locator('li[data-id="hidden-return"]');
  const before = await covered.innerText();
  await covered.getByRole("button", { name: "条件を見る" }).click();
  check("a hidden title shows its rule when asked", !before.includes("おかえりなさい") && (await covered.innerText()).includes("14 日以上"), JSON.stringify(before));
  await firstExport.getByRole("button", { name: /掲げる/u }).click();
  check("a reached title can be displayed", (await view.locator(".writing-stats-showcase").innerText()).includes("はじめての書き出し"));
  await view.getByRole("tab", { name: "概要" }).click();
  check("the overview has the figures and the calendar", (await view.innerText()).includes("手で書いた字数") && await view.locator(".writing-stats-calendar .writing-stats-day").count() > 360);
  await page.keyboard.press("ArrowRight");
  check("the arrow keys move between the views", await view.getByRole("tab", { name: "グラフ" }).getAttribute("aria-selected") === "true" && await view.locator(".writing-stats-slot").count() === 30 + 24);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // Pasting 1,000 characters reaches 「はじめの千字」; the notice comes without taking the caret.
  await page.locator(".cm-line", { hasText: "本文の段落" }).click();
  await page.keyboard.press("End");
  await app.evaluate(({ clipboard }) => clipboard.writeText("あ".repeat(1000)));
  await page.keyboard.press("Control+V");
  await notice.waitFor({ timeout: 8_000 });
  const noticeText = await notice.innerText();
  check("reaching a title shows a notice and the caret stays in the manuscript", noticeText.includes("はじめの千字") && await page.evaluate(() => document.activeElement?.classList.contains("cm-content") ?? false), JSON.stringify(noticeText));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "notice.png") });
  await notice.waitFor({ state: "detached", timeout: 10_000 });
  counts = await today();
  check("pasted text is counted apart", counts[0] === 1005 && counts[4] === 1000 && counts[5] === 5, JSON.stringify(counts));
  await page.locator(".cm-line", { hasText: "本文の段落" }).click();
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(300);

  await palette("執筆の記録をオン・オフ");
  await page.locator(".cm-line", { hasText: "本文の段落" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("xyz");
  counts = await today();
  check("nothing is recorded while recording is off", counts[0] === 1005, JSON.stringify(counts));
  await palette("執筆の記録をオン・オフ");
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(600);

  await app.close();
  page = await launch();
  counts = await today();
  check("the record survives a restart", counts[0] === 1005 && counts[1] === 1 && counts[3] === 1, JSON.stringify(counts));
  await palette("称号を見る");
  check("the displayed title survives a restart", (await page.locator(".writing-stats-showcase").innerText()).includes("はじめての書き出し"));
  await page.keyboard.press("Escape");
  await palette("執筆の記録を消す");
  const confirm = page.locator("dialog.writing-stats-confirm");
  await confirm.waitFor({ timeout: 15_000 });
  await confirm.locator(".writing-stats-clear-yes").click();
  await page.waitForTimeout(300);
  check("clearing empties the record", JSON.stringify(await today()) === JSON.stringify([0, 0, 0, 0, 0, 0]));
  const text = await readFile(manuscript, "utf8");
  check("the manuscript keeps exactly what the editor saved (the record never touches it)", text === "# 本稿\n\n本文の段落。xyz\n", JSON.stringify(text));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-writing-stats-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_WRITING_STATS_SMOKE_OK" : "MAGINALIA_WRITING_STATS_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
