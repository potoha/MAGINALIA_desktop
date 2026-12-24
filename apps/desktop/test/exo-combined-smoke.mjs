// Real Electron smoke for what only shows when the screens (natural, simple) and the editor features meet: notes,
// bouten, tables, images and 字下げなし inside another screen's editor, 「この引用の誤りを直す…」 reaching the Reviewer
// at the quotation when it has a window or a page of its own, and one name for the Research Table everywhere.
// Needs the Reviewer development runtime (sidecars/reviewer/.venv or uv). SHOTS=<folder> writes pictures.
// Usage: npm run build && node test/exo-combined-smoke.mjs [natural|simple]
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { deflateSync, crc32 } from "node:zlib";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => { if (ok) passed += 1; else failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await Promise.resolve().then(probe).catch(() => false)) return true;
  return false;
}

const SHELF_ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const REVIEWER_ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAW";
const marker = (id) => `<!-- maginalia:quote-ref v1 {"quoteId":"${id}","mode":"normal"} -->`;
const MANUSCRIPT = [
  "# 本稿", "", "漱石は明治を描いた^[その場に書く注。]と言われる。", "", "《《言葉》》に傍点を付ける。", "",
  "<<この段落は字下げしない。", "", "| 年 | 出来事 |", "|---|---|", "| 1868 | 明治改元 |", "", "![[assets/図版.png|50%]]", "",
  marker(SHELF_ANN), "", "中の段落。", "", marker(REVIEWER_ANN), "", "後の段落。", ""
].join("\n");

function png(width, height) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x66)]);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}

