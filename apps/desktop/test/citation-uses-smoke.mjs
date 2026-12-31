// 仕様: CIT-01, CIT-02, CIT-03, CIT-04
// Real Electron smoke for 0.2.12 「この引用を使っている文書を探す」「Project の引用一覧」 (#46): open a Project with
// three documents (two use the same quotation), find the uses from the cursor's QuoteRef, open the other document at
// the citation, list the Project's citations, and check that nothing was changed. No Shelf in the container, so the
// source cannot be checked and the list falls back to one group (reported as a problem, records untouched).
// Usage: npm run build && node test/citation-uses-smoke.mjs [--json <file>] [--keep]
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


const ref = (id, extra = "") => `<!-- maginalia:quote-ref v${extra ? 2 : 1} {"quoteId":"${id}","mode":"normal"${extra}} -->`;
const MAIN = `# 本稿\n\n明治の新聞について述べる。\n\n${ref("ann:01ARZ3NDEKTSV4RRFFQ69G5FAV")}\n\n文中で${ref("ann:01ARZ3NDEKTSV4RRFFQ69G5FAW", ',"display":"inline"')}と書いた。\n`;
const CHAPTER = `# 第2章\n\n一行目。\n\n二行目。\n\n再び引く。\n\n${ref("ann:01ARZ3NDEKTSV4RRFFQ69G5FAV")}\n\n結び。\n`;
const MEMO = "# メモ\n\n引用なし。\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-citation-uses-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  const files = { "本稿.md": MAIN, "第2章.md": CHAPTER, "メモ.md": MEMO };
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(projectRoot, name), text, "utf8");
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, projectRoot);
  const palette = async (query) => {
    if (await page.locator("dialog[open]").count() > 0) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(200);
    await input.fill(`>${query}`);
    await page.waitForTimeout(400);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    return text;
  };
  const editorText = () => page.evaluate(() => [...document.querySelectorAll(".maginalia-cm6 .cm-line")].map((line) => line.textContent).join("\n"));
  // The line that holds the DOM selection (the editor has no active-line highlight).
  const cursorLineText = () => page.evaluate(() => {
    const node = document.getSelection()?.anchorNode ?? null;
    const element = node instanceof Element ? node : node?.parentElement ?? null;
    return element?.closest(".cm-line")?.textContent ?? "";
  });
  await palette("Open Project");
  check("the Project opens", await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 }).then(() => true, () => false));
  await page.getByText("本稿.md", { exact: true }).first().click();
  check("the manuscript opens", await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("明治の新聞"), undefined, { timeout: 15_000 }).then(() => true, () => false));
  // Cursor on the block QuoteRef line.
  const markerLine = page.locator(".cm-line").filter({ hasText: /^(〔引用[^〕]*〕|<!-- maginalia:quote-ref v1 .*-->)$/u }).first();
  const markerVisible = await markerLine.count() > 0;
  if (markerVisible) await markerLine.click({ position: { x: 4, y: 6 } });
  else await page.locator(".cm-line", { hasText: "明治の新聞" }).click();
  check("the QuoteRef marker line is reachable in the editor", markerVisible, markerVisible ? "" : (await editorText()).slice(0, 200));
  const hit = await palette("使っている");
  check("palette finds この引用を使っている文書を探す", hit.includes("この引用を使っている文書を探す"), JSON.stringify(hit.slice(0, 120)));
  const dialog = page.locator("dialog.citation-uses-dialog");
  check("the uses dialog opens", await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false));
  const rows = await page.locator(".citation-uses-row").allInnerTexts();
  check("it lists the two documents that use the quotation, with line numbers", rows.length === 2 && rows.some((row) => row.includes("本稿.md") && row.includes("5 行目")) && rows.some((row) => row.includes("第2章.md") && row.includes("9 行目")), JSON.stringify(rows));
  const summary = await page.locator(".citation-uses-summary").innerText();
  check("the summary counts documents and places", summary.includes("2 件の文書・2 か所"), summary);
  const problems = await page.locator(".citation-uses-problem").allInnerTexts();
  check("without a Shelf it says the source could not be checked (records untouched)", problems.some((problem) => problem.includes("Shelf")), JSON.stringify(problems));
  await page.locator(".citation-uses-row", { hasText: "第2章.md" }).click();
  const jumped = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("再び引く"), undefined, { timeout: 10_000 }).then(() => true, () => false);
  await page.waitForTimeout(400);
  const active = await cursorLineText();
  if (process.env.SMOKE_DEBUG) process.stdout.write(`DEBUG status=${await page.locator("#document-status").innerText()} activeLines=${await page.locator(".cm-activeLine").count()} sel=${await page.evaluate(() => { const s = document.getSelection(); return s ? `${s.anchorNode?.textContent?.slice(0, 40)}|${s.anchorOffset}` : "none"; })}\n`);
  check("picking a place opens that document and puts the cursor on the citation", jumped && (active.includes("quote-ref") || active.trim().startsWith("〔引用")), JSON.stringify(active.slice(0, 80)));

  await palette("引用一覧");
  check("palette opens Project の引用一覧（出典ごと）", await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false));
  const listSummary = await page.locator(".citation-uses-summary").innerText();
  check("the list counts all citations in the Project", listSummary.includes("3 か所"), listSummary);
  const listRows = await page.locator(".citation-uses-row").allInnerTexts();
  check("the list includes the inline citation with its sentence", listRows.some((row) => row.includes("文中") && row.includes("文中で〔引用〕と書いた")), JSON.stringify(listRows));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape closes the list", await dialog.count() === 0);
  let unchanged = true;
  for (const [name, text] of Object.entries(files)) unchanged &&= (await readFile(path.join(projectRoot, name), "utf8")) === text;
  check("no document was changed", unchanged);

  // The context menu on a QuoteRef offers the same command.
  const quoteLine = page.locator(".cm-line").filter({ hasText: /^(〔引用[^〕]*〕|<!-- maginalia:quote-ref v1 .*-->)$/u }).first();
  await quoteLine.click({ position: { x: 4, y: 6 } }).catch((error) => process.stdout.write(`DEBUG left ${error.message.split("\n")[0]}\n`));
  await page.waitForTimeout(200);
  await quoteLine.click({ button: "right", position: { x: 4, y: 6 } }).catch((error) => process.stdout.write(`DEBUG right ${error.message.split("\n")[0]}\n`));
  await page.waitForTimeout(300);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  check("the QuoteRef context menu offers この引用を使っている文書を探す", menuText.includes("この引用を使っている文書を探す"), JSON.stringify(menuText.slice(0, 160)));
  await page.keyboard.press("Escape");
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-citation-uses-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_CITATION_USES_SMOKE_OK" : "MAGINALIA_CITATION_USES_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
