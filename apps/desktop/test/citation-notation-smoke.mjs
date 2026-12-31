// Real Electron smoke for 0.2.16 表記の自動補完 (#123 §4, CNT-01, CNT-02, CNT-03, CNT-04, CNT-05, CNT-06): open a Project whose manuscript already
// holds QuoteRefs (a trial Private Shelf in a temp folder, not the real one), export Markdown with each citation
// notation, reorder the chapters in the editor and export again. The forms (初出・短縮・前掲・同上・1911a/b) must
// follow the order of the text, and the manuscript markers must stay as they are.
// Usage: npm run build && node test/citation-notation-smoke.mjs [--json <file>] [--keep] [--shots <dir>]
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
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const jsonOut = arg("--json");
const shotsDir = arg("--shots");
const keep = process.argv.includes("--keep");

function isbn13(body12) {
  const sum = [...body12].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return body12 + String((10 - (sum % 10)) % 10);
}
// Out-of-copyright works (青空文庫). 「現代日本の開化」と「道楽と職業」は同じ著者・同じ年（1911）→ 1911a / 1911b.
const QUOTES = [
  { n: 1, title: "私の個人主義", authors: ["夏目漱石"], publisher: "青空文庫", year: 1914, page: 12, quote: "私はこの自己本位という言葉を自分の手に握ってから大変強くなりました。" },
  { n: 2, title: "私の個人主義", authors: ["夏目漱石"], publisher: "青空文庫", year: 1914, page: 13, quote: "自己本位", same: 1 },
  { n: 3, title: "現代日本の開化", authors: ["夏目漱石"], publisher: "青空文庫", year: 1911, page: 5, quote: "日本の現代の開化は外発的である。" },
  { n: 4, title: "学問のすゝめ", authors: ["福沢諭吉"], publisher: "青空文庫", year: 1872, page: 1, quote: "天は人の上に人を造らず人の下に人を造らずと言えり。" },
  { n: 5, title: "道楽と職業", authors: ["夏目漱石"], publisher: "青空文庫", year: 1911, page: 2, quote: "職業というものは要するに人のためにするものだ。" }
].map((q) => ({ ...q, isbn: isbn13(`97800000002${q.same ?? q.n}`), id: `ann:01HZX8K3M2Q7W9V4T6R5N0P2B${q.n}` }));

async function createTrialShelf(shelfRoot) {
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "試し用の本棚", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  for (const q of QUOTES) {
    const book = { type: "book", version: "0.1", id: `isbn:${q.isbn}`, isbn13: q.isbn, title: q.title, authors: q.authors, publisher: q.publisher, year: q.year };
    await writeFile(path.join(shelfRoot, "books", `${q.isbn}.json`), `${JSON.stringify(book)}\n`, "utf8");
    await writeFile(path.join(shelfRoot, "annotations", `annotation-${q.n}.json`), `${JSON.stringify({
      type: "annotation", version: "0.1", id: q.id, source: `isbn:${q.isbn}`, location: { page: q.page }, quote: q.quote,
      deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: `cnt-annotation-${q.n}`, digest: `sha256:cnt-${q.n}` } }
    })}\n`, "utf8");
  }
}

