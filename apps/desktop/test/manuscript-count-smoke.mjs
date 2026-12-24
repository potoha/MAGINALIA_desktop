// Real Electron smoke for the ribbon and the footer of the writing screen (PO 2026-12-25): the order and names of the
// context bar, 「見出し」 pressed again and again, and the counter (characters, 原稿用紙, pages, the Project), whose
// page number must be the print view's. SHOTS=<folder> writes pictures.
// Usage: npm run build && node test/manuscript-count-smoke.mjs [natural|simple|classic]
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();
let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => { if (ok) passed += 1; else failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await Promise.resolve().then(probe).catch(() => false)) return true;
  return false;
}

const ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const quote = `<!-- maginalia:quote-ref v2 {"quoteId":"${ANN}","mode":"normal","display":"inline"} -->`;
const PARAGRAPH = "人文学のレポートを書くための長い本文がここに続きます。".repeat(8);
/** Its characters by hand: 見出し 2 + 漢字 2 + 続く段落 4, the quotation 5 + 「」, and twelve paragraphs of 27 × 8. */
const MANUSCRIPT = ["---", "title: 本稿", "type: body", "---", "本稿", "", `(漢字)[かんじ]${quote}`, "", "続く段落^[注の文]%%見えない%%", "", ...Array.from({ length: 12 }, () => [PARAGRAPH, ""]).flat()].join("\n");
const BODY = 2 + 2 + 4 + 12 * [...PARAGRAPH].length;
const MAIN = BODY + 5 + 2;
const n = (value) => value.toLocaleString("ja-JP");

