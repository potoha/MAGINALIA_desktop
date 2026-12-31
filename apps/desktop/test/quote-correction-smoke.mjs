// Real Electron smoke for 「この引用の誤りを直す…」 (#174, SHC-07, REV-59): a quotation without a Reviewer record opens
// the dialog; one that came through the Reviewer opens the real Reviewer at that quotation instead.
// The write itself is covered by src/shelf-quote-correction.test.ts. Here, where the Windows named mutex is missing,
// the failure must be shown and the record must stay as it was; on Windows no write is attempted.
// Needs the Reviewer development runtime (sidecars/reviewer/.venv or uv).
// Requirements: SHC-07.
// Usage: npm run build && node test/quote-correction-smoke.mjs [--magicap <file>] [--shots <dir>] [--json <file>] [--keep]
import { randomUUID } from "node:crypto";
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
const optionValue = (name) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : null; };
const magicap = optionValue("--magicap");
const SHELF_ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const REVIEWER_ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAW";
const UNKNOWN_REVIEWER_ID = "123e4567-e89b-42d3-a456-426614174000";
const marker = (id) => `<!-- maginalia:quote-ref v1 {"quoteId":"${id}","mode":"normal"} -->`;
const FIXTURE = `# 引用を直す\n\n前の段落。\n\n${marker(SHELF_ANN)}\n\n中の段落。\n\n${marker(REVIEWER_ANN)}\n\n後の段落。\n`;