async function writeShelfLocation(userDataRoot, shelfRoot) {
  await mkdir(userDataRoot, { recursive: true });
  await writeFile(path.join(userDataRoot, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelfRoot)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");
}

const inline = (n) => `<!-- maginalia:quote-ref v2 {"quoteId":"${QUOTES[n - 1].id}","mode":"normal","display":"inline"} -->`;
const CH1 = `## 第一章　漱石\n\n漱石は${inline(1)}と言う。続けて${inline(2)}とも言う。\n\n`;
const CH2 = `## 第二章　福沢\n\n福沢は${inline(4)}と書いた。漱石は${inline(3)}と見た。\n\n`;
const CH3 = `## 第三章　ふたたび漱石\n\n再び${inline(1)}。また${inline(5)}。そして${inline(3)}。\n`;
const MANUSCRIPT = `# 近代日本の「自己」\n\n${CH1}${CH2}${CH3}`;
const REORDERED = `# 近代日本の「自己」\n\n${CH2}${CH1}${CH3}`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail ?? "") });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ""}\n`);
}
const shot = async (page, name) => { if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, name) }).catch(() => undefined); } };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-citation-notation-smoke-"));
let app;
try {
  const shelfRoot = path.join(root, "本棚");
  const projectRoot = path.join(root, "期末レポート");
  const profile = path.join(root, "profile");
  await createTrialShelf(shelfRoot);
  await writeShelfLocation(profile, shelfRoot);
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  await mkdir(projectRoot, { recursive: true });
  const manuscript = path.join(projectRoot, "本稿.md");
  await writeFile(manuscript, MANUSCRIPT, "utf8");
  const outDir = path.join(root, "書き出し");
  await mkdir(outDir, { recursive: true });

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const extra = process.platform === "linux" ? ["--no-sandbox"] : [];
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [...extra, `--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (m) => process.stdout.write(`CONSOLE ${m.type()} ${m.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await app.evaluate(({ dialog }, folder) => {
    globalThis.__cntSave = null;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    dialog.showSaveDialog = async () => ({ canceled: globalThis.__cntSave === null, filePath: globalThis.__cntSave ?? undefined });
  }, projectRoot);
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
  const exportMarkdown = async (name) => {
    const file = path.join(outDir, name);
    await app.evaluate((_e, f) => { globalThis.__cntSave = f; }, file);
    await palette("Export Markdown");
    const ok = await (async () => {
      for (let i = 0; i < 60; i += 1) {
        try { return await readFile(file, "utf8"); } catch { await page.waitForTimeout(250); }
      }
      return null;
    })();
    return ok;
  };
  const setNotation = async (value) => {
    await palette("設定");
    const select = page.locator('select[data-setting-id="maginalia.export.citation-notation"]');
    const found = await select.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    if (found) {
      await select.scrollIntoViewIfNeeded().catch(() => undefined);
      await select.selectOption(value);
      await page.waitForTimeout(400);
    }
    await shot(page, `cnt-settings-${value}.png`);
    await palette("設定を閉じる");
    return found;
  };

  await palette("Open Project");
  check("the Project opens", await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 }).then(() => true, () => false));
  await page.getByText("本稿.md", { exact: true }).first().click();
  check("the manuscript opens", await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("第一章"), undefined, { timeout: 15_000 }).then(() => true, () => false));

  // Default (D-CNT-01): author-date.
  const a = await exportMarkdown("1-著者年.md");
  check("CNT-01 Markdown export with the default notation writes a file", a !== null);
  const full1 = "（夏目漱石『私の個人主義』青空文庫、1914年、p.12）";
  check("CNT-02 the first occurrence is the full form", a?.includes(`「私はこの自己本位という言葉を自分の手に握ってから大変強くなりました。」${full1}`), a?.split("\n").find((l) => l.startsWith("漱石は")));
  check("CNT-04 author-date does not use 同上: the same source right after is 著者 年 with the new page", a?.includes("「自己本位」（夏目漱石 1914、p.13）") && !a?.includes("同上"));
  check("CNT-02 a later occurrence after another source is short (author-date)", a?.includes("（夏目漱石 1914、p.12）"), a?.split("\n").find((l) => l.startsWith("再び")));
  check("CNT-02 same author and year are told apart as 1911a / 1911b", a?.includes("「日本の現代の開化は外発的である。」（夏目漱石 1911a、p.5）"), a?.split("\n").find((l) => l.startsWith("再び")));
  check("CNT-01 no QuoteRef marker or annotation id reaches the export", a !== null && !a.includes("maginalia:quote-ref") && !a.includes("ann:"));

  // 前掲方式.
  check("CNT-06 the settings panel offers 引用の出典の表記", await setNotation("ibid"));
  const b = await exportMarkdown("2-前掲.md");
  check("CNT-03 前掲方式 writes 著者、前掲書", b?.includes("（夏目漱石、前掲書、p.12）") && b?.includes("（夏目漱石、前掲書、p.5）"), b?.split("\n").find((l) => l.startsWith("再び")));

  // Reorder the chapters in the editor (第二章 first), export again with 前掲方式.
  const editor = page.locator(".maginalia-cm6 .cm-content").first();
  if (await editor.count() > 0) {
    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.insertText(REORDERED);
    await page.waitForTimeout(500);
  }
  const c = await exportMarkdown("3-並べ替え後.md");
  const fukuzawaFirst = c?.includes("「天は人の上に人を造らず人の下に人を造らずと言えり。」（福沢諭吉『学問のすゝめ』青空文庫、1872年、p.1）");
  const kaikaFull = c?.includes("「日本の現代の開化は外発的である。」（夏目漱石『現代日本の開化』青空文庫、1911年、p.5）");
  const kaikaIndexFull = c === null || c === undefined ? -1 : c.indexOf("『現代日本の開化』");
  const kojinIndexFull = c === null || c === undefined ? -1 : c.indexOf("『私の個人主義』");
  check("CNT-05 after reordering, the forms follow the new order (第二章 now holds the first full forms)", fukuzawaFirst && kaikaFull && kaikaIndexFull >= 0 && kaikaIndexFull < kojinIndexFull, c?.split("\n").filter((l) => l.includes("」（")).join(" / "));
  check("CNT-04 in 前掲方式, 同上 still follows within the moved chapter", c?.includes("「自己本位」（同上、p.13）"));

  // Full notation never shortens.
  check("CNT-06 the notation can be set to 毎回完全な形", await setNotation("full"));
  const d = await exportMarkdown("4-毎回完全.md");
  check("CNT-06 毎回完全な形 repeats the full form", d !== null && (d.match(/『私の個人主義』青空文庫、1914年/gu) ?? []).length === 3 && !d.includes("同上"));

  const onDisk = await readFile(manuscript, "utf8");
  check("CNT-01 the manuscript on disk keeps its QuoteRef markers and no provenance text", onDisk.includes(inline(1)) && !onDisk.includes("（同上") && !onDisk.includes("前掲書"));
  await shot(page, "cnt-after.png");
  check("smoke ran to completion", true);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (jsonOut) await writeFile(jsonOut, `${JSON.stringify(results, null, 2)}\n`, "utf8");
  if (!keep) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  else process.stdout.write(`kept: ${root}\n`);
}
const failed = results.filter((r) => !r.ok);
process.stdout.write(`${results.length - failed.length}/${results.length} PASS\n`);
process.exit(failed.length === 0 ? 0 : 1);
