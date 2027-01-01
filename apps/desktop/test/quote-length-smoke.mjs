// PRE-07: the check warns about the long inline quotation on the real screen.
// Real Electron smoke for 0.2.9 length-based inline -> block (#123, QIN-07, D-QIN-06): 「文中に」 on a quotation longer than
// the inline limit inserts it as its own paragraph and says so; toggling it back to inline is allowed; the
// pre-export check then warns that the inline quotation is too long.
// Usage: npm run build && node test/quote-length-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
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
  quote: "思想は時代の子である。".repeat(14),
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

const root = await mkdtemp(path.join(tmpdir(), "maginalia-quote-length-smoke-"));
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
  const placeCursor = async () => {
    await page.locator(".cm-line", { hasText: "彼はこう" }).click({ position: { x: 2, y: 6 } });
    for (let index = 0; index < "彼はこう書いた。".length; index += 1) await page.keyboard.press("ArrowRight");
  };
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
  check("Shelf search lists the long quotation", listed);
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
  check("a quotation over the limit goes in its own paragraph (v1 block marker)", saved.includes(`彼はこう書いた。\n\n${QUOTE_MARKER}\n\nと述べている。`), JSON.stringify(saved.slice(0, 200)));
  const notice = await page.evaluate(() => {
    const element = document.querySelector(".quote-insertion-notice");
    return element instanceof HTMLElement && !element.hidden ? element.textContent ?? "" : "";
  });
  check("the writer is told why (status notice with the length and the limit)", notice.includes("154字") && notice.includes("100字") && notice.includes("段落"), notice);
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "quote-length-notice.png") }); }

  // The writer may still choose inline on purpose.
  await page.locator(".cm-line", { hasText: "彼はこう" }).click({ position: { x: 2, y: 6 } });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await palette("引用を文中／段落で切り替え");
  saved = await save();
  const inlineMarker = `<!-- maginalia:quote-ref v2 {"quoteId":"${CANONICAL_ID}","mode":"normal","display":"inline"} -->`;
  check("an explicit toggle to inline is allowed", saved.includes(inlineMarker), JSON.stringify(saved.slice(0, 200)));

  await palette("書き出し前のチェック");
  const dialog = page.locator("dialog.preflight-dialog");
  const opened = await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  const listText = opened ? await page.locator(".preflight-list").innerText().catch(() => "") : "";
  check("the pre-export check warns that the inline quotation is too long", listText.includes("文中の引用が長すぎます") && listText.includes("154字"), JSON.stringify(listText.slice(0, 200)));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "quote-length-preflight.png") });
  await page.keyboard.press("Escape");
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-quote-length-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_QUOTE_LENGTH_SMOKE_OK" : "MAGINALIA_QUOTE_LENGTH_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
