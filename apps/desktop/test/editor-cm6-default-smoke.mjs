// Real Electron smoke for 0.2.6 (CodeMirror as the default editor): the checks that were NOT VERIFIED in 0.2.5.
// Requirements: EDT-04, EDT-07, EDT-10, EDT-11, EDT-13, EDT-17 (specs/cm6-editor.md).
// - a resolved QuoteRef widget, resolved through a configured Private Shelf (layout of test/shelf-smoke.mjs)
// - the search panel (Ctrl+F / Ctrl+H), find next, replace all and undo
// - live preview of lists, horizontal rules and images
// - typing latency on a 200,000-character manuscript (median and p95 per key, in the renderer)
// Usage: npm run build && node test/editor-cm6-default-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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
const QUOTATION = {
  annotationId: "smoke-annotation-resolved",
  isbn13: ISBN,
  title: "近代日本の思想",
  authors: ["山田太郎"],
  quote: "思想は時代の子である",
  pageLabel: "42",
  comment: ""
};
const CANONICAL_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const QUOTE_MARKER = `<!-- maginalia:quote-ref v1 {"quoteId":"${CANONICAL_ID}","mode":"normal"} -->`;

// QuoteRefs resolve through the configured Private Shelf (same layout as test/shelf-smoke.mjs).
async function createConfiguredShelf(shelfRoot, userDataRoot) {
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "Editor smoke shelf", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "books", `${ISBN}.json`), `${JSON.stringify({ type: "book", version: "0.1", id: `isbn:${ISBN}`, isbn13: ISBN, title: QUOTATION.title, authors: QUOTATION.authors, publisher: "思想社", year: 2020 })}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "annotations", "annotation-0.json"), `${JSON.stringify({
    type: "annotation", version: "0.1", id: CANONICAL_ID, source: `isbn:${ISBN}`, location: { page: 42 }, quote: QUOTATION.quote, privateMemo: "",
    deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: QUOTATION.annotationId, digest: "sha256:editor-smoke-0" } }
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
  "本文の一つ目の段落。りんごとみかん。",
  "",
  QUOTE_MARKER,
  "",
  "- 一つ目の項目",
  "- 二つ目の項目",
  "  - 入れ子の項目",
  "",
  "1. 番号付きの項目",
  "",
  "---",
  "",
  "![図の説明](images/figure.png)",
  "",
  "りんごの段落。",
  "",
  "末尾の段落"
].join("\n") + "\n";

