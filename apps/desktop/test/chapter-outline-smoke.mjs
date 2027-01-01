// Real Electron smoke for chapter numbers and moving by the outline: the numbers are drawn and never written, the
// CHO-01, CHO-02: numbers, the margin handle, dragging and the commands.
// commands number, escape and move, and the margin handle drags a section, a list item and a paragraph.
// Usage: npm run build && node test/chapter-outline-smoke.mjs [--shots <dir>]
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

const FIXTURE = [
  "# 検証用の原稿", "", "## >> はじめに", "", "前置き。", "", "## 一つ目の章", "", "章の本文。", "", "### 一つ目の節", "", "節の本文。", "",
  "## 二つ目の章", "", "- 甲", "  - 甲の子", "- 乙", "", "| 年 | 出来事 |", "|---|---|", "| 1868 | 明治 |", "", "末尾の段落", ""
].join("\n");

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-outline-smoke-"));
const fixture = path.join(root, "章.md");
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
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1300, 900); w.center(); });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("末尾の段落"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");

  const shot = async (name) => { if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }); };
  const saved = async () => { await page.waitForTimeout(100); await page.keyboard.press("Control+S"); await page.waitForTimeout(350); return readFile(fixture, "utf8"); };
  const heading = (text) => page.locator(".maginalia-cm6 .cm-line.cm-md-h", { hasText: text });
  const line = (text) => page.locator(".maginalia-cm6 .cm-line", { hasText: text }).first();
  const headings = () => page.locator(".maginalia-cm6 .cm-line.cm-md-h").allInnerTexts();
  const undo = async () => { await page.keyboard.press("Control+Z"); };
  const run = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    await page.keyboard.type(title);
    await page.waitForTimeout(150);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
  };
  /** Drags the margin handle of the line `source` to the top or bottom half of `target`. */
  const drag = async (source, target, half = "top") => {
    await source.hover();
    const handle = await page.locator(".cm-mg-outline-handle").boundingBox();
    const box = await target.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    const y = half === "top" ? box.y + 2 : box.y + box.height - 1;
    await page.mouse.move(box.x + 40, y, { steps: 6 });
    const drop = await page.locator(".cm-mg-outline-drop").boundingBox();
    check("a line shows where it will land", drop !== null && Math.abs(drop.y - y) < 60 && drop.width > 80, JSON.stringify({ drop, y }));
    await shot("3-dragging");
    await page.mouse.up();
    await page.waitForTimeout(150);
  };

  // ---- numbers
  await line("末尾の段落").click();
  await page.waitForTimeout(200);
  const drawn = (await headings()).map((text) => text.replace(/\u3000/g, " ").trim());
  check("the chapter numbers are drawn", JSON.stringify(drawn) === JSON.stringify(["検証用の原稿", "はじめに", "1 一つ目の章", "1-1 一つ目の節", "2 二つ目の章"]), JSON.stringify(drawn));
  check("the file is not changed by the numbers", (await saved()) === FIXTURE);
  await shot("1-numbers");
  await run("章番号の区切りを替える");
  check("the separator changes", (await headings()).some((text) => text.startsWith("1,1")), JSON.stringify(await headings()));
  await run("章番号の区切りを替える");
  await run("章番号の区切りを替える");
  await heading("一つ目の節").click();
  await run("この見出しに章番号を付けない");
  check(">> is put on the heading", (await saved()).includes("### >> 一つ目の節"), await saved());
  await run("この見出しに章番号を付けない");
  check(">> comes off again", (await saved()) === FIXTURE);
  await run("章番号を付ける・外す");
  check("the numbers can be turned off", !(await headings()).some((text) => /^\d/.test(text)), JSON.stringify(await headings()));
  await run("章番号を付ける・外す");

  // ---- the handle
  await heading("一つ目の章").hover();
  check("the handle shows beside a heading", await page.locator(".cm-mg-outline-handle").isVisible());
  await page.locator(".cm-mg-outline-handle").click();
  const selected = await page.evaluate(() => getSelection().toString());
  check("a press selects the chapter with its section", selected.includes("章の本文。") && selected.includes("節の本文。") && !selected.includes("二つ目の章"), selected);
  await shot("2-selected");

  await drag(heading("二つ目の章"), heading("一つ目の章"));
  let text = await saved();
  check("a chapter is dragged before another, with all under it", text.indexOf("## 二つ目の章") < text.indexOf("## 一つ目の章") && text.indexOf("| 1868 | 明治 |") < text.indexOf("## 一つ目の章") && text.indexOf("末尾の段落") < text.indexOf("## 一つ目の章"), text);
  check("the table stays whole", text.includes("| 年 | 出来事 |\n|---|---|\n| 1868 | 明治 |\n"), text);
  check("the numbers follow the new order", (await headings()).some((item) => item.replace(/\u3000/g, " ").includes("1 二つ目の章")), JSON.stringify(await headings()));
  await shot("4-moved");
  await undo();
  check("one undo puts it back", (await saved()) === FIXTURE, await saved());

  await drag(line("甲"), line("乙"), "bottom");
  text = await saved();
  check("a list item is dragged with its child", text.includes("- 乙\n- 甲\n  - 甲の子\n"), text);
  await undo();
  await drag(line("末尾の段落"), line("前置き。"));
  text = await saved();
  check("a paragraph is dragged", text.indexOf("末尾の段落") < text.indexOf("前置き。"), text);
  await undo();

  // ---- the commands (tables move with their section)
  await heading("二つ目の章").click();
  await run("このまとまりを上へ移す");
  text = await saved();
  check("the command moves a chapter with its table", text.indexOf("## 二つ目の章") < text.indexOf("## 一つ目の章") && text.includes("| 年 | 出来事 |\n|---|---|\n| 1868 | 明治 |\n"), text);
  await run("このまとまりを下へ移す");
  check("and back down", (await saved()) === FIXTURE, await saved());
} catch (error) {
  check("the smoke runs to its end", false, String(error?.stack ?? error));
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true });
}
const failed = results.filter((result) => !result.ok).length;
process.stdout.write(`${results.length - failed}/${results.length} passed\n`);
process.exit(failed === 0 ? 0 : 1);
