// IUI-01, IUI-02, IUI-03, IUI-04, IUI-05: toolbar, ruby, notes, context menu and palette on the real screen.
// Real Electron smoke for the 0.2.8 insertion UI (#160, INS-01..05): grouped Japanese toolbar with arrow-key
// navigation, ruby through the dialog (IME composition in the reading field), notes from the toolbar, context
// menu and palette, Japanese palette keywords for core commands.
// Usage: npm run build && node test/insertion-ui-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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
const FIXTURE = "# 挿入の確認\n\n漢字を読む。補足の説明。\n\n末尾の段落\n";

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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-insertion-ui-smoke-"));
let app;
try {
  const fixture = path.join(root, "挿入.md");
  await writeFile(fixture, FIXTURE, "utf8");
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(fixture, "utf8"); };
  const paletteSearch = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(200);
    return page.locator(".command-palette").first().innerText();
  };
  const line = page.locator(".cm-line", { hasText: "漢字を読む" });
  const selectFromLineStart = async (skip, length) => {
    await line.click({ position: { x: 2, y: 6 } });
    for (let index = 0; index < skip; index += 1) await page.keyboard.press("ArrowRight");
    for (let index = 0; index < length; index += 1) await page.keyboard.press("Shift+ArrowRight");
  };

  // Toolbar: groups with Japanese names, one Tab stop, arrows move.
  const toolbar = page.locator("#editor-utility-bar");
  check("toolbar is an accessible toolbar named in Japanese", await toolbar.getAttribute("role") === "toolbar" && await toolbar.getAttribute("aria-label") === "書式と挿入");
  const groups = await page.evaluate(() => [...document.querySelectorAll("#editor-utility-bar [role=group]")].map((group) => group.getAttribute("aria-label")));
  check("toolbar groups carry Japanese names", ["履歴", "段落", "執筆の記法", "挿入"].every((name) => groups.includes(name)), JSON.stringify(groups));
  const labels = await page.evaluate(() => [...document.querySelectorAll("#editor-utility-bar button")].map((button) => button.textContent));
  check("toolbar shows ルビ and 注 and Japanese core labels", labels.includes("ルビ") && labels.includes("注") && labels.includes("表") && !labels.includes("Table"), JSON.stringify(labels));
  const tabStops = await page.evaluate(() => [...document.querySelectorAll("#editor-utility-bar button")].filter((button) => button.tabIndex === 0).length);
  check("toolbar has a single Tab stop", tabStops === 1, String(tabStops));
  await page.locator("#editor-utility-bar button").first().focus();
  await page.keyboard.press("ArrowRight");
  const second = await page.evaluate(() => document.activeElement?.textContent);
  check("ArrowRight moves to the next toolbar command", second === labels[1], JSON.stringify(second));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "insertion-toolbar.png") });

  // Ruby from the toolbar on a selection, reading typed through IME composition.
  await selectFromLineStart(0, 2);
  await page.evaluate(() => [...document.querySelectorAll("#editor-utility-bar button")].find((button) => button.textContent === "ルビ")?.click());
  const dialog = page.locator(".ruby-dialog");
  check("ルビ opens the ruby dialog with the selection as base", await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false) && await page.locator("#ruby-dialog-base").inputValue() === "漢字");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "かん", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "かん" });
  await page.keyboard.type("|");
  await cdp.send("Input.imeSetComposition", { text: "じ", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "じ" });
  await page.waitForTimeout(150);
  const rubyPreview = await page.locator(".insertion-dialog-preview").innerText();
  check("typing | turns on mono ruby and previews the syntax", rubyPreview === "記法: (漢字)[かん|じ]", JSON.stringify(rubyPreview));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "insertion-ruby-dialog.png") });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  let saved = await save();
  check("Enter writes (漢字)[かん|じ] in place of the selection", saved.includes("(漢字)[かん|じ]を読む。"), JSON.stringify(saved.split("\n")[2]));
  await page.keyboard.press("End");
  await page.waitForTimeout(150);
  check("the ruby renders in the editor once the cursor leaves it", await page.locator("ruby.cm-mg-ruby rt").count() >= 2);
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  saved = await save();
  check("one undo removes the ruby", saved === FIXTURE);

  // Note from the toolbar on a selection.
  await selectFromLineStart(6, 6);
  await page.evaluate(() => [...document.querySelectorAll("#editor-utility-bar button")].find((button) => button.textContent === "注")?.click());
  await page.waitForTimeout(300);
  saved = await save();
  check("注 wraps the selection as ^[…]", saved.includes("漢字を読む。^[補足の説明。]"), JSON.stringify(saved.split("\n")[2]));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);

  // Foot note from the context menu.
  if (process.env.SMOKE_DEBUG) await page.screenshot({ path: "/tmp/before-menu.png" });
  await selectFromLineStart(6, 6);
  await line.click({ button: "right", position: { x: 40, y: 6 } }).catch(() => undefined);
  await page.waitForTimeout(300);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  const hasFoot = menuText.includes("脚注を入れる");
  if (hasFoot) await page.locator(".workbench-context-menu").getByText("脚注を入れる").click();
  else await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  saved = await save();
  check("the context menu offers 脚注を入れる and it wraps as ^[_…]", hasFoot && saved.includes("^[_補足の説明。]"), JSON.stringify(menuText.slice(0, 200)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);

  // Japanese palette keywords for core commands.
  const tableHit = await paletteSearch("テーブル");
  check("palette finds the table command by テーブル", /Insert Table|表/u.test(tableHit), JSON.stringify(tableHit.slice(0, 120)));
  await page.keyboard.press("Escape");
  const rubyHit = await paletteSearch("ふりがな");
  check("palette finds ルビを付ける by ふりがな", rubyHit.includes("ルビを付ける"), JSON.stringify(rubyHit.slice(0, 120)));
  await page.keyboard.press("Escape");
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-insertion-ui-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_INSERTION_UI_SMOKE_OK" : "MAGINALIA_INSERTION_UI_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