const results = [];
const metrics = {};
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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-editor-default-smoke-"));
let app;
try {
  // Part 1: preview, search and replace on a small manuscript.
  const fixture = path.join(root, "検証用.md");
  await writeFile(fixture, FIXTURE, "utf8");
  await createConfiguredShelf(path.join(root, "shelf"), path.join(root, "profile-検証用"));
  ({ app } = await launch(root, fixture));
  let page = await app.firstWindow();
  const save = async (file) => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(file, "utf8"); };
  const content = page.locator(".maginalia-cm6 .cm-content");
  await content.click();
  await page.keyboard.press("Control+End");

  const resolved = await page.waitForFunction(() => document.querySelector(".cm-mg-quote")?.dataset.quoteState === "resolved", undefined, { timeout: 20_000 }).then(() => true, () => false);
  const quoteText = await page.locator(".cm-mg-quote").first().innerText().catch(() => "");
  const quoteTitle = await page.locator(".cm-mg-quote").first().getAttribute("title").catch(() => "");
  check("resolved QuoteRef shows the quotation and its source (Private Shelf)", resolved && quoteText.includes(QUOTATION.quote) && quoteText.includes("山田"), JSON.stringify(quoteText) + (resolved ? "" : ` ${quoteTitle}`));

  check("bullet list marks shown as bullets", await page.locator(".cm-md-bullet").count() === 3 && !(await content.innerText()).includes("- 一つ目"), `${await page.locator(".cm-md-bullet").count()} bullets`);
  check("ordered list number kept and styled", await page.locator(".cm-md-list-mark", { hasText: "1." }).count() === 1);
  check("horizontal rule drawn as a line", await page.locator(".cm-md-hr-rule").count() === 1);
  check("image shown as a labelled chip", (await page.locator(".cm-md-image").first().innerText().catch(() => "")).includes("図の説明"));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "cm6-default-preview.png") });

  // Search panel: Ctrl+F opens it, Enter finds, Escape closes and returns to the text.
  await page.keyboard.press("Control+F");
  const panel = page.locator(".maginalia-cm6 .cm-search");
  check("Ctrl+F opens the search panel", await panel.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  // CodeMirror commits the query on change/keyup; fill() alone fires neither.
  await page.locator(".maginalia-cm6 .cm-search input[name=search]").fill("りんご");
  await page.locator(".maginalia-cm6 .cm-search input[name=search]").dispatchEvent("change");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  const found = await page.evaluate(() => String(window.getSelection()));
  const selectedMatch = await page.locator(".cm-searchMatch-selected").count();
  const selectionLayer = await page.locator(".cm-selectionBackground").count();
  check("Enter in the search field selects the next match", found === "りんご" || selectedMatch === 1 || selectionLayer > 0, `${JSON.stringify(found)} selected-match=${selectedMatch} selection-layer=${selectionLayer}`);
  // The look of the panel (EDT-17): the count, Japanese names, and one row or three by the width it has.
  const status = page.locator(".cm-search .mg-search-status");
  const says = async (text) => { await page.waitForTimeout(400); return (await status.innerText()) === text; };
  check("the panel says which match is selected", await says("1 / 2"), await status.innerText());
  const names = await page.locator(".cm-search :is(button, input)").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? item.textContent));
  check("everything in the panel has a Japanese name", names.length === 11 && names.every((name) => /[ぁ-んァ-ヶ一-龠]/u.test(name)), JSON.stringify(names));
  await page.locator(".cm-search input[name=search]").fill("ぶどう");
  await page.locator(".cm-search input[name=search]").dispatchEvent("change");
  check("words that are not in the manuscript are said to be missing", await says("見つかりません"), await status.innerText());
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("Escape closes the search panel", await panel.count() === 0);

  await content.click();
  await page.keyboard.press("Control+H");
  check("Ctrl+H opens search with the replace field", await page.locator(".maginalia-cm6 .cm-search input[name=replace]").waitFor({ timeout: 5_000 }).then(() => true, () => false));
  await page.locator(".maginalia-cm6 .cm-search input[name=search]").fill("りんご");
  await page.locator(".maginalia-cm6 .cm-search input[name=replace]").fill("梨");
  await page.locator(".maginalia-cm6 .cm-search button[name=replaceAll]").click();
  check("the panel says how many were replaced", await says("2 件を置換"), await status.innerText());
  await page.keyboard.press("Escape");
  await content.click();
  await page.keyboard.press("Control+End");
  const replaced = await save(fixture);
  check("replace all changes every match and nothing else", replaced === FIXTURE.replaceAll("りんご", "梨"), JSON.stringify(replaced.match(/.{0,4}梨.{0,4}/gu)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  const undone = await save(fixture);
  check("one undo reverts the replace all", undone === FIXTURE);
  await app.close();
  app = undefined;

  // Part 2: typing latency on a 200,000-character manuscript.
  const paragraph = "これは長文の入力遅延を測るための段落で、句読点や*強調*や(ルビ)[るび]や注^[注の本文]を含みます。";
  const blocks = [];
  let length = 0;
  for (let index = 1; length < 200_000; index += 1) {
    // Every 20 blocks a heading, and every 50 a small table (the table preview must not slow typing down, EDT-13).
    const block = index % 50 === 25 ? `| 年 | 出来事 |\n|---|---|\n| ${index} | 表の行 |\n`
      : index % 20 === 1 ? `## 第${index}節\n\n${paragraph}\n` : `${paragraph}${paragraph}\n`;
    blocks.push(block);
    length += block.length + 1;
  }
  const longText = blocks.join("\n");
  const longFixture = path.join(root, "長文.md");
  await writeFile(longFixture, longText, "utf8");
  ({ app } = await launch(root, longFixture));
  page = await app.firstWindow();
  const longContent = page.locator(".maginalia-cm6 .cm-content");
  await longContent.click();
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const target = document.querySelector(".maginalia-cm6 .cm-content");
    const samples = [];
    let pending = null;
    window.__latency = samples;
    document.addEventListener("beforeinput", (event) => { pending = event.timeStamp; }, true);
    new MutationObserver(() => {
      if (pending === null) return;
      const start = pending;
      pending = null;
      requestAnimationFrame(() => samples.push(performance.now() - start));
    }).observe(target, { subtree: true, childList: true, characterData: true });
  });
  for (const character of "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ") {
    await page.keyboard.type(character);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(300);
  const samples = (await page.evaluate(() => window.__latency)).sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)] ?? Infinity;
  const p95 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] ?? Infinity;
  metrics.longDocumentCharacters = longText.length;
  metrics.latencyMedianMs = Math.round(median * 10) / 10;
  metrics.latencyP95Ms = Math.round(p95 * 10) / 10;
  metrics.samples = samples.length;
  check("200k characters: typing latency median < 50 ms and p95 < 100 ms", samples.length >= 25 && median < 50 && p95 < 100, `${longText.length} chars, median ${metrics.latencyMedianMs} ms, p95 ${metrics.latencyP95Ms} ms, ${samples.length} samples`);
  const typed = await page.evaluate(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("あいうえおかきくけこ"));
  check("200k characters: the typed text is in the editor", typed === true);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-editor-default-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_EDITOR_DEFAULT_SMOKE_OK" : "MAGINALIA_EDITOR_DEFAULT_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify({ results, metrics }, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
