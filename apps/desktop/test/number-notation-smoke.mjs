// NUM-01, NUM-02, NUM-04, NUM-05, NUM-06: the review, the dictionary, the era menu and the widths on the real screen.
// Real Electron smoke for 0.2.18: number notation — 漢数字⇔算用数字 one by one (dictionary, ask), 漢数字の書き方,
// 半角・全角 (n = 2), 和暦⇔西暦 from the context menu (one place), and the dictionary editor.
// Usage: npm run build && node test/number-notation-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

async function launch(root, fixture, env = {}) {
  const profile = path.join(root, `profile-${path.basename(fixture, ".md")}`);
  const childEnv = { ...process.env, ...env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").length > 10, undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");
  return { app, page };
}

const FIXTURE = "# 数字\n\n第一章で一般に言われる話。一番よい案と一番目の案。三人が来た。\n\nそれは昭和20年のこと。1989年に改元。\n\nＡ案とＫａｎｔを読む。二九八〇円。\n";
const root = await mkdtemp(path.join(tmpdir(), "maginalia-number-notation-smoke-"));
let app;
try {
  const fixture = path.join(root, "数字.md");
  await writeFile(fixture, FIXTURE, "utf8");
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(fixture, "utf8"); };
  const paletteRun = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    return text;
  };
  const undo = async (times = 1) => { for (let i = 0; i < times; i += 1) { await page.locator(".maginalia-cm6 .cm-content").first().focus(); await page.keyboard.press("Control+Z"); await page.waitForTimeout(150); } await page.keyboard.press("Control+Home"); };
  const review = page.locator("dialog.notation-review");
  const start = async () => { await page.locator("dialog.notation-dialog .notation-start").click(); await page.waitForTimeout(250); };
  const target = async () => review.locator(".notation-target").innerText();

  // 1. 漢数字 → 算用数字, one by one.
  const hit = await paletteRun("漢数字を算用数字");
  check("palette finds 漢数字を算用数字にする", hit.includes("漢数字を算用数字にする"), JSON.stringify(hit.slice(0, 120)));
  await start();
  await review.waitFor({ timeout: 10_000 });
  let progress = await review.locator(".notation-progress").innerText();
  check("the review starts at 1 / 5 (一般 is excluded by the built-in dictionary)", progress.startsWith("1 / 5"), progress);
  const context1 = await review.locator(".notation-context").innerText();
  check("the first place is 一 of 第一章", context1.includes("第") && await target() === "一" && context1.includes("章"), context1);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "number-review.png") });
  await review.locator(".notation-replace").first().click();
  await page.waitForTimeout(250);
  const note = await review.locator(".notation-note").innerText().catch(() => "");
  const focusKeep = await page.evaluate(() => document.activeElement?.classList.contains("notation-keep") === true);
  check("一番よい is asked about, with そのまま focused", note.includes("一番") && focusKeep, note);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "number-ask.png") });
  await review.locator(".notation-keep").click();
  await page.waitForTimeout(250);
  check("一番目 comes next as an ordinary place", (await review.locator(".notation-context").innerText()).includes("番目"));
  await review.locator(".notation-replace").first().click();
  await page.waitForTimeout(250);
  await review.locator(".notation-exclude-word").fill("三人");
  await review.locator(".notation-exclude-add").click();
  await page.waitForTimeout(250);
  check("二九八〇 is the last place", await target() === "二九八〇");
  await review.locator(".notation-cancel").click();
  await page.waitForTimeout(250);
  const summary = await review.locator(".notation-summary").innerText();
  check("the summary counts the answers", summary.includes("途中でやめました") && summary.includes("置き換え 2 件") && summary.includes("そのまま 1 件") && summary.includes("辞書で除外 2 件"), summary);
  await review.locator(".notation-close").click();
  await page.waitForTimeout(250);
  let saved = await save();
  check("only the confirmed places changed", saved.includes("第1章で一般に言われる話。一番よい案と1番目の案。三人が来た。") && saved.includes("二九八〇円"), JSON.stringify(saved.split("\n")[2]));
  const dictionary = await page.evaluate(() => localStorage.getItem("maginalia.numberNotation.dictionary.v1"));
  check("the word went into the user's exclusion dictionary", (dictionary ?? "").includes("三人"), String(dictionary));
  await undo(1);
  saved = await save();
  check("one undo steps back one place", saved.includes("第1章") && saved.includes("一番目の案"), JSON.stringify(saved.split("\n")[2]));
  await undo(1);
  saved = await save();
  check("a second undo restores the manuscript", saved === FIXTURE, JSON.stringify(saved.split("\n")[2]));

  // 2. 漢数字の書き方 → 命数, with the bulk button.
  const unifyHit = await paletteRun("書き方を揃える");
  check("palette finds 漢数字の書き方を揃える first", unifyHit.trimStart().startsWith("漢数字の書き方を揃える"), JSON.stringify(unifyHit.slice(0, 80)));
  await page.locator('dialog.notation-dialog input[value="named"]').check();
  await start();
  await review.waitFor({ timeout: 10_000 });
  if (process.env.SMOKE_DEBUG) process.stdout.write(`REVIEW ${await review.innerText()}\n`);
  await review.locator(".notation-bulk").click();
  await page.waitForTimeout(300);
  await review.locator(".notation-close").click();
  saved = await save();
  check("二九八〇 becomes 二千九百八十", saved.includes("二千九百八十円"), JSON.stringify(saved.split("\n")[6]));
  await undo(1);

  // 3. 半角・全角: n 字まで全角 (n = 2).
  const widthHit = await paletteRun("半角・全角");
  check("palette finds 英数字の半角・全角を揃える first", widthHit.trimStart().startsWith("英数字の半角・全角を揃える"), JSON.stringify(widthHit.slice(0, 80)));
  await page.locator('dialog.notation-dialog input[value="full-up-to-n"]').check();
  const n = await page.locator("dialog.notation-dialog .notation-number").inputValue();
  check("n defaults to 2", n === "2", n);
  await start();
  await review.waitFor({ timeout: 10_000 });
  await review.locator(".notation-bulk").click();
  await page.waitForTimeout(300);
  await review.locator(".notation-close").click();
  saved = await save();
  check("short runs become full-width and long ones half-width", saved.includes("昭和２０年") && saved.includes("Ａ案とKantを読む") && saved.includes("1989年"), JSON.stringify(saved.split("\n").slice(4, 7)));
  await undo(2);
  saved = await save();
  check("undo restores the widths", saved === FIXTURE);

  // 4. 和暦 → 西暦 from the context menu, this one place only.
  const eraLine = page.locator(".cm-line", { hasText: "昭和20年" });
  await eraLine.click({ position: { x: 2, y: 6 } });
  await page.keyboard.press("Home");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
  await eraLine.click({ button: "right", position: { x: 40, y: 6 } }).catch(() => undefined);
  await page.waitForTimeout(300);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  const hasEra = menuText.includes("和暦・西暦を換算");
  if (hasEra) await page.locator(".workbench-context-menu").getByText("和暦・西暦を換算").click();
  else await page.keyboard.press("Escape");
  const eraOptions = await page.locator("dialog.notation-dialog .notation-era-option").allInnerTexts().catch(() => []);
  check("the context menu offers the conversion with three forms", hasEra && JSON.stringify(eraOptions) === JSON.stringify(["1945年", "1945年（昭和20年）", "昭和20年（1945年）"]), JSON.stringify({ menu: menuText.slice(0, 200), eraOptions }));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "number-era.png") });
  if (eraOptions.length > 1) await page.locator("dialog.notation-dialog .notation-era-option").nth(1).click();
  await page.waitForTimeout(300);
  saved = await save();
  check("only that place is converted", saved.includes("それは1945年（昭和20年）のこと。1989年に改元。"), JSON.stringify(saved.split("\n")[4]));
  await undo(1);
  // 1989 is a boundary year: both eras are offered.
  const western = page.locator(".cm-line", { hasText: "1989年" });
  await western.click({ position: { x: 2, y: 6 } });
  await page.keyboard.press("Home");
  for (let i = 0; i < 14; i += 1) await page.keyboard.press("ArrowRight");
  await paletteRun("和暦・西暦を換算");
  const westernOptions = await page.locator("dialog.notation-dialog .notation-era-option").allInnerTexts().catch(() => []);
  const westernNote = await page.locator("dialog.notation-dialog .notation-note").innerText().catch(() => "");
  check("1989年 offers 平成元年 and 昭和64年 with a note", westernOptions.includes("平成元年") && westernOptions.includes("昭和64年") && westernNote.includes("改元"), JSON.stringify(westernOptions));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check("Escape leaves the manuscript as it was", await save() === FIXTURE);

  // 5. Dictionary editor.
  await paletteRun("除外辞書");
  const exclude = page.locator('dialog.notation-dialog textarea[data-key="exclude"]');
  await exclude.waitFor({ timeout: 5_000 });
  check("the dictionary editor shows the user's words", (await exclude.inputValue()).includes("三人"));
  await exclude.fill("三人\n昭和");
  await page.locator("dialog.notation-dialog .notation-save").click();
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => localStorage.getItem("maginalia.numberNotation.dictionary.v1"));
  check("saving keeps one word per line", (after ?? "").includes("昭和"), String(after));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-number-notation-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_NUMBER_NOTATION_SMOKE_OK" : "MAGINALIA_NUMBER_NOTATION_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
