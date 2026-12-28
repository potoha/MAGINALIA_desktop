// Real Electron smoke for the read-only export preview (プレビュー = 流す表示, 印刷ビュー = ページ表示).
// Usage: npm run build && node test/export-preview-smoke.mjs [--shots <dir>]
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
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
const QUOTE = '<!-- maginalia:quote-ref v1 {"annotationId":"smoke-annotation-1","quoteId":"smoke-quote-1"} -->';
const FIXTURE = [
  "# 第一章　方法",
  "",
  "本文には*強調*があります。",
  "",
  "(漢字)[かん|じ]のルビと、注^[_脚注の本文]を含む段落。",
  "",
  QUOTE,
  "",
  "%%退避した段落",
  "",
  "末尾の段落"
].join("\n") + "\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-preview-smoke-"));
const fixture = path.join(root, "日本語の原稿.md");
await writeFile(fixture, FIXTURE, "utf8");
if (shotsDir) await mkdir(shotsDir, { recursive: true });
let app;
const extraElectronArgs = process.platform === "linux" ? ["--no-sandbox"] : [];
try {
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: path.join(root, "profile") };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [...extraElectronArgs, `--user-data-dir=${path.join(root, "profile")}`, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1500, 950); w.center(); });
  const palette = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(title);
    await page.waitForTimeout(200);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
  };
  if (process.env.SMOKE_DEBUG) { page.on("console", (m) => process.stdout.write(`CONSOLE ${m.type()} ${m.text()}\n`)); page.on("pageerror", (e) => process.stdout.write(`PAGEERROR ${e.message}\n`)); }
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("第一章"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");

  // プレビュー（流す表示）
  await palette("プレビュー（読み取り専用）");
  const flowFrame = page.frameLocator("#export-preview iframe.export-preview-frame");
  await flowFrame.locator("h1").waitFor({ timeout: 15_000 });
  check("プレビュー: the export HTML is shown (heading, body)", (await flowFrame.locator("h1").innerText()) === "第一章　方法" && (await flowFrame.locator("body").innerText()).includes("末尾の段落"));
  check("プレビュー: ruby and note are rendered like the export", await flowFrame.locator("ruby rt").count() === 2 && await flowFrame.locator(".footnote").count() === 1);
  check("プレビュー: the retreated paragraph is left out", !(await flowFrame.locator("body").innerText()).includes("退避した段落"));
  check("プレビュー: an unresolved quotation is marked, not fatal", await flowFrame.locator(".preview-unresolved").count() === 1);
  const notice = await page.locator("#export-preview .export-preview-notice").innerText();
  check("プレビュー: it says what blocks a real export", notice.includes("このままでは書き出せません"), notice);
  check("プレビュー: read only (no editable content, editor hidden)", await page.locator("#export-preview [contenteditable]").count() === 0 && await page.locator("#editor").isHidden());
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "preview-flow.png") });

  // 印刷ビュー（ページ表示）: the same document through Vivliostyle
  await palette("印刷ビュー（読み取り専用）");
  const pagesFrame = page.frameLocator("#export-preview iframe.export-preview-frame");
  if (process.env.SMOKE_DEBUG) { await page.waitForTimeout(4000); process.stdout.write(`FRAMES ${page.frames().map((f) => f.url()).join(" | ")}\n`); }
  await pagesFrame.locator("[data-vivliostyle-page-container]").first().waitFor({ timeout: 60_000 });
  check("印刷ビュー: Vivliostyle laid out at least one page", await pagesFrame.locator("[data-vivliostyle-page-container]").count() >= 1);
  await page.waitForFunction(() => /ページ/u.test(document.querySelector("#export-preview .export-preview-status")?.textContent ?? ""), undefined, { timeout: 30_000 }).catch(() => undefined);
  const status = await page.locator("#export-preview .export-preview-status").innerText();
  check("印刷ビュー: the page count is reported", /\d+ ページ/u.test(status), status);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "preview-pages.png") });

  // Vertical writing from the command (the export direction is the one source of truth)
  await palette("書き出しを縦書きに");
  await page.waitForTimeout(500);
  await palette("プレビュー（読み取り専用）");
  await page.locator("#export-preview iframe.export-preview-frame").waitFor({ timeout: 10_000 });
  await flowFrame.locator("h1").waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector("#document-vertical")?.getAttribute("aria-pressed") === "true");
  const writingMode = await flowFrame.locator("html").evaluate((element) => getComputedStyle(element).writingMode);
  check("縦書き: the preview follows the export direction", writingMode === "vertical-rl", writingMode);
  check("プレビュー and 印刷ビュー buttons exist and 横書き/縦書き reflect the setting", await page.locator("#document-print-mode").count() === 1 && await page.locator("#document-vertical").getAttribute("aria-pressed") === "true");
  await palette("書き出しを横書きに");
  await page.waitForTimeout(300);

  // ソースコードモード: raw characters, editable, the undo history continues, the widgets come back
  await palette("書く（エディタ）");
  check("returning to the editor hides the preview", await page.locator("#export-preview").isHidden() && await page.locator(".maginalia-cm6").isVisible());
  check("書く: the quotation is a widget", await page.locator(".cm-mg-quote").count() === 1);
  await palette("ソースコードモード");
  await page.waitForSelector(".maginalia-cm6-source", { timeout: 5_000 });
  const raw = await page.locator(".maginalia-cm6 .cm-content").innerText();
  check("ソースコードモード: marker and marks are plain characters", raw.includes("maginalia:quote-ref") && raw.includes("# 第一章") && raw.includes("**") === false && await page.locator(".cm-mg-quote").count() === 0, JSON.stringify(raw.slice(0, 80)));
  check("ソースコードモード: line numbers are shown", await page.locator(".maginalia-cm6 .cm-lineNumbers").count() === 1);
  await page.locator(".maginalia-cm6 .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("追記");
  check("ソースコードモード: it can be edited", (await page.locator(".maginalia-cm6 .cm-content").innerText()).includes("追記"));
  await palette("書く（エディタ）");
  await page.waitForTimeout(300);
  check("書く: the widgets are back and the edit is kept", await page.locator(".cm-mg-quote").count() === 1 && (await page.locator(".maginalia-cm6 .cm-content").innerText()).includes("追記") && await page.locator(".maginalia-cm6-source").count() === 0);
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  check("the undo history continued across the mode change", !(await page.locator(".maginalia-cm6 .cm-content").innerText()).includes("追記"));
  await app.close().catch(() => undefined);
  app = undefined;

  // Normal-launch (no --smoke-*) close/quit flush checks: opening a preview or print-view iframe
  // must not clear mainWindowRendererReady and skip the final autosave flush.
  const waitForMainWindow = async (launched) => {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      for (const candidate of launched.windows()) {
        if (candidate.isClosed()) continue;
        const hasWorkbench = await candidate.locator("#workbench").count().catch(() => 0);
        if (hasWorkbench > 0) return candidate;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("main window with #workbench did not appear within 60s");
  };

  const runCloseFlushScenario = async ({ label, viewCommand, waitForFrame, exitMode, marker, index }) => {
    const scenarioRoot = path.join(root, `flush-${index}`);
    const projectRoot = path.join(scenarioRoot, "研究プロジェクト");
    const profile = path.join(scenarioRoot, "profile");
    const manuscript = path.join(projectRoot, "本稿.md");
    await mkdir(projectRoot, { recursive: true });
    await mkdir(profile, { recursive: true });
    await writeFile(manuscript, "# 本稿\n\n本文の段落。\n", "utf8");
    await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
    const childEnv = { ...process.env };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    delete childEnv.MAGINALIA_SMOKE_EXPECTED_USER_DATA;
    const launched = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [...extraElectronArgs, `--user-data-dir=${profile}`, mainPath] });
    let exited = false;
    const exitPromise = new Promise((resolve) => {
      const proc = launched.process();
      if (proc.exitCode !== null || proc.signalCode !== null) {
        exited = true;
        resolve({ code: proc.exitCode, signal: proc.signalCode });
        return;
      }
      proc.once("exit", (code, signal) => {
        exited = true;
        resolve({ code, signal });
      });
    });
    try {
      const page = await waitForMainWindow(launched);
      if (process.env.SMOKE_DEBUG) {
        page.on("console", (m) => process.stdout.write(`FLUSH[${index}] CONSOLE ${m.type()} ${m.text()}\n`));
        page.on("pageerror", (e) => process.stdout.write(`FLUSH[${index}] PAGEERROR ${e.message}\n`));
      }
      await page.waitForTimeout(1500);
      await launched.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      }, projectRoot);
      const runPalette = async (query) => {
        const input = page.locator(".command-palette input").first();
        if (await input.isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
        await page.keyboard.press("Control+Shift+P");
        if (!(await input.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
          await page.keyboard.press("Control+Shift+P");
          await input.waitFor({ timeout: 10_000 });
        }
        await page.waitForTimeout(150);
        await input.fill(`>${query}`);
        await page.waitForTimeout(250);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(300);
      };
      await runPalette("Open Project");
      await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 });
      await page.getByText("本稿.md", { exact: true }).first().click();
      await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("本文の段落"), undefined, { timeout: 15_000 });

      await runPalette(viewCommand);
      const frame = page.frameLocator("#export-preview iframe.export-preview-frame");
      await waitForFrame(frame);

      await runPalette("書く（エディタ）");
      await page.locator(".maginalia-cm6").waitFor({ state: "visible", timeout: 10_000 });
      await page.locator(".maginalia-cm6 .cm-content").click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(marker);
      const statusBeforeExit = await page.waitForFunction(
        () => document.querySelector("#document-status")?.dataset.state === "modified",
        undefined,
        { timeout: 250 }
      ).then(() => "modified", async () => (await page.locator("#document-status").getAttribute("data-state")) ?? "missing");

      if (exitMode === "quit") {
        await launched.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.quit(), 0); });
      } else {
        await launched.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith("/index.html")) ?? BrowserWindow.getAllWindows()[0];
          setTimeout(() => win?.close(), 0);
        });
      }

      const exitResult = await Promise.race([
        exitPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}: process did not exit within 20s`)), 20_000))
      ]);
      const savedText = await readFile(manuscript, "utf8");
      const ok = statusBeforeExit === "modified" && exitResult.code === 0 && savedText.includes(marker);
      check(label, ok, `statusBeforeExit=${statusBeforeExit} exit=${exitResult.code ?? exitResult.signal} saved=${savedText.includes(marker)}`);
    } finally {
      if (!exited) await launched.close().catch(() => undefined);
    }
  };

  const scenarios = [
    {
      label: "プレビュー → 書く → 1秒以内 app.quit() で保存される",
      viewCommand: "プレビュー（読み取り専用）",
      waitForFrame: (frame) => frame.locator("h1").waitFor({ timeout: 15_000 }),
      exitMode: "quit",
      marker: "FLUSH_PREVIEW_QUIT"
    },
    {
      label: "印刷ビュー → 書く → 1秒以内 app.quit() で保存される",
      viewCommand: "印刷ビュー（読み取り専用）",
      waitForFrame: (frame) => frame.locator("[data-vivliostyle-page-container]").first().waitFor({ timeout: 60_000 }),
      exitMode: "quit",
      marker: "FLUSH_PRINT_QUIT"
    },
    {
      label: "プレビュー → 書く → 1秒以内 × (window.close) で保存される",
      viewCommand: "プレビュー（読み取り専用）",
      waitForFrame: (frame) => frame.locator("h1").waitFor({ timeout: 15_000 }),
      exitMode: "close",
      marker: "FLUSH_PREVIEW_CLOSE"
    },
    {
      label: "印刷ビュー → 書く → 1秒以内 × (window.close) で保存される",
      viewCommand: "印刷ビュー（読み取り専用）",
      waitForFrame: (frame) => frame.locator("[data-vivliostyle-page-container]").first().waitFor({ timeout: 60_000 }),
      exitMode: "close",
      marker: "FLUSH_PRINT_CLOSE"
    }
  ];
  for (let index = 0; index < scenarios.length; index += 1) {
    await runCloseFlushScenario({ ...scenarios[index], index });
  }
} catch (error) {
  check("smoke ran to the end", false, error instanceof Error ? error.message : String(error));
  if (process.env.SMOKE_DEBUG) { const w = app ? await app.firstWindow().catch(() => null) : null; if (w) { process.stdout.write(await w.evaluate(() => { const r = document.querySelector("#export-preview"); const f = r?.querySelector("iframe"); return JSON.stringify({ root: r?.getBoundingClientRect(), frame: f?.getBoundingClientRect(), stage: r?.querySelector(".export-preview-stage")?.getBoundingClientRect(), hidden: r?.hidden }); }) + "\n"); if (shotsDir) await w.screenshot({ path: path.join(shotsDir, "fail.png") }); } }
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);