async function prepare(root, exo) {
  const project = path.join(root, "研究");
  const shelf = path.join(root, "shelf");
  const profile = path.join(root, "profile");
  const json = async (name, value) => { await mkdir(path.dirname(path.join(shelf, name)), { recursive: true }); await writeFile(path.join(shelf, name), `${JSON.stringify(value)}\n`, "utf8"); };
  const base = { version: "0.4", get: { date: "202612240900" } };
  const bookId = "book:01ARZ3NDEKTSV4RRFFQ69G5FAV";
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "本稿.md"), MANUSCRIPT, "utf8");
  await writeFile(path.join(project, "下書き.md"), "---\ntitle: 下書き\ntype: draft\n---\n十字の下書きの本文。", "utf8");
  await writeFile(path.join(project, "メモ.md"), "---\ntitle: メモ\ntype: memo\n---\n数えないメモ", "utf8");
  await json("library.json", { type: "library", version: "0.1", name: "試験の本棚", booksPath: "books", annotationsPath: "annotations" });
  await writeFile(path.join(shelf, "shelf.magi"), `version = 1\ntype = shelf\nid = ${randomUUID()}\n`, "utf8");
  await json("books/book.json", { ...base, type: "book", id: bookId, source: { kind: "bookwithoutisbn" }, title: "配布資料", authors: ["山田太郎"] });
  await json("annotations/shelf.json", { ...base, type: "annotation", id: ANN, source: { id: bookId, kind: "bookwithoutisbn" }, quote: "五字の引用", location: { page: 3 } });
  await mkdir(path.join(profile, "settings"), { recursive: true });
  await writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": exo }, keybindings: { overrides: {} } }), "utf8");
  await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
  const urls = ["  urls:", "    github: null", "    homepage: null", "    other: []", ""];
  await writeFile(path.join(profile, "shelf_location.yml"), ["version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, ...urls, "public_shelf:", "  registry: null", ...urls].join("\n"), "utf8");
  return { project, profile };
}

async function runScreen(exo) {
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-count-"));
  const { project, profile } = await prepare(root, exo);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, ...(process.env.SHOTS ? ["--force-device-scale-factor=2"] : []), mainPath] });
  const say = (name) => `${exo}: ${name}`;
  try {
    const page = await firstAppWindow(app);
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
    const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, `count-${exo}-${name}.png`) }); } };
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(1500);
    await app.evaluate(({ BrowserWindow, dialog }, folder) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setBounds({ x: 0, y: 0, width: 1500, height: 950 });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
    }, project);
    await page.evaluate((id) => window.localStorage.setItem("maginalia.exo.active.v1", id), exo);
    await page.reload();
    if (exo !== "classic") await page.locator(`.exo-${exo}`).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    const palette = async (query) => {
      await page.keyboard.press("Control+Shift+P");
      await page.locator(".command-palette input").first().fill(`>${query}`);
      await page.waitForTimeout(400);
      await page.keyboard.press("Enter");
    };
    await palette("maginalia.project.open");
    const row = exo === "classic" ? page.locator("#explorer-tree [role=treeitem]:visible, .project-file:visible") : page.locator(`.exo-${exo}-row:visible, .exo-${exo}-row-face:visible`);
    await row.filter({ hasText: "本稿" }).first().click();
    const editor = page.locator(".maginalia-cm6 .cm-content");
    await editor.waitFor();

    const line = exo === "natural" ? page.locator(".exo-natural-status-count") : exo === "simple" ? page.locator(".exo-simple-count") : page.locator("#manuscript-count");
    const text = async () => (await line.textContent()) ?? "";
    // 下書き.md is ten characters; メモ.md is not counted.
    check(say("characters of text and quotation, 原稿用紙 and the Project are shown"),
      await until(async () => (await text()).includes(`${n(MAIN)} 字・原稿用紙 `) && (await text()).includes(`プロジェクト ${n(MAIN + 10)} 字`)), `${await text()} (${n(MAIN)}, ${n(MAIN + 10)})`);
    await shot("footer");
    if (exo === "simple") { check(say("no page error"), errors.length === 0, errors.join(" / ")); return; }

    const pages = line.locator("button").nth(1);
    check(say("pages are not counted before being asked"), (await pages.textContent()) === "— ページ");
    await pages.click();
    check(say("pressing the pages counts them"), await until(async () => /^\d+ ページ$/u.test(await pages.textContent()), 60_000), await pages.textContent());
    const counted = await pages.textContent();
    check(say("the hidden frame is thrown away"), await page.locator(".manuscript-count-frame").count() === 0);

    await palette("maginalia.renderer.showPrintView");
    const status = page.locator("#export-preview .export-preview-status");
    await until(async () => /\d+ ページ/u.test(await status.textContent()), 60_000);
    check(say("it is the print view's number"), (await status.textContent()) === counted && Number.parseInt(counted, 10) >= 2, `${await status.textContent()} / ${counted}`);
    await palette("maginalia.renderer.showEdit");
    await editor.waitFor();

    await editor.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("足した");
    check(say("typing changes the characters and marks the pages as old"),
      await until(async () => (await text()).includes(`${n(MAIN + 3)} 字`) && (await text()).includes(`プロジェクト ${n(MAIN + 13)} 字`) && await pages.getAttribute("data-dim") !== null), await text());
    await line.locator("button").first().click();
    const dialog = page.locator("dialog.manuscript-count-dialog");
    const inside = async () => (await dialog.innerText()).replace(/\s+/gu, " ");
    check(say("the breakdown tells the parts"), await until(async () => (await inside()).includes(`本文 ${n(BODY + 3)} 字 ／ 引用 7 字（1 か所） ／ 注 3 字`) && (await inside()).includes("メモ 1 ファイル（集計に入れていません）")), await inside());
    await shot("breakdown");
    await dialog.getByRole("button", { name: "ページ数を数え直す" }).click();
    check(say("counting again from the breakdown"), await until(async () => await pages.getAttribute("data-dim") === null && /^\d+ ページ$/u.test(await pages.textContent()), 60_000), await text());
    await dialog.getByRole("button", { name: "閉じる" }).click();

    if (exo === "natural") {
      const bar = page.locator(".exo-natural-contextbar");
      const labels = () => bar.locator("[data-command]").evaluateAll((items) => items.map((item) => item.textContent.trim()));
      await editor.click();
      await page.keyboard.press("Control+Home");
      const title = editor.locator(".cm-line", { hasText: /^#* ?本稿$/u }).first();
      await title.click();
      await page.waitForTimeout(500);
      check(say("the ribbon begins with 見出し and 注, and names 字下げ and コメント"), JSON.stringify((await labels()).slice(0, 4)) === JSON.stringify(["見出し", "注", "字下げ", "コメント"]), JSON.stringify(await labels()));
      check(say("no button of the ribbon is a bare > or %%"), !(await labels()).some((label) => /^(＞|>|%%)$/u.test(label)));
      await shot("ribbon");
      const source = () => page.evaluate(async () => document.querySelector(".cm-content").cmTile?.view?.state.doc.toString() ?? document.querySelector(".cm-content").cmView?.view?.state.doc.toString() ?? "");
      const seen = [];
      for (let press = 0; press < 7; press += 1) {
        await bar.locator('[data-command="maginalia.editor.cycleHeading"]').click();
        await page.waitForTimeout(250);
        seen.push(/^(#{0,6}) ?本稿$/mu.exec(await source())?.[1].length ?? -1);
      }
      check(say("見出し goes 1 to 6 and back to the body"), JSON.stringify(seen) === "[1,2,3,4,5,6,0]", JSON.stringify(seen));
      const narrow = [];
      for (const width of [1366, 1024]) {
        await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: value, height: 768 }), width);
        await page.waitForTimeout(600);
        narrow.push(await line.evaluate((element) => element.getBoundingClientRect().right <= window.innerWidth && [...element.children].every((child) => child.scrollWidth <= child.clientWidth + 1)));
        await shot(`width-${width}`);
      }
      check(say("the footer line fits at 1366 and 1024"), narrow.every(Boolean), JSON.stringify(narrow));
    }
    check(say("no page error"), errors.length === 0, errors.join(" / "));
  } finally {
    await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
}

const wanted = process.argv.slice(2).filter((value) => !value.startsWith("-"));
for (const exo of wanted.length > 0 ? wanted : ["natural", "simple", "classic"]) {
  try { await runScreen(exo); } catch (error) { check(`${exo}: ran to the end`, false, error.stack); }
}
process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
