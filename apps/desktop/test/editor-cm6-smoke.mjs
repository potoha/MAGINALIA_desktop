// SYN-05, SYN-06, SYN-07: the retreat key, half-width and the marks on the real screen.
// Real Electron smoke for the CodeMirror editor (0.2.5; the only engine since Monaco was removed, #72). Driven by Playwright's Electron support so that real
// PRV-08: the editor still shows a quotation as a widget.
// Requirements: EDT-01, EDT-03, EDT-04, EDT-05, EDT-06, EDT-07, EDT-09, EDT-12 (specs/cm6-editor.md).
// keyboard events and Chromium IME composition (CDP Input.imeSetComposition) reach the editor.
// Usage: npm run build && node test/editor-cm6-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
// Playwright is not a dependency of the app: the container has it globally; elsewhere install
// playwright-core next to the clone (`npm install --no-save playwright-core`), no browser download needed.
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();

const shotsIndex = process.argv.indexOf("--shots");
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;
const QUOTE = '<!-- maginalia:quote-ref v1 {"annotationId":"smoke-annotation-1","quoteId":"smoke-quote-1"} -->';
const SYNCED = '<!-- maginalia:synced-block v1 {"target":"1.md"} -->';
const FIXTURE = [
  "﻿# 第一章　方法",
  "",
  "本文には*強調*と**太字**と[リンク](https://example.com)があります。",
  "",
  "## 一・一　資料",
  "",
  "(漢字)[かん|じ]のルビと、注^[_脚注の本文]を含む段落。",
  "",
  QUOTE,
  "",
  SYNCED,
  "",
  "%%退避した段落",
  "",
  "全角のＡＢＣ１２３を半角にする。",
  "",
  "末尾の段落"
].join("\r\n") + "\r\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-editor-smoke-"));
const fixture = path.join(root, "日本語の原稿.md");
await writeFile(fixture, FIXTURE, "utf8");
let app;
try {
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: path.join(root, "profile") };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: electronExecutable,
    cwd: desktopRoot,
    env,
    args: [`--user-data-dir=${path.join(root, "profile")}`, mainPath, "--smoke-editor", fixture]
  });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  if (process.env.SMOKE_DEBUG) page.on("pageerror", (error) => process.stdout.write(`PAGEERROR ${error.message}\n`));
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  const palette = async (title) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(title);
    await page.waitForTimeout(150);
    if (process.env.SMOKE_DEBUG) process.stdout.write(`PALETTE ${title}: ${(await page.locator(".command-palette").first().innerText()).slice(0, 200).replace(/\n/gu, " / ")}\n`);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
  };
  const save = async () => {
    await page.keyboard.press("Control+S");
    await page.waitForTimeout(800);
    return readFile(fixture, "utf8");
  };

  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  // The button exists before the renderer finished wiring its commands; retry the click until the file opens.
  let opened = false;
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    opened = await page.waitForFunction(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("第一章"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  if (!opened) throw new Error(`the fixture did not open: ${await page.evaluate(() => [document.querySelector("#open-markdown")?.disabled, document.querySelector("#document-status, .status")?.textContent, document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.slice(0, 80)].join(" | "))}`);
  check("the editor is CodeMirror and nothing else", await page.locator(".maginalia-cm6").count() === 1 && await page.locator("#editor > *").count() === 1);

  const content = page.locator(".maginalia-cm6 .cm-content");
  // Put the cursor on the last line so no construct is revealed.
  await content.click();
  await page.keyboard.press("Control+End");
  await page.waitForTimeout(200);

  if (process.env.SMOKE_DEBUG) process.stdout.write(await page.evaluate(() => document.querySelector("#editor").outerHTML.slice(0, 3000)) + "\n");
  const h1 = page.locator(".cm-line.cm-md-h1").first();
  check("heading styled and its # hidden", await h1.count() === 1 && !(await h1.innerText()).startsWith("#"), JSON.stringify(await h1.innerText()));
  check("emphasis marks hidden", (await page.locator(".cm-md-em").first().innerText()) === "強調");
  check("link shows its label only", (await page.locator(".cm-md-link").first().innerText()) === "リンク" && !(await content.innerText()).includes("https://example.com"));
  const ruby = page.locator("ruby.cm-mg-ruby");
  check("ruby rendered (mono ruby)", await ruby.count() === 1 && await ruby.locator("rt").count() === 2);
  check("note call shown for ^[_…]", (await page.locator(".cm-mg-note-call").first().innerText()) === "脚注1");
  check("QuoteRef shown as one widget", await page.locator(".cm-mg-quote").count() === 1);
  // 0.2.16: a Synced Block marker that fills its line is a block card, not just the label. Outside a Project (this smoke opens one
  // file) it cannot resolve, so it must say so; the marker text itself stays untouched (the round trip below).
  await page.waitForSelector('.cm-mg-synced-card[data-synced-state="unresolved"]', { timeout: 5_000 }).catch(() => undefined);
  check("Synced Block shown as one read-only card", await page.locator(".cm-mg-synced-card").count() === 1 && await page.locator(".cm-mg-synced-card .cm-mg-synced-message").count() === 1);
  check("retreated paragraph marked", await page.locator(".cm-line.cm-mg-retreat").count() === 1);
  const depthUnderH2 = await page.locator('.cm-line[data-outline-depth="2"]').count();
  check("outline indent: body under ## is at depth 2", depthUnderH2 >= 1, `${depthUnderH2} lines`);

  // Round trip: a typed and erased character, then save; the bytes (BOM, CRLF, markers) must not change.
  await page.keyboard.type("あ");
  await page.keyboard.press("Backspace");
  const roundTrip = await save();
  check("round trip keeps the file byte-identical (BOM, CRLF, markers)", roundTrip === FIXTURE, roundTrip === FIXTURE ? "" : JSON.stringify(roundTrip.slice(0, 120)));

  // QuoteRef is atomic: one Backspace right after it removes the whole marker; one undo restores it.
  const quoteLine = page.locator(".cm-line", { has: page.locator(".cm-mg-quote") });
  await quoteLine.click({ position: { x: (await quoteLine.boundingBox()).width - 4, y: 8 } });
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(150);
  const afterDelete = await save();
  check("QuoteRef deleted as one unit", !afterDelete.includes("maginalia:quote-ref") && afterDelete.includes("末尾の段落"));
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(150);
  check("one undo restores the QuoteRef", await page.locator(".cm-mg-quote").count() === 1);
  const restored = await save();
  check("file after undo equals the original", restored === FIXTURE);

  // IME: compose 「 with the real Chromium IME path, commit it, then type inside and step out with Enter.
  await content.click();
  await page.keyboard.press("Control+End");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "「", selectionStart: 1, selectionEnd: 1 });
  await page.waitForTimeout(100);
  await cdp.send("Input.insertText", { text: "「" });
  await page.waitForTimeout(200);
  await cdp.send("Input.imeSetComposition", { text: "あいう", selectionStart: 3, selectionEnd: 3 });
  await page.waitForTimeout(100);
  await cdp.send("Input.imeSetComposition", { text: "愛う", selectionStart: 2, selectionEnd: 2 });
  await page.waitForTimeout(100);
  await cdp.send("Input.insertText", { text: "愛う" });
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await page.waitForTimeout(200);
  const ime = await save();
  check("IME 「 is completed with 」 after commit, typing stays inside", ime.includes("末尾の段落\r\n「愛う」"), JSON.stringify(ime.slice(-30)));
  check("Enter steps over the auto-inserted 」 (no line break)", ime.endsWith("「愛う」x"), JSON.stringify(ime.slice(-12)));
  await page.keyboard.press("Backspace");

  // ASCII auto-pair through closeBrackets.
  await page.keyboard.type("(");
  await page.waitForTimeout(100);
  const ascii = await save();
  check("ASCII ( is auto-paired", ascii.endsWith("「愛う」()"), JSON.stringify(ascii.slice(-12)));
  await page.keyboard.press("Backspace");

  // Tab indents and keeps the focus; Shift+Tab during and after it stays inside; Escape then Tab leaves (keyboard users).
  const inEditor = () => page.evaluate(() => document.activeElement?.closest(".maginalia-cm6 .cm-content") !== null);
  await page.keyboard.press("Tab");
  await page.keyboard.type("T");
  const tabbed = await save();
  check("Tab inserts spaces at the caret and typing stays in the manuscript", tabbed.endsWith("「愛う」  T") && await inEditor(), JSON.stringify(tabbed.slice(-12)));
  for (let index = 0; index < 3; index += 1) await page.keyboard.press("Backspace");
  await page.keyboard.press("Shift+Tab");
  check("Shift+Tab on an unindented line keeps the focus", await inEditor());
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await page.waitForTimeout(100);
  // A real IME reports its keys as keyCode 229 while composing.
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 229 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await cdp.send("Input.insertText", { text: "課" });
  await page.waitForTimeout(200);
  const composed = await save();
  check("Tab during an IME composition does not indent", composed.endsWith("「愛う」課"), JSON.stringify(composed.slice(-12)));
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  // The first stop can be a Synced Block card or its button inside the manuscript; plain Tab goes on from there.
  let steps = 0;
  do { await page.keyboard.press("Tab"); steps += 1; } while (steps < 5 && await inEditor());
  check("Escape then Tab moves the focus out of the editor", !(await inEditor()) && (await save()).endsWith("「愛う」"), `${steps} Tab`);
  await content.click();
  await page.keyboard.press("Control+End");

  // %% toggle with the default shortcut on the current paragraph.
  await page.keyboard.press("Control+Shift+Digit5");
  await page.waitForTimeout(200);
  const retreat = await save();
  check("Ctrl+Shift+5 retreats the paragraph (%%)", retreat.endsWith("%%末尾の段落\r\n「愛う」"), JSON.stringify(retreat.slice(-16)));
  await page.keyboard.press("Control+Shift+Digit5");
  await page.waitForTimeout(200);

  // Half-width on a selection through the palette.
  const target = page.locator(".cm-line", { hasText: "全角の" });
  // Count from the start of the line: the line can wrap, and End then stops at the wrap point.
  await target.click({ position: { x: 4, y: 8 } });
  await page.keyboard.press("Home");
  for (let index = 0; index < 3; index += 1) await page.keyboard.press("ArrowRight");
  for (let index = 0; index < 6; index += 1) await page.keyboard.press("Shift+ArrowRight");
  // Windows (2026-12-08) left the text unchanged here; record what was selected and what the palette offered.
  await page.waitForTimeout(300);
  const halfSelection = await page.evaluate(() => String(window.getSelection()));
  await page.keyboard.press("Control+Shift+P");
  const halfInput = page.locator(".command-palette input").first();
  await halfInput.waitFor({ timeout: 5_000 });
  await halfInput.fill("選択範囲を半角にする");
  await page.waitForTimeout(400);
  const halfPalette = (await page.locator(".command-palette").first().innerText()).slice(0, 80).replace(/\n/gu, " / ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const half = await save();
  check("half-width command converts the selection", half.includes("全角のABC123を半角にする。"), JSON.stringify({ text: half.match(/全角の.*?。/u)?.[0], selection: halfSelection, palette: halfPalette }));

  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "cm6-live-preview.png") });

  // Outline indent off, live preview off.
  await palette("見出しに合わせた字下げを切り替え");
  check("outline indent can be turned off", await page.locator(".cm-line[data-outline-depth]").count() === 0);
  await palette("ライブプレビューを切り替え");
  check("live preview off shows raw Markdown", (await page.locator(".cm-content").innerText()).includes("# 第一章") && await page.locator(".cm-mg-quote").count() === 0);
  await palette("ライブプレビューを切り替え");
  await palette("見出しに合わせた字下げを切り替え");

  // #72: a profile that had chosen Monaco opens in CodeMirror and keeps its other editor choices.
  await page.evaluate(() => localStorage.setItem("maginalia.editor.preferences.v1", JSON.stringify({ version: 1, engine: "monaco", livePreview: false, outlineIndent: true })));
  await page.reload();
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });
  let reopened = false;
  for (let attempt = 0; attempt < 20 && !reopened; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    reopened = await page.waitForFunction(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("第一章"), undefined, { timeout: 1_500 }).then(() => true, () => false);
  }
  check("a saved Monaco choice opens in CodeMirror with live preview still off", reopened && (await page.locator(".cm-content").innerText()).includes("# 第一章"));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  // --keep leaves the temporary root in place (the device notebooks never delete anything).
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-editor-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_EDITOR_CM6_SMOKE_OK" : "MAGINALIA_EDITOR_CM6_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
