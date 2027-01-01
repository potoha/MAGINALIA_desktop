// Real Electron smoke for 0.2.15 「ライブラリ索引」 (#45): a configured Private Shelf (one book, one quotation) and an
// open Project (a document that uses the quotation, a hand-entered reference, an imported material). From the palette:
// search by field (author:, isbn: with hyphens, kind:), find where a quotation is used, open a document of the open
// Project from a result, rebuild; then a corrupt index file is set aside and rebuilt on the next launch; a newer
// version's index file is never overwritten.
// Requirements: LIX-01, LIX-02, LIX-03, LIX-04, LIX-06, LIX-07, LIX-08 (specs/library-index.md).
// Usage: npm run build && node test/library-index-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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

const ISBN = "9784000000005";
const CANONICAL_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const QUOTE = "歴史とは現在と過去との尽きることを知らぬ対話である。";
const QUOTE_MARKER = `<!-- maginalia:quote-ref v1 {"quoteId":"${CANONICAL_ID}","mode":"normal"} -->`;
const MANUSCRIPT = `# 歴史叙述の問題\n\n序論の段落。\n\n${QUOTE_MARKER}\n\n結論の段落。\n`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

async function createConfiguredShelf(shelfRoot, userDataRoot) {
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "Library index smoke shelf", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "books", `${ISBN}.json`), `${JSON.stringify({ type: "book", version: "0.1", id: `isbn:${ISBN}`, isbn13: ISBN, title: "歴史とは何か", authors: ["山田太郎"], publisher: "思想社", year: 1962 })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "annotations", "annotation-0.json"), `${JSON.stringify({
    type: "annotation", version: "0.1", id: CANONICAL_ID, source: `isbn:${ISBN}`, location: { page: 40 }, quote: QUOTE, privateMemo: "対話としての歴史",
    deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: "6f0c2a52-8a1e-4b7a-9d3c-2f1e0b9a7c11", digest: "sha256:library-index-smoke-0" } }
  })}\n`, "utf8");
  await mkdir(userDataRoot, { recursive: true });
  await writeFile(path.join(userDataRoot, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelfRoot)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");
}

async function createProject(projectRoot) {
  await mkdir(path.join(projectRoot, "章"), { recursive: true });
  await writeFile(path.join(projectRoot, "本稿.md"), MANUSCRIPT, "utf8");
  await writeFile(path.join(projectRoot, "章", "メモ.md"), "# 調べもの\n\n古文書の読み方について調べる。\n", "utf8");
  await mkdir(path.join(projectRoot, ".maginalia", "knowledge", "doc-0123456789abcdef"), { recursive: true });
  await writeFile(path.join(projectRoot, ".maginalia", "bibliography.json"), `${JSON.stringify({
    version: 1, overrides: {}, manual: [{ id: "manual:0123456789abcdef0123456789abcdef", kind: "web", include: true, title: "近世文書の手引き", authors: ["佐藤花子"], url: "https://example.org/komonjo" }]
  }, null, 2)}\n`, "utf8");
  await writeFile(path.join(projectRoot, ".maginalia", "knowledge", "doc-0123456789abcdef", "document.json"), `${JSON.stringify({
    title: "藩政史料の目録", source: { fileName: "目録.pdf" }, segments: [{ text: "城下町の町割りと年貢の記録。" }]
  })}\n`, "utf8");
  // A hidden folder's Markdown is not indexed.
  await mkdir(path.join(projectRoot, ".secret"), { recursive: true });
  await writeFile(path.join(projectRoot, ".secret", "隠し.md"), "# 隠し\n\n索引に出てはいけない言葉ぬえ。\n", "utf8");
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-library-index-smoke-"));
let app;
const profile = path.join(root, "profile");
const indexFile = path.join(profile, "library-index", "index.v1.json");
const projectRoot = path.join(root, "研究プロジェクト");

async function launch() {
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const launched = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await launched.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await launched.evaluate(({ dialog }, folder) => {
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
  return { app: launched, page, palette, listed };
}

const dialogSel = "dialog.library-index-dialog";
async function search(page, query) {
  const input = page.locator(`${dialogSel} .library-index-query`);
  await input.fill(query);
  await input.press("Enter");
  await page.waitForFunction(([sel, q]) => {
    const count = document.querySelector(`${sel} .library-index-count`)?.textContent ?? "";
    return count.length > 0 && (q.length === 0 || !count.includes("言葉を入れて"));
  }, [dialogSel, query], { timeout: 15_000 });
  await page.waitForTimeout(150);
  return page.locator(`${dialogSel} .library-index-result`).evaluateAll((items) => items.map((item) => ({
    kind: item.dataset.kind, name: item.querySelector(".library-index-name")?.textContent ?? "", detail: item.querySelector(".library-index-detail")?.textContent ?? "", openable: item.querySelector(".library-index-open") !== null
  })));
}

try {
  await createConfiguredShelf(path.join(root, "shelf"), profile);
  await createProject(projectRoot);
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");

  let page; let palette; let listed;
  ({ app, page, palette, listed } = await launch());
  check("the Project opens", listed);

  const hit = await palette("横断 検索");
  check("palette finds ライブラリ索引で探す… by 横断 検索", hit.includes("ライブラリ索引で探す"), JSON.stringify(hit.slice(0, 120)));
  const opened = await page.locator(dialogSel).waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("the search dialog opens", opened);
  if (!opened) throw new Error("the search dialog did not open");
  await page.waitForFunction((sel) => (document.querySelector(`${sel} .library-index-summary`)?.textContent ?? "").includes("件"), dialogSel, { timeout: 20_000 });
  const summary = await page.locator(`${dialogSel} .library-index-summary`).innerText();
  check("the first search builds the index from the Shelf and the open Project", summary.includes("本棚") && summary.includes("研究プロジェクト"), summary);
  check("the index file is written under userData/library-index", await readFile(indexFile, "utf8").then((text) => JSON.parse(text).version === 1, () => false));

  let found = await search(page, "author:山田");
  check("author: finds the Shelf book and its quotation", found.some((r) => r.kind === "book" && r.name.includes("歴史とは何か")) && found.some((r) => r.kind === "quote"), JSON.stringify(found.map((r) => `${r.kind}:${r.name}`)));
  found = await search(page, "isbn:978-4-00-000000-5");
  check("isbn: ignores hyphens", found.some((r) => r.kind === "book"), JSON.stringify(found.map((r) => r.kind)));
  found = await search(page, "\"尽きることを知らぬ対話\"");
  const use = found.find((r) => r.kind === "citation");
  check("a quotation's words find where it is used, with the line", use !== undefined && use.detail.includes("本稿.md（5 行目）") && use.openable, JSON.stringify(found));
  check("the quotation itself shows which Project uses it", found.some((r) => r.kind === "quote" && r.detail.includes("研究プロジェクト")), JSON.stringify(found.filter((r) => r.kind === "quote")));
  found = await search(page, "古文書");
  check("words in another document of the Project are found", found.some((r) => r.kind === "document" && r.detail.includes("章/メモ.md") && r.openable), JSON.stringify(found));
  found = await search(page, "kind:参考文献 佐藤");
  check("kind:参考文献 finds the hand-entered reference", found.length === 1 && found[0].kind === "reference" && found[0].name.includes("近世文書の手引き"), JSON.stringify(found));
  found = await search(page, "年貢");
  check("an imported material's text is found", found.some((r) => r.kind === "material" && r.name.includes("藩政史料の目録")), JSON.stringify(found));
  found = await search(page, "ぬえ");
  check("Markdown in a hidden folder is not indexed", found.length === 0, JSON.stringify(found));
  found = await search(page, "memo:対話 page:40");
  check("memo: and page: narrow to the quotation", found.length === 1 && found[0].kind === "quote", JSON.stringify(found));
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "library-index-dialog.png") }); }

  // 開く: the document opens in the editor and the dialog closes.
  await search(page, "古文書");
  await page.locator(`${dialogSel} .library-index-result`, { hasText: "メモ.md" }).locator(".library-index-open").click();
  const editorOpened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("古文書の読み方"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("開く opens the document of the open Project", editorOpened && await page.locator(dialogSel).count() === 0);

  // 開く on a usage (citation) moves the caret to that line of 本稿.md (PO 2026-12-08: h3 FAIL on Windows).
  // 本稿.md is opened first, as a person usually has it open already.
  await page.getByText("本稿.md", { exact: true }).first().click();
  await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("歴史叙述"), undefined, { timeout: 15_000 }).catch(() => undefined);
  await page.locator(".cm-line", { hasText: "結論の段落" }).click();
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await search(page, "知らぬ対話");
  await page.locator(`${dialogSel} .library-index-result[data-kind="citation"]`).first().locator(".library-index-open").click();
  const usageOpened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("歴史叙述"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  await page.waitForTimeout(300);
  await page.keyboard.type("★");
  await page.waitForTimeout(200);
  const caretLine = await page.evaluate(() => [...document.querySelectorAll(".maginalia-cm6 .cm-line")].findIndex((line) => (line.textContent ?? "").includes("★")));
  const caretLineText = await page.evaluate(() => [...document.querySelectorAll(".maginalia-cm6 .cm-line")].find((line) => (line.textContent ?? "").includes("★"))?.textContent ?? "");
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  check("開く on a usage opens 本稿.md with the caret on the usage line", usageOpened && caretLine === 4 && await page.locator(dialogSel).count() === 0, JSON.stringify({ usageOpened, caretLine, caretLineText }));

  // Rebuild picks up a new document.
  await writeFile(path.join(projectRoot, "追記.md"), "# 追記\n\n新しく書いた鵺の段落。\n", "utf8");
  const rebuildHit = await palette("ライブラリ索引を作り直す");
  check("palette lists ライブラリ索引を作り直す first", rebuildHit.trim().startsWith("ライブラリ索引を作り直す"), JSON.stringify(rebuildHit.slice(0, 60)));
  const rebuilt = await page.waitForFunction(() => (document.querySelector("#document-status")?.textContent ?? "").includes("ライブラリ索引を作り直しました"), undefined, { timeout: 20_000 }).then(() => true, () => false);
  check("ライブラリ索引を作り直す reports the rebuild in the status line", rebuilt, await page.evaluate(() => document.querySelector("#document-status")?.textContent ?? "(no status)"));
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  found = await search(page, "鵺");
  check("after the rebuild, the new document is found", found.some((r) => r.kind === "document" && r.detail.includes("追記.md")), JSON.stringify(found));

  // A file added while the app runs is found by the next search without 作り直す (PO 2026-12-08: h4 FAIL on Windows).
  await writeFile(path.join(projectRoot, "自動.md"), "# 自動\n\n雷獣の段落。\n", "utf8");
  await page.waitForTimeout(2_500);
  found = await search(page, "雷獣");
  const refreshedSummary = await page.locator(`${dialogSel} .library-index-summary`).innerText();
  check("a new file is found by the next search, without 作り直す", found.some((r) => r.kind === "document" && r.detail.includes("自動.md")) && refreshedSummary.includes("変化を見つけた"), `${JSON.stringify(found)} / ${refreshedSummary}`);

  // 詳細検索: the form writes the query; the results follow.
  await page.locator(`${dialogSel} .library-index-advanced-toggle`).click();
  const advancedShown = await page.locator(`${dialogSel} .library-index-advanced`).isVisible();
  await page.locator(`${dialogSel} .library-index-field-input[name="words"]`).fill("");
  await page.locator(`${dialogSel} .library-index-field-input[name="author"]`).fill("山田");
  await page.locator(`${dialogSel} .library-index-year-from`).fill("1950");
  await page.locator(`${dialogSel} .library-index-year-to`).fill("1970");
  await page.locator(`${dialogSel} .library-index-apply`).click();
  await page.waitForFunction((sel) => (document.querySelector(`${sel} .library-index-query`)?.value ?? "").includes("year:1950..1970"), dialogSel, { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  const advancedQuery = await page.locator(`${dialogSel} .library-index-query`).inputValue();
  const advancedKinds = await page.locator(`${dialogSel} .library-index-result`).evaluateAll((items) => items.map((item) => item.dataset.kind));
  check("詳細検索 writes author: and a year range into the box and finds the book and its quotation", advancedShown && advancedQuery === "author:山田 year:1950..1970" && advancedKinds.includes("book") && advancedKinds.includes("quote"), JSON.stringify({ advancedQuery, advancedKinds }));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "library-index-advanced.png") });
  await page.locator(`${dialogSel} .library-index-clear`).click();
  await page.waitForTimeout(400);
  check("条件をクリア empties the box", await page.locator(`${dialogSel} .library-index-query`).inputValue() === "");
  await page.locator(`${dialogSel} .library-index-advanced-toggle`).click();

  // Tabs with counts, marked hits, exclusion, sort.
  found = await search(page, "山田");
  const tabTexts = await page.locator(`${dialogSel} .library-index-tab`).allInnerTexts();
  await page.locator(`${dialogSel} .library-index-tab[data-kind="quote"]`).click();
  await page.waitForTimeout(600);
  const tabKinds = await page.locator(`${dialogSel} .library-index-result`).evaluateAll((items) => items.map((item) => item.dataset.kind));
  check("the kind tabs show counts and narrow the list", tabTexts.some((text) => text.startsWith("すべて 3")) && tabTexts.some((text) => text.startsWith("引用 1")) && tabKinds.length === 1 && tabKinds[0] === "quote", JSON.stringify({ tabTexts, tabKinds }));
  await page.locator(`${dialogSel} .library-index-tab[data-kind="all"]`).click();
  await page.waitForTimeout(600);
  const marks = await page.locator(`${dialogSel} .library-index-hit`).allInnerTexts();
  check("the words found are marked", marks.length > 0 && marks.every((text) => text === "山田"), JSON.stringify(marks.slice(0, 5)));
  found = await search(page, "山田 -kind:使用箇所");
  check("-kind:使用箇所 leaves the usages out", found.length === 2 && !found.some((r) => r.kind === "citation"), JSON.stringify(found.map((r) => r.kind)));
  await page.locator(`${dialogSel} .library-index-sort`).selectOption("place");
  check("the sort order can be changed", (await page.locator(`${dialogSel} .library-index-result`).count()) === 2);
  await page.locator(`${dialogSel} .library-index-sort`).selectOption("relevance");

  // Copy a quotation with its source.
  found = await search(page, "kind:引用 author:山田");
  await page.locator(`${dialogSel} .library-index-result[data-kind="quote"] .library-index-copy`).click();
  await page.waitForTimeout(400);
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  check("引用文をコピー copies the quotation with its source", copied === "「歴史とは現在と過去との尽きることを知らぬ対話である。」（山田太郎『歴史とは何か』p.40）", copied);

  // Keyboard: ↓ from the box to the first result, Enter opens it.
  await search(page, "古文書");
  await page.locator(`${dialogSel} .library-index-query`).press("ArrowDown");
  const focused = await page.evaluate(() => document.activeElement?.classList.contains("library-index-result") ?? false);
  await page.keyboard.press("Enter");
  const keyOpened = await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("古文書の読み方"), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("↓ then Enter opens the first result", focused && keyOpened && await page.locator(dialogSel).count() === 0, JSON.stringify({ focused, keyOpened }));

  // Materials and references open their own screens.
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await search(page, "年貢");
  await page.locator(`${dialogSel} .library-index-result[data-kind="material"] .library-index-action`).first().click();
  const knowledgeOpened = await page.locator("dialog.knowledge-dialog[open]").waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("資料の一覧を開く opens the materials", knowledgeOpened);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await search(page, "kind:参考文献");
  await page.locator(`${dialogSel} .library-index-result[data-kind="reference"] .library-index-action`).first().click();
  const referenceOpened = await page.locator("dialog.bibliography-dialog[open]").waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("参考文献を開く opens the reference list", referenceOpened);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await app.close();
  app = undefined;

  // A corrupt index file is set aside and rebuilt; the Shelf and the Project are never written.
  const manuscriptBefore = await readFile(path.join(projectRoot, "本稿.md"), "utf8");
  await writeFile(indexFile, "{ this is not json", "utf8");
  ({ app, page, palette, listed } = await launch());
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await page.waitForFunction((sel) => (document.querySelector(`${sel} .library-index-summary`)?.textContent ?? "").includes("件"), dialogSel, { timeout: 20_000 });
  const afterCorrupt = await page.locator(`${dialogSel} .library-index-summary`).innerText();
  const setAside = (await readdir(path.dirname(indexFile))).filter((name) => name.includes(".corrupt-"));
  check("a corrupt index file is set aside and rebuilt", afterCorrupt.includes("壊れていた") && setAside.length === 1, `${afterCorrupt} / ${JSON.stringify(setAside)}`);
  found = await search(page, "author:山田");
  check("search works again after the rebuild", found.some((r) => r.kind === "book"));
  check("the Project's files are not changed by indexing", await readFile(path.join(projectRoot, "本稿.md"), "utf8") === manuscriptBefore);
  await page.keyboard.press("Escape");
  await app.close();
  app = undefined;

  if (process.env.SMOKE_DEBUG) await writeFile(path.join(root, "index-debug.json"), await readFile(indexFile, "utf8"), "utf8");
  // A newer version's index file is left as it is.
  const newer = `${JSON.stringify({ version: 99, builtAt: "2030-01-01T00:00:00.000Z", sources: [], entries: [] })}\n`;
  await writeFile(indexFile, newer, "utf8");
  ({ app, page, palette, listed } = await launch());
  await palette("ライブラリ索引で探す");
  await page.locator(dialogSel).waitFor({ timeout: 5_000 });
  await page.waitForTimeout(2500);
  const newerSummary = await page.locator(`${dialogSel} .library-index-summary`).innerText();
  check("a newer version's index file is not overwritten", await readFile(indexFile, "utf8") === newer, newerSummary);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-library-index-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_LIBRARY_INDEX_SMOKE_OK" : "MAGINALIA_LIBRARY_INDEX_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
