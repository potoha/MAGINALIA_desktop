// Real Electron smoke for cutting a part out of a quotation already in the manuscript (0.2.15, QIN-08):
// palette 「この引用から一部を切り出す…」 on a whole block QuoteRef -> the dialog -> a v2 excerpt marker that resolves
// through the Private Shelf; again -> the earlier range is prefilled -> 「全文に戻す」 gives back the v1 marker; undo.
// Usage: npm run build && node test/quote-excerpt-smoke.mjs [--json <file>] [--keep]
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
  quote: "思想は時代の子であり、時代は思想の母である。人はその両方を生きる。",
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
const FIXTURE = `# 引用の切り出し\n\n前の段落。\n\n${QUOTE_MARKER}\n\n後の段落。\n`;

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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-quote-excerpt-smoke-"));
let app;
try {
  const fixture = path.join(root, "切り出し.md");
  await writeFile(fixture, FIXTURE, "utf8");
  await createConfiguredShelf(path.join(root, "shelf"), path.join(root, "profile-切り出し"));
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(fixture, "utf8"); };
  const palette = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(200);
    const found = await page.locator(".command-palette").innerText().catch(() => "");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    return found;
  };
  // Put the cursor on the quotation's line: click 「前の段落。」, then go down two lines.
  const onQuote = async () => {
    await page.locator(".cm-line", { hasText: "前の段落" }).click({ position: { x: 2, y: 6 } });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(150);
  };
  const quote = QUOTATION.quote;
  const dialog = page.locator(".quote-part-dialog");
  const resolvedWhole = await page.waitForFunction(() => document.querySelectorAll(".cm-mg-quote").length > 0, undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the whole quotation in the manuscript resolves", resolvedWhole, await page.locator(".cm-mg-quote").first().innerText().catch(() => ""));

  await onQuote();
  const listed = await palette("切り出す");
  check("palette finds この引用から一部を切り出す… by 「切り出す」", listed.includes("この引用から一部を切り出す"), JSON.stringify(listed.slice(0, 120)));
  const opened = await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false);
  check("the dialog opens with the whole Shelf quotation and no ranges", opened && await page.locator(".quote-part-source").inputValue() === quote && await page.locator(".quote-part-range").count() === 0,
    opened ? await page.locator(".quote-part-title").innerText() : await page.evaluate(() => document.querySelector("#document-status")?.textContent ?? ""));
  if (!opened) throw new Error("the excerpt dialog did not open");
  check("the dialog says 引用から一部を切り出す and offers 切り出す・全文に戻す", await page.locator(".quote-part-title").innerText() === "引用から一部を切り出す"
    && await page.locator(".quote-part-insert").innerText() === "切り出す" && await page.locator(".quote-part-whole").count() === 1);
  await page.evaluate(() => { const area = document.querySelector(".quote-part-source"); area.focus(); area.setSelectionRange(0, 5); });
  await page.locator(".quote-part-add").click();
  const previewText = await page.locator(".quote-part-preview").innerText();
  check("the preview reads 「思想は時代（後略）」", previewText === "思想は時代（後略）", JSON.stringify(previewText));
  await page.locator(".quote-part-insert").click();
  await page.waitForTimeout(600);
  let saved = await save();
  const excerptMarker = saved.match(/<!-- maginalia:quote-ref v2 [^\n]*?-->/u)?.[0] ?? "";
  check("the marker becomes a v2 excerpt in place, with no quotation text copied", excerptMarker.includes('"excerpt":{"ranges":[[0,5]],"lead":false,"tail":true') && saved.startsWith("# 引用の切り出し\n\n前の段落。\n\n<!-- maginalia:quote-ref v2 ") && saved.endsWith("-->\n\n後の段落。\n") && !saved.includes("思想は"), JSON.stringify(saved));
  const excerptResolved = await page.waitForFunction(() => [...document.querySelectorAll(".cm-mg-quote")].some((element) => element.textContent?.includes("思想は時代（後略）")), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the excerpt resolves through the Private Shelf", excerptResolved, await page.locator(".cm-mg-quote").first().innerText().catch(() => ""));

  await onQuote();
  await palette("この引用から一部を切り出す");
  await dialog.waitFor({ timeout: 5_000 });
  check("running it again prefills the earlier range", await page.locator(".quote-part-range").count() === 1 && (await page.locator(".quote-part-range-text").first().innerText()) === "「思想は時代」");
  await page.locator(".quote-part-whole").click();
  await page.waitForTimeout(600);
  saved = await save();
  check("「全文に戻す」 gives back the plain v1 marker", saved === FIXTURE, JSON.stringify(saved));

  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(250);
  saved = await save();
  check("one undo brings back the excerpt", saved.includes(excerptMarker), JSON.stringify(saved.slice(0, 160)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(250);
  saved = await save();
  check("one more undo brings back the whole quotation", saved === FIXTURE, JSON.stringify(saved.slice(0, 160)));

  await onQuote();
  await palette("この引用から一部を切り出す");
  await dialog.waitFor({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  saved = await save();
  check("Escape changes nothing", await dialog.count() === 0 && saved === FIXTURE);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-quote-excerpt-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_QUOTE_EXCERPT_SMOKE_OK" : "MAGINALIA_QUOTE_EXCERPT_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
