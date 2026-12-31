// Real Electron smoke for 0.2.7 quotation insertion (#126, QIN-01..06): Shelf search -> 「文中に」 inserts an inline
// QuoteRef at the cursor; 「一部…」 opens the minimal dialog, two ranges become one excerpt with （中略）; the excerpt
// resolves through the Private Shelf; 「引用を文中／段落で切り替え」 switches the display; undo restores each step.
// Usage: npm run build && node test/quote-insertion-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
// Checks in the real app: QIN-02 (excerpt text), QIN-03 (insert, toggle, one undo), QIN-04 (Preview), QIN-05 (dialog).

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
const FIXTURE = "# 引用の挿入\n\n彼はこう書いた。と述べている。\n\n末尾の段落\n";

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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-quote-insertion-smoke-"));
let app;
try {
  const fixture = path.join(root, "引用.md");
  await writeFile(fixture, FIXTURE, "utf8");
  await createConfiguredShelf(path.join(root, "shelf"), path.join(root, "profile-引用"));
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(fixture, "utf8"); };
  const palette = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(title);
    await page.waitForTimeout(150);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
  };
  const content = page.locator(".maginalia-cm6 .cm-content");
  // Cursor right after 「彼はこう書いた。」 (raw text), where an inline quotation belongs.
  const placeCursor = async () => {
    // Click the first character (the line box is wider than its text), then step right.
    await page.locator(".cm-line", { hasText: "彼はこう" }).click({ position: { x: 2, y: 6 } });
    for (let index = 0; index < "彼はこう書いた。".length; index += 1) await page.keyboard.press("ArrowRight");
  };

  // Search the Shelf through its own form (the same path as the Search box).
  const searched = await page.evaluate(() => {
    const input = document.querySelector("#library-query");
    const form = document.querySelector("#library-search-form");
    if (!(input instanceof HTMLInputElement) || !(form instanceof HTMLFormElement)) return false;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    form.requestSubmit();
    return true;
  });
  const listed = searched && await page.waitForFunction(() => document.querySelectorAll("#library-results li").length > 0, undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("Shelf search lists the quotation", listed, await page.evaluate(() => document.querySelector("#library-status")?.textContent ?? ""));
  const clickRowButton = async (label) => page.evaluate((text) => {
    const button = [...document.querySelectorAll("#library-results li button")].find((candidate) => candidate.textContent === text);
    if (!(button instanceof HTMLButtonElement)) return false;
    button.click();
    return true;
  }, label);

  await placeCursor();
  check("Shelf row has 「文中に」", await clickRowButton("文中に"));
  await page.waitForTimeout(600);
  let saved = await save();
  const inlineMarker = `<!-- maginalia:quote-ref v2 {"quoteId":"${CANONICAL_ID}","mode":"normal","display":"inline"} -->`;
  check("inline insertion puts a v2 inline marker exactly at the cursor", saved.includes(`彼はこう書いた。${inlineMarker}と述べている。`), JSON.stringify(saved));
  const inlineResolved = await page.waitForFunction(() => document.querySelector('.cm-mg-quote[data-quote-display="inline"]')?.dataset.quoteState === "resolved", undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the inline quotation resolves and is shown inline", inlineResolved, await page.locator(".cm-mg-quote").first().innerText().catch(() => ""));

  // The read-only プレビュー (the export HTML in its iframe) shows the inline quotation inside the paragraph.
  await page.evaluate(() => document.querySelector("#document-preview-mode").click());
  const previewInline = await page.waitForFunction(() => {
    const frame = document.querySelector("#export-preview iframe.export-preview-frame");
    const paragraph = [...(frame?.contentDocument?.querySelectorAll("p") ?? [])].find((candidate) => (candidate.textContent ?? "").includes("彼はこう書いた。"));
    return paragraph !== undefined && (paragraph.textContent ?? "").includes("彼はこう書いた。「思想は時代の子である」") && (paragraph.textContent ?? "").includes("と述べている。");
  }, undefined, { timeout: 30_000 }).then(() => true, () => false);
  check("プレビュー shows the inline quotation inside its sentence", previewInline, await page.evaluate(() => [...(document.querySelector("#export-preview iframe.export-preview-frame")?.contentDocument?.querySelectorAll("p") ?? [])].map((paragraph) => paragraph.textContent).join(" | ").slice(0, 160) || "none"));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "quote-inline-preview.png") });
  await page.evaluate(() => document.querySelector("#document-edit-mode").click());
  await page.waitForTimeout(300);
  await placeCursor();
  for (let index = 0; index < 1; index += 1) await page.keyboard.press("ArrowRight");

  // Toggle to block and back through the command (cursor is right after the marker).
  await palette("引用を文中／段落で切り替え");
  saved = await save();
  const blockMarker = `<!-- maginalia:quote-ref v1 {"quoteId":"${CANONICAL_ID}","mode":"normal"} -->`;
  check("toggle to block gives the v1 marker its own paragraph", saved.includes(`彼はこう書いた。\n\n${blockMarker}\n\nと述べている。`), JSON.stringify(saved.slice(0, 160)));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  saved = await save();
  check("one undo restores the inline marker", saved.includes(`彼はこう書いた。${inlineMarker}と述べている。`));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(200);
  saved = await save();
  check("one more undo removes the inserted quotation", saved === FIXTURE, JSON.stringify(saved.slice(0, 120)));

  // Partial insertion through the minimal dialog: two ranges -> （中略）, then （後略） suggested.
  await content.click();
  await page.keyboard.press("Control+End");
  check("Shelf row has 「一部…」", await clickRowButton("一部…"));
  const dialog = page.locator(".quote-part-dialog");
  check("the partial insertion dialog opens", await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  const quote = QUOTATION.quote;
  const selectRange = async (start, end) => {
    await page.evaluate(([s, e]) => { const area = document.querySelector(".quote-part-source"); area.focus(); area.setSelectionRange(s, e); }, [start, end]);
    await page.locator(".quote-part-add").click();
  };
  await selectRange(0, 2);
  await selectRange(quote.indexOf("時代"), quote.indexOf("時代") + 2);
  const previewText = await page.locator(".quote-part-preview").innerText();
  check("the dialog previews the excerpt with （中略） and suggests （後略）", previewText === "思想（中略）時代（後略）", JSON.stringify(previewText));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "quote-part-dialog.png") });
  await page.locator(".quote-part-insert").click();
  await page.waitForTimeout(600);
  check("the dialog closes after inserting", await dialog.count() === 0);
  saved = await save();
  const excerptMarker = saved.match(/<!-- maginalia:quote-ref v2 [^\n]*?-->/u)?.[0] ?? "";
  check("the excerpt is stored as ranges in a v2 marker, with no quotation text", excerptMarker.includes('"excerpt":{"ranges":[[0,2],[') && excerptMarker.includes('"tail":true') && !saved.includes("思想は"), excerptMarker);
  const excerptResolved = await page.waitForFunction(() => [...document.querySelectorAll(".cm-mg-quote")].some((element) => element.textContent?.includes("思想（中略）時代（後略）")), undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("the excerpt resolves through the Private Shelf and shows 「思想（中略）時代（後略）」", excerptResolved, await page.locator(".cm-mg-quote").last().innerText().catch(() => ""));

  // Cancel leaves nothing behind.
  const before = await save();
  check("Shelf row 「一部…」 again", await clickRowButton("一部…"));
  await dialog.waitFor({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const after = await save();
  check("Escape cancels without inserting anything", await dialog.count() === 0 && after === before);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-quote-insertion-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_QUOTE_INSERTION_SMOKE_OK" : "MAGINALIA_QUOTE_INSERTION_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
