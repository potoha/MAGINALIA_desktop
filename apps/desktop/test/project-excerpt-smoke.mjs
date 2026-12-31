// Real Electron smoke for 0.2.10 「Project の文書の一部を挿入」 (#71 B): open a Project (native folder dialog stubbed
// in the main process), open one document, run the command from the palette, pick another document, select one
// range in the read-only area, insert it as a fixed block; one undo removes it; a range with a Synced Block marker
// is refused; Escape inserts nothing.
// Requirements: PEX-01, PEX-02, PEX-03.
// Usage: npm run build && node test/project-excerpt-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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

const TARGET = "# 本稿\n\n書き出しの段落。\n\n結びの段落。\n";
const SOURCE = "---\ntitle: 資料ノート\n---\n\n# 資料\n\n一つ目の段落。\n\n写したい段落です。二文目も。\n\n<!-- maginalia:synced-block v1 {\"target\":\"other.md\"} -->\n\n最後の段落。\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-project-excerpt-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  const targetFile = path.join(projectRoot, "本稿.md");
  const sourceFile = path.join(projectRoot, "資料.md");
  await writeFile(targetFile, TARGET, "utf8");
  await writeFile(sourceFile, SOURCE, "utf8");
  await writeFile(path.join(projectRoot, "other.md"), "# other\n", "utf8");
  const profile = path.join(root, "profile");
  // A normal (Project-capable) launch on an isolated profile whose first-run setup is already complete.
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  // The native folder chooser is replaced in the main process only for this run.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, projectRoot);
  const palette = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    return text;
  };
  await palette("Open Project");
  const listed = await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the Project opens and lists its documents", listed, await page.evaluate(() => document.querySelector("#project-files, .project-files")?.textContent?.slice(0, 120) ?? ""));
  await page.getByText("本稿.md", { exact: true }).first().click();
  const opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("書き出しの段落"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the target document opens in the editor", opened);
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(targetFile, "utf8"); };
  const placeCursor = async () => {
    await page.locator(".cm-line", { hasText: "書き出しの段落" }).click({ position: { x: 2, y: 6 } });
    await page.keyboard.press("End");
  };
  await placeCursor();
  const hit = await palette("一部 文書");
  check("palette finds Project の文書の一部を挿入… by 一部 文書", hit.includes("Project の文書の一部を挿入"), JSON.stringify(hit.slice(0, 160)));
  const dialog = page.locator("dialog.project-excerpt-dialog");
  check("the dialog opens", await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  const options = await page.locator("#project-excerpt-source-picker option").allInnerTexts();
  check("the picker lists the other documents, not the active one", options.some((label) => label.includes("資料.md")) && !options.some((label) => label.includes("本稿.md")), JSON.stringify(options));
  await page.locator("#project-excerpt-source-picker").selectOption({ label: options.find((label) => label.includes("資料.md")) });
  await page.waitForFunction(() => document.querySelector("#project-excerpt-text")?.value.includes("写したい段落"), undefined, { timeout: 10_000 });
  const readOnly = await page.locator("#project-excerpt-text").evaluate((element) => element.readOnly);
  check("the source is shown read-only in the dialog", readOnly);
  const selectRange = async (needle, length) => page.locator("#project-excerpt-text").evaluate((element, [text, size]) => {
    const start = element.value.indexOf(text);
    element.focus();
    element.setSelectionRange(start, start + size);
    element.dispatchEvent(new Event("select"));
  }, [needle, length]);
  await selectRange("写したい段落です。", "写したい段落です。二文目も。".length);
  await page.waitForTimeout(200);
  const preview = await page.locator(".project-excerpt-preview").innerText();
  check("the preview shows exactly the selected range", preview === "写したい段落です。二文目も。", JSON.stringify(preview));
  check("partial sync is shown but not offered yet", await page.locator('input[value="synced"]').isDisabled());
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "project-excerpt-dialog.png") }); }
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(400);
  let saved = await save();
  check("the range is inserted as its own block at the cursor", saved === "# 本稿\n\n書き出しの段落。\n\n写したい段落です。二文目も。\n\n結びの段落。\n", JSON.stringify(saved));
  check("the source document is unchanged", await readFile(sourceFile, "utf8") === SOURCE);
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(300);
  saved = await save();
  check("one undo removes the inserted block", saved === TARGET, JSON.stringify(saved));

  // A range with a Synced Block marker is refused; Escape inserts nothing.
  await placeCursor();
  await palette("一部 文書");
  await dialog.waitFor({ timeout: 5_000 });
  await page.locator("#project-excerpt-source-picker").selectOption({ label: options.find((label) => label.includes("資料.md")) });
  await page.waitForFunction(() => document.querySelector("#project-excerpt-text")?.value.includes("写したい段落"), undefined, { timeout: 10_000 });
  await selectRange("写したい段落です。", "写したい段落です。二文目も。\n\n<!-- maginalia:synced-block".length);
  await page.waitForTimeout(200);
  const refused = await page.locator(".project-excerpt-submit").isDisabled() && (await page.locator(".project-excerpt-error").innerText()).includes("同期ブロック");
  check("a range containing a Synced Block marker is refused", refused, await page.locator(".project-excerpt-error").innerText());
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape closes the dialog without inserting", await dialog.count() === 0 && await save() === TARGET);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-project-excerpt-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_PROJECT_EXCERPT_SMOKE_OK" : "MAGINALIA_PROJECT_EXCERPT_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
