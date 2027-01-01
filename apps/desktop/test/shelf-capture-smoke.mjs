// Real Electron smoke for 0.2.10 「選んだ文を Shelf に追加」 (#71 A): palette and selection menu, the dialog shows the
// selection read-only, refuses a source with neither URL nor title, Escape cancels, and a failed write (no Shelf mutex in this
// container / no Shelf) is reported as an error, never as added, with the manuscript and the Shelf unchanged.
// Requirements: SHC-01, SHC-02, SHC-04.
// Usage: npm run build && node test/shelf-capture-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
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
const FIXTURE = "# 追加\n\n前置き。登録したい一文です。後ろの文。\n\n末尾の段落\n";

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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-shelf-capture-smoke-"));
let app;
try {
  const fixture = path.join(root, "追加.md");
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
  const line = page.locator(".cm-line", { hasText: "登録したい" });
  const selectTarget = async () => {
    await line.click({ position: { x: 2, y: 6 } });
    await page.keyboard.press("Home");
    for (let index = 0; index < "前置き。".length; index += 1) await page.keyboard.press("ArrowRight");
    for (let index = 0; index < "登録したい一文です。".length; index += 1) await page.keyboard.press("Shift+ArrowRight");
  };
  const dialog = page.locator("dialog.shelf-capture-dialog");

  await selectTarget();
  const hit = await paletteSearch("本棚 追加");
  check("palette finds 選んだ文を Shelf に追加… by 本棚 追加", hit.includes("選んだ文を Shelf に追加"), JSON.stringify(hit.slice(0, 160)));
  await page.keyboard.press("Enter");
  check("the dialog opens", await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  const shown = await page.locator("#shelf-capture-quote").inputValue().catch(() => "");
  check("the dialog shows exactly the selection, read-only", shown === "登録したい一文です。" && await page.locator("#shelf-capture-quote").evaluate((element) => element.readOnly), JSON.stringify(shown));
  check("focus starts on the URL field", await page.evaluate(() => document.activeElement?.id === "shelf-capture-url"));
  await page.locator(".shelf-capture-submit").click();
  await page.waitForTimeout(200);
  const error = await page.locator(".shelf-capture-error").innerText().catch(() => "");
  check("a source with neither URL nor title is refused in the dialog", error.includes("題") && await dialog.count() === 1, JSON.stringify(error));
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "shelf-capture-dialog.png") }); }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape cancels without changing the manuscript", await dialog.count() === 0 && await save() === FIXTURE);

  // The selection menu dispatches the same command.
  await selectTarget();
  await line.click({ button: "right", position: { x: 60, y: 6 } }).catch(() => undefined);
  await page.waitForTimeout(300);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  const hasEntry = menuText.includes("選んだ文を Shelf に追加");
  if (hasEntry) await page.locator(".workbench-context-menu").getByText("選んだ文を Shelf に追加").click();
  else await page.keyboard.press("Escape");
  const openedFromMenu = hasEntry && await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("the selection menu offers 選んだ文を Shelf に追加… and opens the dialog", openedFromMenu, JSON.stringify(menuText.slice(0, 300)));
  if (openedFromMenu) {
    await page.locator("#shelf-capture-url").fill("https://example.test/article");
    await page.locator("#shelf-capture-source-title").fill("記事の題");
    await page.locator("#shelf-capture-authors").fill("山田太郎");
    await page.keyboard.press("Control+Enter");
    const notice = await page.waitForFunction(() => {
      const element = document.querySelector(".shelf-capture-notice");
      return element instanceof HTMLElement && !element.hidden ? `${element.dataset.state}|${element.textContent}` : null;
    }, undefined, { timeout: 20_000 }).then((handle) => handle.jsonValue(), () => "");
    const [state, text] = String(notice).split("|");
    // No Windows named mutex in this container (and no configured Shelf): the write must fail visibly.
    check("a failed write is reported as an error, never as added", state === "error" && !String(text).includes("追加しました"), JSON.stringify(notice));
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "shelf-capture-error.png") });
  }
  check("the manuscript is unchanged after the attempt", await save() === FIXTURE);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-shelf-capture-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_SHELF_CAPTURE_SMOKE_OK" : "MAGINALIA_SHELF_CAPTURE_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