const bookId = "book:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const base = { version: "0.4", get: { date: "202612240900" } };
function reviewerAnnotation(reviewerId) {
  return {
    ...base, type: "annotation", id: REVIEWER_ANN, source: { id: bookId, kind: "bookwithoutisbn" }, quote: "レビュワーから来た引用。",
    deviceMetadata: { maginaliaReviewer: { version: 2, annotationId: reviewerId, digest: "sha256:smoke" } }
  };
}
async function createConfiguredShelf(shelfRoot, userDataRoot) {
  const write = async (name, value) => {
    await mkdir(path.dirname(path.join(shelfRoot, name)), { recursive: true });
    await writeFile(path.join(shelfRoot, name), `${JSON.stringify(value, null, 2)}\n`, "utf8");
  };
  await write("library.json", { type: "library", version: "0.1", name: "Correction smoke shelf", booksPath: "books", annotationsPath: "annotations" });
  await writeFile(path.join(shelfRoot, "shelf.magi"), `version = 1\ntype = shelf\nid = ${randomUUID()}\n`, "utf8");
  await write("books/book.json", { ...base, type: "book", id: bookId, source: { kind: "bookwithoutisbn" }, title: "配布資料", authors: ["山田太郎"] });
  await write("annotations/shelf.json", { ...base, type: "annotation", id: SHELF_ANN, source: { id: bookId, kind: "bookwithoutisbn" }, quote: "誤った引用文。", location: { page: 3 }, privateMemo: "覚え書き" });
  await write("annotations/reviewer.json", reviewerAnnotation(UNKNOWN_REVIEWER_ID));
  await mkdir(userDataRoot, { recursive: true });
  await writeFile(path.join(userDataRoot, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelfRoot)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");
}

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

/** Run code in the embedded Reviewer page. */
async function inReviewer(app, source) {
  return app.evaluate(async ({ webContents }, code) => {
    const view = webContents.getAllWebContents().find((contents) => /^http:\/\/(127\.0\.0\.1|localhost):/u.test(contents.getURL()));
    return view === undefined ? null : view.executeJavaScript(code);
  }, source);
}
async function waitReviewer(app, source, timeout = 60_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await inReviewer(app, source).catch(() => null);
    if (value || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-quote-correction-smoke-"));
let app;
try {
  const fixture = path.join(root, "引用.md");
  const shelfRoot = path.join(root, "shelf");
  await writeFile(fixture, FIXTURE, "utf8");
  await createConfiguredShelf(shelfRoot, path.join(root, "profile-引用"));
  ({ app } = await launch(root, fixture));
  const page = await app.firstWindow();
  const shot = async (name) => { if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, name) }); } };
  const palette = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    const found = await page.locator(".command-palette").innerText().catch(() => "");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    return found;
  };
  const onQuoteAfter = async (text) => {
    await page.locator(".cm-line", { hasText: text }).click({ position: { x: 2, y: 6 } });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(150);
  };
  const shelfFile = path.join(shelfRoot, "annotations", "shelf.json");
  const dialog = page.locator("dialog.quote-correction-dialog");
  const both = await page.waitForFunction(() => document.querySelectorAll(".cm-mg-quote").length === 2, undefined, { timeout: 15_000 }).then(() => true, () => false);
  check("both quotations resolve, one of them from a source without URL or ISBN", both);

  await onQuoteAfter("前の段落");
  const listed = await palette("引用 直す");
  check("palette finds この引用の誤りを直す…", listed.includes("この引用の誤りを直す"), JSON.stringify(listed.slice(0, 160)));
  const opened = await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  if (!opened) throw new Error("the correction dialog did not open");
  const value = (name) => page.locator(`#quote-correction-${name}`).inputValue();
  check("the dialog shows the Shelf record", await value("quote") === "誤った引用文。" && await value("page") === "3" && await value("memo") === "覚え書き");
  await shot("quote-correction-dialog.png");
  await page.locator("#quote-correction-page").fill("三");
  await page.locator(".shelf-capture-submit").click();
  check("a page that is not a number is refused in the dialog", await dialog.count() === 1 && (await page.locator(".shelf-capture-error").innerText()).includes("ページ"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const before = await readFile(shelfFile, "utf8");
  check("Escape changes nothing", await dialog.count() === 0 && before.includes("誤った引用文。"));

  // Never on Windows: a write would ask to make this temporary Shelf the destination the Collector uses.
  if (process.platform !== "win32") {
    await onQuoteAfter("前の段落");
    await palette("この引用の誤りを直す");
    await dialog.waitFor({ timeout: 10_000 });
    await page.locator("#quote-correction-quote").fill("正しい引用文。");
    await page.locator("#quote-correction-page").fill("４");
    await page.keyboard.press("Control+Enter");
    const notice = String(await page.waitForFunction(() => {
      const element = document.querySelector(".shelf-capture-notice");
      return element instanceof HTMLElement && !element.hidden ? `${element.dataset.state}|${element.textContent}` : null;
    }, undefined, { timeout: 20_000 }).then((handle) => handle.jsonValue(), () => ""));
    const stored = await readFile(shelfFile, "utf8");
    check("without the Shelf mutex the failure is shown and the record is unchanged", notice.startsWith("error|") && stored === before, notice);
  }

  await onQuoteAfter("中の段落");
  await palette("この引用の誤りを直す");
  const missing = await waitReviewer(app, `document.querySelector("#notice")?.hidden === false && document.body.innerText.includes("この引用は、この Reviewer の記録に見つかりません")`);
  check("a Reviewer quotation opens the Reviewer, which says when it has no such record", missing === true && await dialog.count() === 0);

  if (magicap !== null) {
    const bytes = (await readFile(magicap)).toString("base64");
    const target = await inReviewer(app, `(async () => {
      const data = new FormData();
      data.append("bundle", new File([Uint8Array.from(atob("${bytes}"), (c) => c.charCodeAt(0))], "smoke.magicap"));
      await api("/api/import", { method: "POST", body: data });
      const pages = await api("/api/pages");
      const last = await api("/api/pages/" + pages[pages.length - 1].id);
      const item = last.annotations[last.annotations.length - 1];
      return { id: item.id, page: last.id, count: pages.length };
    })()`);
    await writeFile(path.join(shelfRoot, "annotations", "reviewer.json"), `${JSON.stringify(reviewerAnnotation(target.id), null, 2)}\n`, "utf8");
    // The Reviewer is still open: only the fragment changes.
    await page.evaluate((id) => window.maginalia.openReviewerView(undefined, id), target.id);
    const shown = await waitReviewer(app, `currentPageData?.id === ${JSON.stringify(target.page)} && currentAnnotation()?.id === ${JSON.stringify(target.id)} && location.hash === ""`, 15_000);
    check("an open Reviewer moves to the quotation", shown === true, JSON.stringify(target));
    await page.evaluate(() => document.querySelector("#close-reviewer-view")?.click());
    await page.waitForTimeout(500);
    await onQuoteAfter("中の段落");
    await palette("この引用の誤りを直す");
    const again = await waitReviewer(app, `currentPageData?.id === ${JSON.stringify(target.page)} && currentAnnotation()?.id === ${JSON.stringify(target.id)}`, 30_000);
    check("from the manuscript, the Reviewer opens at the quotation", again === true);
  }
  check("the manuscript is unchanged", await readFile(fixture, "utf8") === FIXTURE);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-quote-correction-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_QUOTE_CORRECTION_SMOKE_OK" : "MAGINALIA_QUOTE_CORRECTION_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
