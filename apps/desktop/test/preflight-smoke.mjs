// IUI-06: the editorial marks from the palette and the context menu.
// PRE-01, PRE-02, PRE-05, PRE-06: the list and the jump on the real screen.
// Real Electron smoke for 0.2.9 (#123): quoter's editorial marks (〔 〕, （ママ）, （傍点引用者）) and the
// pre-export check (書き出し前のチェック) from the palette, with jump-to-issue.
// Usage: npm run build && node test/preflight-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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
const FIXTURE = "# チェック\n\n本文[^1]と[^2]。誤記の文。\n\n空の注^[]。\n\n<!-- maginalia:quote-ref v1 {\"quoteId\":\"ann:01ARZ3NDEKTSV4RRFFQ69G5FAV\",\"mode\":\"normal\"} -->\n\n[^1]: 一つ目。\n";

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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-preflight-smoke-"));
let app;
try {
  const fixture = path.join(root, "チェック.md");
  await writeFile(fixture, FIXTURE, "utf8");
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(fixture, "utf8"); };
  const paletteSearch = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    return page.locator(".command-palette").first().innerText();
  };
  const line = page.locator(".cm-line", { hasText: "誤記の文" });
  const selectInLine = async (skip, length) => {
    await line.click({ position: { x: 2, y: 6 } });
    await page.keyboard.press("Home");
    for (let index = 0; index < skip; index += 1) await page.keyboard.press("ArrowRight");
    for (let index = 0; index < length; index += 1) await page.keyboard.press("Shift+ArrowRight");
  };

  // Pre-export check from the palette.
  const hit = await paletteSearch("チェック");
  check("palette finds 書き出し前のチェック by チェック", hit.includes("書き出し前のチェック"), JSON.stringify(hit.slice(0, 120)));
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.preflight-dialog");
  await dialog.waitFor({ timeout: 10_000 });
  const summary = await dialog.locator(".preflight-summary").innerText();
  check("the check opens with a summary of what it found", /書き出しを止める問題 1 件、確かめてほしい点 2 件/u.test(summary), JSON.stringify(summary));
  const kinds = await dialog.locator(".preflight-issue").evaluateAll((buttons) => buttons.map((button) => button.dataset.kind));
  check("it lists the undefined footnote, the empty note and the quotation", JSON.stringify(kinds) === JSON.stringify(["footnote-undefined", "note-empty", "quote-unresolved"]) || (kinds.includes("footnote-undefined") && kinds.includes("note-empty") && kinds.some((kind) => kind.startsWith("quote-"))), JSON.stringify(kinds));
  const focused = await page.evaluate(() => document.activeElement?.closest("dialog.preflight-dialog") !== null && document.activeElement?.classList.contains("preflight-issue"));
  check("focus starts on the first issue", focused === true);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "preflight-dialog.png") });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  check("choosing an issue closes the dialog", await dialog.count() === 0);
  let saved = await save();
  check("the check and the jump do not change the manuscript", saved === FIXTURE);
  await page.keyboard.type("X");
  await page.waitForTimeout(200);
  saved = await save();
  check("the cursor selects the issue ([^2])", saved.includes("本文[^1]とX。"), JSON.stringify(saved.split("\n")[2]));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  saved = await save();
  check("one undo restores the manuscript", saved === FIXTURE);
  await paletteSearch("書き出し前");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape closes the check without moving anything", await dialog.count() === 0 && await save() === FIXTURE);

  // Editorial marks.
  await selectInLine(12, 2);
  await paletteSearch("ママ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  saved = await save();
  check("（ママ）を付ける goes right after the selection", saved.includes("誤記（ママ）の文。"), JSON.stringify(saved.split("\n")[2]));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  await selectInLine(12, 2);
  await line.click({ button: "right", position: { x: 40, y: 6 } }).catch(() => undefined);
  await page.waitForTimeout(300);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  const hasSupplement = menuText.includes("〔 〕で補う");
  if (hasSupplement) await page.locator(".workbench-context-menu").getByText("〔 〕で補う").click();
  else await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  saved = await save();
  check("the context menu offers 〔 〕で補う and it wraps the selection", hasSupplement && saved.includes("〔誤記〕の文。"), JSON.stringify(menuText.slice(0, 300)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  const emphasisHit = await paletteSearch("傍点");
  check("palette finds （傍点引用者）を付ける by 傍点", emphasisHit.includes("（傍点引用者）を付ける"), JSON.stringify(emphasisHit.slice(0, 160)));
  await page.keyboard.press("Escape");
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-preflight-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_PREFLIGHT_SMOKE_OK" : "MAGINALIA_PREFLIGHT_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
