// Real Electron smoke for NTF: natural's tabs 「書き出し」「注の書式設定」, the order of a page in the print view
// NTF-01, NTF-02, NTF-03: the two tabs, the print view and the order on a page.
// PRV-05: a change of direction while the pages are still being laid out.
// (頭注, body, 脚注) in both directions, and the writing mode going back and forth, also while a long text is being
// laid out and after a restart.
// Usage: npm run build && node test/note-format-smoke.mjs [--shots <dir>]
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
const shotsIndex = process.argv.indexOf("--shots");
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;
const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-note-format-smoke-"));
const profile = path.join(root, "profile");
const short = path.join(root, "短い.md");
const long = path.join(root, "長い.md");
await mkdir(profile, { recursive: true });
if (shotsDir) await mkdir(shotsDir, { recursive: true });
await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
await writeFile(short, "# 一章\n\n本文の文^[\"頭に置く注]と続き^[_足に置く注]。\n\n末尾の段落\n", "utf8");
await writeFile(long, `# 長い章\n\n${"本文の文^[_脚注の本文]。これは試しの文です。\n\n".repeat(120)}末尾の段落\n`, "utf8");

let app;
let page;
async function start(fixture) {
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
  page = await firstAppWindow(app);
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1500, 950); w.center(); });
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural", { timeout: 30_000 });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await page.evaluate(() => document.querySelector("#open-markdown").click());
    if (await page.waitForFunction(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("本文の文"), undefined, { timeout: 1_500 }).then(() => true, () => false)) return;
  }
  throw new Error("the fixture did not open");
}
const palette = async (title) => {
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator(".command-palette input").first();
  await input.waitFor({ timeout: 5_000 });
  await input.fill(title);
  await page.waitForTimeout(250);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
};
const shot = async (name) => { if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `note-format-${name}.png`) }); };
const field = (id) => page.locator(`.exo-natural [data-field="maginalia.export.${id}"]`);
const frame = () => page.frameLocator("#export-preview iframe.export-preview-frame");
const laidOut = () => page.waitForFunction(() => /ページ$/u.test(document.querySelector(".export-preview-status")?.textContent ?? ""), undefined, { timeout: 20_000 }).then(() => true, () => false);
/** The first page: direction of its text, and the vertical place of each part, in the page's own order. */
const firstPage = () => frame().locator("html").evaluate(() => {
  const first = document.querySelector("[data-vivliostyle-page-container]");
  const text = [...(first?.querySelectorAll("p") ?? [])].find((element) => element.textContent.startsWith("本文の文"));
  const top = (selector) => { const box = first?.querySelector(selector)?.getBoundingClientRect(); return box === undefined ? null : Math.round(box.top); };
  return {
    mode: text === undefined ? null : getComputedStyle(text).writingMode,
    head: top('[data-note-band="head"]'), body: text === undefined ? null : Math.round(text.getBoundingClientRect().top),
    foot: top('[data-note-band="foot"]') ?? top('.footnote, [data-adapt-eloff] .footnote'),
    headSize: (() => { const note = first?.querySelector('[data-note-band="head"] .note-band'); return note === null || note === undefined ? null : getComputedStyle(note).fontSize; })(),
    rule: (() => { const line = first?.querySelector('[data-note-band="head"] .note-band-rule'); return line === null || line === undefined ? null : getComputedStyle(line).borderTopStyle; })()
  };
});
const until = async (test, timeout = 15_000) => {
  const end = Date.now() + timeout;
  let last = null;
  while (Date.now() < end) {
    last = await firstPage().catch(() => null);
    if (last !== null && test(last)) return { ok: true, last };
    await page.waitForTimeout(200);
  }
  return { ok: false, last };
};

try {
  await start(short);
  const tab = (id) => page.locator(`.exo-natural [data-tab-panel="${id}"]`);
  check("the 書き出し tab is there, 注の書式設定 is not until it is asked for", (await tab("export").count()) === 1 && (await tab("noteFormat").count()) === 0);
  await tab("export").click();
  await palette("印刷ビュー");
  await laidOut();
  const before = await until((now) => now.mode === "horizontal-tb" && now.head !== null);
  check("horizontal: 頭注, body and 脚注 from the top", before.ok && before.last.head < before.last.body && (before.last.foot === null || before.last.body < before.last.foot), JSON.stringify(before.last));
  await shot("horizontal");

  await field("writing-mode").selectOption("vertical");
  const vertical = await until((now) => now.mode === "vertical-rl" && now.foot !== null);
  check("vertical: 頭注, body and 脚注 from the top", vertical.ok && vertical.last.head < vertical.last.body && vertical.last.body < vertical.last.foot, JSON.stringify(vertical.last));
  await shot("vertical");
  await field("writing-mode").selectOption("horizontal");
  check("the writing mode goes back to horizontal", (await until((now) => now.mode === "horizontal-tb")).ok && await field("writing-mode").inputValue() === "horizontal");

  await page.locator('sp-action-menu.exo-natural-menu[label="表示"]').click();
  await page.waitForTimeout(500);
  await page.getByRole("menuitem", { name: /注の書式設定/u }).first().click();
  await page.waitForTimeout(500);
  check("表示 opens 注の書式設定, which is off", (await tab("noteFormat").count()) === 1 && !await field("note-format").isChecked());
  await field("note-format").check();
  await field("head-note-font-size").fill("12");
  await field("head-note-font-size").press("Tab");
  await field("note-rule").uncheck();
  const set = await until((now) => now.headSize === "16px" && now.rule === "none");
  check("its values reach the page", set.ok, JSON.stringify(set.last));
  await shot("settings");
  await field("head-note-share").fill("90");
  await field("head-note-share").press("Tab");
  await page.waitForTimeout(500);
  check("a value out of range is refused and the row goes back", await field("head-note-share").inputValue() === "20");
  await app.close();

  await start(long);
  await palette("印刷ビュー");
  await until((now) => now.mode === "horizontal-tb", 20_000);
  await palette("書き出しを縦書きに");
  await until((now) => now.mode === "vertical-rl", 20_000);
  await palette("書き出しを横書きに");
  const back = await until((now) => now.mode === "horizontal-tb", 20_000);
  check("a long text goes back to horizontal while the vertical one was still being laid out", back.ok, JSON.stringify(back.last));
  await palette("書き出しを縦書きに");
  await palette("書き出しを横書きに");
  await app.close();
  await start(short);
  await tab("export").click();
  check("horizontal is still in effect after a restart", await field("writing-mode").inputValue() === "horizontal");
} catch (error) {
  check("the smoke ran to its end", false, String(error?.stack ?? error).slice(0, 900));
  await shot("error").catch(() => undefined);
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = results.every(Boolean) ? 0 : 1;