async function prepare(root, exo) {
  const project = path.join(root, "研究");
  const shelf = path.join(root, "shelf");
  const profile = path.join(root, "profile");
  const json = async (name, value) => { await mkdir(path.dirname(path.join(shelf, name)), { recursive: true }); await writeFile(path.join(shelf, name), `${JSON.stringify(value)}\n`, "utf8"); };
  const base = { version: "0.4", get: { date: "202612240900" } };
  const bookId = "book:01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const source = { id: bookId, kind: "bookwithoutisbn" };
  await mkdir(path.join(project, "assets"), { recursive: true });
  await writeFile(path.join(project, "本稿.md"), MANUSCRIPT, "utf8");
  await writeFile(path.join(project, "assets", "図版.png"), png(400, 200));
  await json("library.json", { type: "library", version: "0.1", name: "試験の本棚", booksPath: "books", annotationsPath: "annotations" });
  await writeFile(path.join(shelf, "shelf.magi"), `version = 1\ntype = shelf\nid = ${randomUUID()}\n`, "utf8");
  await json("books/book.json", { ...base, type: "book", id: bookId, source: { kind: "bookwithoutisbn" }, title: "配布資料", authors: ["山田太郎"] });
  await json("annotations/shelf.json", { ...base, type: "annotation", id: SHELF_ANN, source, quote: "誤った引用文。", location: { page: 3 } });
  await json("annotations/reviewer.json", {
    ...base, type: "annotation", id: REVIEWER_ANN, source, quote: "レビュワーから来た引用。",
    deviceMetadata: { maginaliaReviewer: { version: 2, annotationId: "123e4567-e89b-42d3-a456-426614174000", digest: "sha256:smoke" } }
  });
  await mkdir(profile, { recursive: true });
  await mkdir(path.join(profile, "settings"));
  await writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": exo }, keybindings: { overrides: {} } }), "utf8");
  await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
  const urls = ["  urls:", "    github: null", "    homepage: null", "    other: []", ""];
  await writeFile(path.join(profile, "shelf_location.yml"), ["version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, ...urls, "public_shelf:", "  registry: null", ...urls].join("\n"), "utf8");
  return { project, profile };
}

async function runScreen(exo) {
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-combined-"));
  const { project, profile } = await prepare(root, exo);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  const say = (name) => `${exo}: ${name}`;
  try {
    const page = await firstAppWindow(app);
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
    const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, `${exo}-${name}.png`) }); } };
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(1500);
    await app.evaluate(({ BrowserWindow, dialog }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setBounds({ x: 0, y: 0, width: 1500, height: 950 });
      globalThis.__picked = [];
      dialog.showOpenDialog = async () => ({ canceled: globalThis.__picked.length === 0, filePaths: globalThis.__picked });
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
    });
    const palette = async (query) => {
      await page.keyboard.press("Control+Shift+P");
      await page.locator(".command-palette input").first().fill(`>${query}`);
      await page.waitForTimeout(400);
      await page.keyboard.press("Enter");
    };
    await page.evaluate((id) => window.localStorage.setItem("maginalia.exo.active.v1", id), exo);
    await page.reload();
    const screen = page.locator(`.exo-${exo}`);
    await screen.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await app.evaluate((_electronModule, folder) => { globalThis.__picked = [folder]; }, project);
    await palette("maginalia.project.open");
    await page.locator(`.exo-${exo}-row:visible, .exo-${exo}-row-face:visible`).filter({ hasText: "本稿" }).first().click();
    await app.evaluate(() => { globalThis.__picked = []; });
    const mark = (scheme) => page.evaluate(async ([selector, wanted]) => {
      const root = document.documentElement;
      const before = root.dataset.themeScheme;
      root.dataset.themeScheme = wanted;
      const style = getComputedStyle(document.querySelector(selector), "::before");
      const image = new Image();
      image.src = /url\("(.+?)"\)/u.exec(style.backgroundImage)?.[1] ?? "";
      const seen = { width: parseFloat(style.width), opacity: getComputedStyle(document.querySelector(selector)).opacity };
      root.dataset.themeScheme = before;
      await image.decode().catch(() => undefined);
      return { ...seen, src: image.src, loaded: image.naturalWidth > 0 };
    }, [exo === "natural" ? ".exo-natural-brand" : ".exo-simple-steps", scheme]);
    const [light, dark] = [await mark("light"), await mark("dark")];
    check(say("the logo mark is in the header, with its own picture for dark themes"),
      light.loaded && dark.loaded && light.src !== dark.src && light.width >= 24 && light.opacity === "1", JSON.stringify([light.width, light.opacity, light.loaded, dark.loaded]));
    const editor = screen.locator(".maginalia-cm6 .cm-content");
    check(say("the manuscript opens in CodeMirror"), await until(async () => (await editor.innerText()).includes("漱石は明治")));

    check(say("a note shows its number"), await until(async () => (await editor.locator(".cm-mg-note-call").first().innerText()) === "注1"));
    check(say("bouten are drawn"), await until(async () => /dot/u.test(await editor.locator(".cm-mg-bouten").first().evaluate((node) => getComputedStyle(node).textEmphasisStyle))));
    check(say("a table is drawn as a table"), await until(async () => await editor.locator(".cm-md-table").count() === 1));
    check(say("the image itself is drawn at its size"), await until(() => editor.locator("img:not(.cm-widgetBuffer)").first().evaluate((node) => {
      const line = node.closest(".cm-line, .cm-content").getBoundingClientRect().width;
      return node.naturalWidth === 400 && Math.abs(node.getBoundingClientRect().width / line - 0.5) < 0.08;
    })));
    check(say("字下げなし shows its label"), await until(async () => (await editor.innerText()).includes("字下げなし")));
    check(say("both quotations resolve"), await until(async () => (await editor.innerText()).includes("誤った引用文。") && (await editor.innerText()).includes("レビュワーから来た引用。")), await editor.innerText());
    await shot("editor");

    const menuOnQuote = async (text) => {
      const quotation = editor.locator(".cm-mg-quote", { hasText: text }).first();
      // Linux opens the menu on the press, before the cursor has moved; Windows on the release. So the cursor goes first.
      await quotation.click();
      await page.waitForTimeout(400);
      await quotation.click({ button: "right" });
      const item = page.locator('[role="menuitem"]:visible', { hasText: "この引用の誤りを直す" }).first();
      await item.waitFor();
      await item.click();
    };
    await menuOnQuote("誤った引用文。");
    const dialog = page.locator("dialog.quote-correction-dialog");
    check(say("a right-click on a Shelf quotation opens the correction"), await until(() => dialog.isVisible()));
    await shot("correction");
    await page.keyboard.press("Escape");

    const inReviewer = (code) => app.evaluate(async ({ webContents }, source) => {
      const view = webContents.getAllWebContents().find((contents) => /^http:\/\/(127\.0\.0\.1|localhost):/u.test(contents.getURL()));
      return view === undefined ? null : view.executeJavaScript(source);
    }, code);
    const saysMissing = 'document.querySelector("#notice")?.hidden === false && document.body.innerText.includes("この引用は、この Reviewer の記録に見つかりません")';
    await menuOnQuote("レビュワーから来た引用。");
    check(say("a Reviewer quotation opens the Reviewer at that quotation"), await until(() => inReviewer(saysMissing), 60_000));
    await shot("reviewer");
    if (exo === "natural") {
      check(say("the Reviewer has a window of its own"), app.windows().some((window) => window.url().includes("window.html")));
      await inReviewer('document.querySelector("#notice").hidden = true; true');
      await menuOnQuote("レビュワーから来た引用。");
      check(say("an open Reviewer goes to the quotation as well"), await until(() => inReviewer(saysMissing), 15_000));
    }
    await palette("エディターに戻る");
    await page.waitForTimeout(1000);

    await palette(exo === "natural" ? "機能の一覧" : "すべての機能");
    await page.waitForTimeout(1200);
    const words = await page.evaluate((selector) => document.querySelector(selector).textContent, `.exo-${exo}`);
    check(say("the list of functions has the image and indent commands"), ["画像の大きさと揃え", "この段落は字下げしない", "傍点を付ける", "本棚で選んだ引用の誤りを直す"].every((text) => words.includes(text)), words.slice(0, 400));
    check(say("the Research Table has one name"), words.includes("Research Table") && !words.includes("Workdesk"), words.match(/.{0,20}Workdesk.{0,20}/u)?.[0] ?? "no Research Table");
    await shot("functions");
    check(say("the manuscript is unchanged"), await readFile(path.join(project, "本稿.md"), "utf8") === MANUSCRIPT);
    check(say("no page errors"), errors.length === 0, errors.join(" / "));
  } catch (error) {
    await app.windows()[0]?.screenshot({ path: path.join(process.env.SHOTS ?? tmpdir(), `${exo}-failed.png`) }).catch(() => undefined);
    check(say("ran to the end"), false, error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error));
  } finally {
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

for (const exo of ["natural", "simple"]) if (process.argv[2] === undefined || process.argv[2] === exo) await runScreen(exo);
process.stdout.write(`${failed === 0 ? "MAGINALIA_EXO_COMBINED_SMOKE_OK" : "MAGINALIA_EXO_COMBINED_SMOKE_FAILED"} ${passed}/${passed + failed}\n`);
process.exitCode = failed === 0 ? 0 : 1;
