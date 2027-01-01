// SYN-08, SYN-09, SYN-10, SYN-11, SYN-12: numbers, the body, 傍点 and the print view on the real screen.
// Real Electron smoke for #174: note numbers in the editor, the body prepared for `[^1]` (command and typing),
// 傍点, and the same notes in the print view.
// Usage: npm run build && node test/notes-smoke.mjs [--shots <dir>]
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

const FIXTURE = "# 一章\n\n最初の文^[はじめの注]。\n\n二番目の文。\n\n三番目の文^[おわりの注]。\n\n# 二章\n\n末尾の段落\n";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-notes-smoke-"));
const fixture = path.join(root, "注.md");
let app;
try {
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  await writeFile(fixture, FIXTURE, "utf8");
  const profile = path.join(root, "profile");
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1400, 950); w.center(); });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("末尾の段落"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(700); return readFile(fixture, "utf8"); };
  const chips = () => page.evaluate(() => [...document.querySelectorAll(".cm-mg-note-call")].map((element) => element.textContent));
  const palette = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(title);
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
  };
  const lineStart = async (text) => { await page.locator(".cm-line", { hasText: text }).first().click({ position: { x: 60, y: 8 } }); await page.keyboard.press("Home"); };
  const right = async (count, key = "ArrowRight") => { for (let index = 0; index < count; index += 1) await page.keyboard.press(key); };
  const away = async () => { await page.keyboard.press("Control+End"); await page.waitForTimeout(200); };

  await away();
  check("inline notes show their number", JSON.stringify(await chips()) === JSON.stringify(["注1", "注2"]), JSON.stringify(await chips()));

  // The command: number at the caret, caret in the body before the next heading.
  await lineStart("二番目の文");
  await right(5);
  await palette("注番号を入れて本文を書く");
  await page.keyboard.insertText("あいだの注");
  let saved = await save();
  check("the command writes [^1] and its body before the next heading", saved.includes("二番目の文[^1]。") && saved.includes("おわりの注]。\n\n[^1]: あいだの注\n\n# 二章"), JSON.stringify(saved));
  await away();
  check("numbers follow the reading order across both kinds", JSON.stringify(await chips()) === JSON.stringify(["注1", "注2", "注3", "注2"]), JSON.stringify(await chips()));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "notes-editor.png") });

  // Typing `[^2]` by hand prepares the body, and one undo takes only the body away.
  await lineStart("末尾の段落");
  await right(5);
  await page.keyboard.type("[^2]");
  await page.waitForTimeout(300);
  await page.keyboard.type("x");
  saved = await save();
  check("typing [^2] prepares its body and leaves the caret in the sentence", saved.endsWith("末尾の段落[^2]x\n\n[^2]: \n"), JSON.stringify(saved.slice(-40)));
  await page.keyboard.press("Control+Home");
  await page.waitForTimeout(200);
  check("an unwritten body says so", (await chips()).includes("[^2] の本文がまだありません"), JSON.stringify(await chips()));
  await page.keyboard.press("Control+Z");
  await page.keyboard.press("Control+Z");
  saved = await save();
  check("undo removes the prepared body and keeps the typed number", saved.includes("末尾の段落[^2]") && !saved.includes("[^2]:"), JSON.stringify(saved.slice(-40)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);

  // 傍点 from the palette and off again from the context menu.
  await lineStart("二番目の文");
  await right(3, "Shift+ArrowRight");
  await palette("傍点を付ける・外す");
  saved = await save();
  check("傍点 wraps the selection", saved.includes("《《二番目》》の文"), JSON.stringify(saved.split("\n")[4]));
  await away();
  const dots = await page.evaluate(() => { const element = document.querySelector(".cm-mg-bouten"); return element === null ? null : { text: element.textContent, line: element.closest(".cm-line").textContent, style: getComputedStyle(element).textEmphasisStyle }; });
  check("the editor draws 傍点 and hides the marks", dots?.text === "二番目" && !dots.line.includes("《") && dots.style.includes("dot"), JSON.stringify(dots));

  await palette("印刷ビュー");
  await page.waitForFunction(() => /\d+ ページ/u.test(document.querySelector("#export-preview .export-preview-status")?.textContent ?? ""), undefined, { timeout: 60_000 }).catch(() => undefined);
  const frame = page.frameLocator("#export-preview iframe.export-preview-frame");
  await page.waitForTimeout(500);
  const text = await frame.locator("body").innerText();
  check("the print view sets the numbered note as a note", text.includes("あいだの注") && !text.includes("[^1]"), JSON.stringify(text.slice(0, 300)));
  const entries = () => frame.locator(".note-item").evaluateAll((items) => [...new Set(items.map((item) => item.textContent))]);
  const headings = () => frame.locator("h1, h2, h3").evaluateAll((items) => items.map((item) => item.textContent).filter((title, index, all) => all.indexOf(title) === index || title === "注"));
  check("the notes stand together under an automatic heading", JSON.stringify(await entries()) === JSON.stringify(["注1はじめの注", "注2あいだの注", "注3おわりの注"]) && (await headings()).at(-1) === "注", JSON.stringify([await entries(), await headings()]));
  check("the print view sets 傍点", !text.includes("《《") && await frame.locator("em.bouten").count() > 0);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "notes-print.png") });

  // 注の書式設定: notes per section, then the page placement, which brings the footnotes back.
  const place = page.locator('select[data-setting-id="maginalia.export.note-placement"]');
  const level = page.locator('select[data-setting-id="maginalia.export.note-section-level"]');
  const printWith = async (placement, sectionLevel) => {
    await palette("設定");
    await place.waitFor({ timeout: 10_000 });
    await place.selectOption(placement);
    if (sectionLevel !== undefined) await level.selectOption(sectionLevel);
    await level.scrollIntoViewIfNeeded();
    if (placement === "section") {
      check("the settings offer the three places and the heading levels", (await place.locator("option").allTextContents()).join() === "文書の最後にまとめる,セクションごとにまとめる,ページの下（脚注）"
        && (await level.locator("option").allTextContents())[1] === "見出し2ごと");
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "notes-settings.png") });
    }
    await palette("設定を閉じる");
    if (await page.locator("#export-preview iframe.export-preview-frame").count() === 0 || !await page.locator("#export-preview").isVisible()) await palette("印刷ビュー");
    await frame.locator("h1").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2_500);
  };
  await printWith("section", "1");
  check("every section can have its own notes", (await headings()).join() === "一章,注,二章", JSON.stringify(await headings()));
  await printWith("page");
  check("the page placement sets footnotes and no section", (await headings()).join() === "一章,二章" && await frame.locator(".note-item").count() === 0
    && (await frame.locator("body").innerText()).includes("あいだの注"), JSON.stringify(await headings()));
} catch (error) {
  check("smoke ran to the end", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
