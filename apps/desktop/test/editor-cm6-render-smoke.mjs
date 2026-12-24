// Real Electron smoke for the CodeMirror live preview fixes before 0.3.0 (2026-12-21):
// - quotations (`>` lines and block QuoteRefs) are indented two characters, also under headings (EDT-12)
// - Markdown tables are drawn as tables and open as text where the cursor goes (EDT-13)
// - image size `![[…|50%]]`: the chip shows it, and the size command rewrites it (EDT-14)
// - 「この段落は字下げしない」: `<<` at the paragraph start, its chip, and a flush first line in the preview (EDT-15)
// Usage: npm run build && node test/editor-cm6-render-smoke.mjs [--shots <dir>] [--keep]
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

const ISBN = "9780000000002";
const CANONICAL_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const QUOTE_MARKER = `<!-- maginalia:quote-ref v1 {"quoteId":"${CANONICAL_ID}","mode":"normal"} -->`;
async function createConfiguredShelf(shelfRoot, userDataRoot) {
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "Render smoke shelf", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "books", `${ISBN}.json`), `${JSON.stringify({ type: "book", version: "0.1", id: `isbn:${ISBN}`, isbn13: ISBN, title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020 })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "annotations", "annotation-0.json"), `${JSON.stringify({
    type: "annotation", version: "0.1", id: CANONICAL_ID, source: `isbn:${ISBN}`, location: { page: 42 }, quote: "思想は時代の子である", privateMemo: "",
    deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: "smoke-annotation-resolved", digest: "sha256:render-smoke-0" } }
  })}\n`, "utf8");
  await mkdir(userDataRoot, { recursive: true });
  await writeFile(path.join(userDataRoot, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelfRoot)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");
}

const FIXTURE = [
  "# 検証用の原稿",
  "",
  "## 第一節",
  "",
  "見出しの下の本文。",
  "",
  "> 引用の一行目。",
  "> 引用の二行目。",
  "",
  QUOTE_MARKER,
  "",
  "引用のあとの本文。",
  "",
  "| 年 | 出来事 | 備考 |",
  "|---|:---:|---:|",
  "| 1868 | **明治**改元 | 右寄せ |",
  "| 1912 | 大正改元 | 二行目 |",
  "",
  "![[assets/図版.png|50%]]",
  "",
  "末尾の段落"
].join("\n") + "\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-editor-render-smoke-"));
const fixture = path.join(root, "検証用.md");
let app;
try {
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  await writeFile(fixture, FIXTURE, "utf8");
  const profile = path.join(root, "profile");
  await createConfiguredShelf(path.join(root, "shelf"), profile);
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) { page.on("console", (m) => process.stdout.write(`CONSOLE ${m.type()} ${m.text()}\n`)); page.on("pageerror", (e) => process.stdout.write(`PAGEERROR ${e.message}\n`)); }
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1400, 950); w.center(); });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("末尾の段落"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error("the fixture did not open");
  const content = page.locator(".maginalia-cm6 .cm-content");
  const palette = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(title);
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
  };
  // Put the cursor in the last line, away from every construct.
  await content.click();
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(300);
  await page.waitForFunction(() => document.querySelector(".cm-mg-quote")?.dataset.quoteState === "resolved", undefined, { timeout: 20_000 }).catch(() => undefined);

  // ---- 1. quotation indent (EDT-12)
  const indent = async () => page.evaluate(() => {
    const lines = Array.from(document.querySelectorAll(".maginalia-cm6 .cm-line"));
    const pad = (element) => element === undefined ? NaN : parseFloat(getComputedStyle(element).paddingLeft);
    const body = lines.find((line) => line.textContent === "見出しの下の本文。");
    const quote = lines.find((line) => line.classList.contains("cm-md-quote"));
    const quoteRef = lines.find((line) => line.classList.contains("cm-mg-quote-line"));
    const fontSize = parseFloat(getComputedStyle(document.querySelector(".maginalia-cm6 .cm-content")).fontSize);
    return { body: pad(body), quote: pad(quote), quoteRef: pad(quoteRef), fontSize, quoteText: quote?.textContent ?? "" };
  });
  let measured = await indent();
  check("quotation: a `>` line is indented two characters more than the body under the same heading",
    Math.abs(measured.quote - measured.body - 2 * measured.fontSize) <= 2 && measured.body > 6, JSON.stringify(measured));
  check("quotation: a block QuoteRef line is indented the same", Math.abs(measured.quoteRef - measured.quote) <= 1, JSON.stringify(measured));
  check("quotation: the `>` marks are hidden while the cursor is elsewhere", !measured.quoteText.startsWith(">"), JSON.stringify(measured.quoteText));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "quote-indent.png") });
  await palette("見出しに合わせた字下げを切り替え");
  measured = await indent();
  check("quotation: with the heading indent off, the quotation is still two characters in",
    Math.abs(measured.quote - measured.body - 2 * measured.fontSize) <= 2, JSON.stringify(measured));
  await palette("見出しに合わせた字下げを切り替え");
  await content.click();
  await page.keyboard.press("Control+End");

  // ---- 2. tables (EDT-13)
  const tableShown = await page.locator(".maginalia-cm6 .cm-md-table").count();
  const rawDivider = (await content.innerText()).includes("|---|");
  check("table: drawn as a table while the cursor is elsewhere (no `|---|` text)", tableShown === 1 && !rawDivider, `${tableShown} tables, divider text ${rawDivider}`);
  const shape = await page.evaluate(() => {
    const table = document.querySelector(".maginalia-cm6 .cm-md-table");
    return {
      headers: Array.from(table?.querySelectorAll("th") ?? []).map((cell) => cell.textContent),
      rows: table?.querySelectorAll("tbody tr").length ?? 0,
      bold: table?.querySelector("td strong")?.textContent ?? "",
      center: table?.querySelectorAll("td")[1]?.style.textAlign ?? "",
      right: table?.querySelectorAll("td")[2]?.style.textAlign ?? ""
    };
  });
  check("table: header row, body rows, bold and alignment", shape.headers.join("|") === "年|出来事|備考" && shape.rows === 2 && shape.bold === "明治" && shape.center === "center" && shape.right === "right", JSON.stringify(shape));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "table-rendered.png") });
  await page.locator(".maginalia-cm6 .cm-md-table td", { hasText: "大正改元" }).click();
  await page.waitForTimeout(300);
  const openedTable = await page.evaluate(() => {
    const selection = window.getSelection();
    const line = selection?.anchorNode?.parentElement?.closest(".cm-line");
    return { tables: document.querySelectorAll(".maginalia-cm6 .cm-md-table").length, line: line?.textContent ?? "", source: document.querySelectorAll(".cm-line.cm-md-table-source").length };
  });
  check("table: clicking a cell opens the table as Markdown with the cursor on that row", openedTable.tables === 0 && openedTable.line.includes("1912") && openedTable.source === 4, JSON.stringify(openedTable));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "table-opened.png") });
  await palette("Add Table Row Below");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(300);
  const rowsAfter = await page.evaluate(() => document.querySelector(".maginalia-cm6 .cm-md-table")?.querySelectorAll("tbody tr").length ?? 0);
  check("table: the row command still works on the opened table, and leaving draws it again with the new row", rowsAfter === 3, `${rowsAfter} body rows`);
  await page.locator(".maginalia-cm6 .cm-md-table td", { hasText: "大正改元" }).click({ button: "right" });
  await page.waitForTimeout(400);
  const tableMenu = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  check("table: right-clicking a drawn table offers the row and column commands", tableMenu.includes("下に行を足す") && tableMenu.includes("右に列を足す"), JSON.stringify(tableMenu.slice(0, 80)));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(800);
  const savedTable = await readFile(fixture, "utf8");
  check("table: the file holds Markdown text (only the added row changed)", savedTable.includes("| 1912 | 大正改元 | 二行目 |\n|") && savedTable.split("\n").length === FIXTURE.split("\n").length + 1);

  // ---- 3. image size (EDT-14)
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(200);
  const chip = page.locator(".maginalia-cm6 .cm-md-image").first();
  const chipText = await chip.innerText().catch(() => "");
  check("image: the chip shows the file and its size", chipText.includes("図版.png") && chipText.includes("50%") && !chipText.includes("[["), JSON.stringify(chipText));
  await chip.click({ button: "right" });
  await page.waitForTimeout(400);
  const menuText = await page.locator(".workbench-context-menu").first().innerText().catch(() => "");
  check("image: right-clicking the chip offers 画像の大きさを変える…", menuText.includes("画像の大きさを変える"), JSON.stringify(menuText.slice(0, 120)));
  if (menuText.includes("画像の大きさを変える")) await page.locator(".workbench-context-menu").getByText("画像の大きさを変える").click();
  else { await page.keyboard.press("Escape"); await palette("画像の大きさを変える"); }
  const dialog = page.locator("dialog.image-size-dialog");
  const dialogShown = await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("image: the size dialog opens with the current size pressed", dialogShown && await dialog.locator('[data-size-percent="50"][aria-pressed="true"]').count() === 1);
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "image-size-dialog.png") });
  await dialog.locator('[data-size-percent="75"]').click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(800);
  let saved = await readFile(fixture, "utf8");
  check("image: choosing 75% rewrites only the size", saved.includes("![[assets/図版.png|75%]]") && !saved.includes("|50%]]"));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(800);
  saved = await readFile(fixture, "utf8");
  check("image: one undo restores the previous size", saved.includes("![[assets/図版.png|50%]]"));
  await palette("画像の大きさを変える");
  await dialog.waitFor({ timeout: 5_000 }).catch(() => undefined);
  await dialog.locator('[data-size-percent="none"]').click().catch(() => undefined);
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(800);
  saved = await readFile(fixture, "utf8");
  check("image: 元の大きさ removes the size", saved.includes("![[assets/図版.png]]"));

  // ---- 4. この段落は字下げしない (EDT-15)
  await page.locator(".maginalia-cm6 .cm-line", { hasText: "引用のあとの本文。" }).click();
  await palette("この段落は字下げしない");
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(800);
  saved = await readFile(fixture, "utf8");
  check("no indent: the command puts the marker at the paragraph start", saved.includes("\n<<引用のあとの本文。\n"));
  const noIndentChip = await page.locator(".maginalia-cm6 .cm-mg-no-indent").count();
  check("no indent: the editor shows a chip instead of `<<` while the cursor is elsewhere", noIndentChip === 1 && !(await content.innerText()).includes("<<"));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "no-indent-chip.png") });
  await palette("プレビュー（読み取り専用）");
  const flow = page.frameLocator("#export-preview iframe.export-preview-frame");
  await flow.locator("p").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  const indents = await flow.locator("body").evaluate(() => {
    const paragraphs = Array.from(document.querySelectorAll("p.body-paragraph"));
    const find = (text) => paragraphs.find((p) => p.textContent?.includes(text));
    const indent = (p) => p === undefined ? "missing" : getComputedStyle(p).textIndent;
    return { normal: indent(find("見出しの下の本文")), flush: indent(find("引用のあとの本文")), printed: document.body.textContent?.includes("<<") ?? true };
  });
  check("no indent: the preview keeps that paragraph flush and indents the others", indents.flush === "0px" && indents.normal !== "0px" && indents.normal !== "missing" && !indents.printed, JSON.stringify(indents));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "no-indent-preview.png") });
  await palette("書く（エディタ）");
} catch (error) {
  check("smoke ran to the end", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep")) await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
