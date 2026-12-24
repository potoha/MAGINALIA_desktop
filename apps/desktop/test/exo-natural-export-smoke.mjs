// Real Electron smoke for design 4.6 (P2): the same manuscript, previewed under classic and under natural, gives the same
// export HTML (styles included). For each exo the app starts in a temporary profile with a temporary manuscript
// (heading, body, quotation, ruby, note; Japanese), the exo is chosen through maginalia.exo.active.v1, the read-only
// export preview ("プレビュー（読み取り専用）", the flow layout) is opened through the command palette, and the HTML the
// preview hands to its iframe (iframe.srcdoc) is read back. The two strings must be identical.
// Not covered (NOT VERIFIED here): the page-layout view (印刷ビュー, Vivliostyle), PDF and DOCX files.
// No real user data is touched. Results are PASS / FAIL / NOT VERIFIED.
//
// Usage: npm run build && node test/exo-natural-export-smoke.mjs [--json <file>]
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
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

const STORAGE_KEY = "maginalia.exo.active.v1";
const jsonIndex = process.argv.indexOf("--json");
const jsonPath = jsonIndex > 0 ? process.argv[jsonIndex + 1] : null;
const FIXTURE = [
  "# 第一章　方法",
  "",
  "本文には*強調*があります。",
  "",
  "(漢字)[かん|じ]のルビと、注^[_脚注の本文]を含む段落。",
  "",
  '<!-- maginalia:quote-ref v1 {"annotationId":"smoke-annotation-1","quoteId":"smoke-quote-1"} -->',
  "",
  "末尾の段落"
].join("\n") + "\n";

const results = [];
function check(name, status, detail = "") {
  results.push({ name, status, detail });
  process.stdout.write(`${status} ${name}${detail ? ` — ${detail}` : ""}\n`);
}
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);

/** Starts the app in its own temporary profile, runs the preview under `exo`, returns { html, exoUp }. */
async function previewUnder(exo, root) {
  const profile = path.join(root, `profile-${exo}`);
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const fixture = path.join(root, `原稿-${exo}.md`);
  await writeFile(fixture, FIXTURE, "utf8");
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath, "--smoke-editor", fixture] });
    const page = await firstAppWindow(app);
    await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(1500);
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1500, 950); w.center(); });
    // The exo is read at start-up: write the choice, then reload (the fixture is opened again below).
    await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [STORAGE_KEY, exo]);
    await page.reload();
    await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
    if (exo === "natural") await page.waitForSelector(".exo-natural", { timeout: 30_000 });
    await page.waitForTimeout(1500);
    const exoUp = await page.evaluate(() => ({ natural: document.querySelector(".exo-natural") !== null, stored: window.localStorage.getItem("maginalia.exo.active.v1") }));
    await page.waitForSelector(".maginalia-cm6", { timeout: 30_000 });
    let opened = false;
    for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
      await page.evaluate(() => document.querySelector("#open-markdown").click());
      opened = await page.waitForFunction(() => document.querySelector(".maginalia-cm6 .cm-content")?.textContent?.includes("第一章"), undefined, { timeout: 1_500 }).then(() => true, () => false);
    }
    if (!opened) throw new Error(`the fixture did not open under ${exo}`);
    const input = page.locator(".command-palette input").first();
    await page.keyboard.press("Control+Shift+P");
    await input.waitFor({ timeout: 10_000 });
    await input.fill("プレビュー（読み取り専用）");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    const iframe = page.locator("#export-preview iframe.export-preview-frame");
    await iframe.waitFor({ state: "attached", timeout: 20_000 });
    if (process.env.SMOKE_DEBUG) {
      process.stdout.write(`DEBUG ${exo} ${JSON.stringify(await page.evaluate(() => {
        const preview = document.querySelector("#export-preview");
        const rect = preview?.getBoundingClientRect();
        return { hidden: preview?.hidden, display: preview ? getComputedStyle(preview).display : null, rect: rect ? [rect.width, rect.height] : null, win: [innerWidth, innerHeight] };
      }))}\n`);
    }
    // The HTML is read from srcdoc (what the preview hands to its iframe), so the iframe need not be laid out.
    await page.waitForFunction(() => document.querySelector("#export-preview iframe.export-preview-frame")?.getAttribute("srcdoc")?.includes("<h1"), undefined, { timeout: 15_000 });
    const html = await iframe.getAttribute("srcdoc");
    await page.waitForTimeout(1500);
    const size = await page.evaluate(() => { const rect = document.querySelector("#export-preview")?.getBoundingClientRect(); return rect ? [Math.round(rect.width), Math.round(rect.height)] : null; });
    return { html: html ?? "", exoUp, size };
  } finally {
    await app?.close().catch(() => undefined);
  }
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-exo-natural-export-smoke-"));
const exitCode = await (async () => {
  try {
    const classic = await previewUnder("classic", root);
    const natural = await previewUnder("natural", root);
    check("classic run: natural is not mounted", classic.exoUp.natural === false ? "PASS" : "FAIL", JSON.stringify(classic.exoUp));
    check("natural run: natural is mounted", natural.exoUp.natural === true ? "PASS" : "FAIL", JSON.stringify(natural.exoUp));
    const sane = (html) => html.includes("第一章") && html.includes("<ruby") && html.includes("末尾の段落") && html.includes("<style");
    process.stdout.write(`INFO preview host size after 1.5s (classic / natural): ${JSON.stringify(classic.size)} / ${JSON.stringify(natural.size)}\n`);
    check("both previews are real export HTML (heading, ruby, tail paragraph, style)", sane(classic.html) && sane(natural.html) ? "PASS" : "FAIL", `classic ${classic.html.length} chars, natural ${natural.html.length} chars`);
    check("the preview HTML does not mention exo variables", /--(?:exo|dv|spectrum|mod|preview)-/u.test(classic.html + natural.html) ? "FAIL" : "PASS");
    const same = classic.html === natural.html;
    check("classic and natural give the same export preview HTML (styles included)", same && classic.html.length > 0 ? "PASS" : "FAIL", `classic ${sha(classic.html)} / natural ${sha(natural.html)}`);
    if (!same) {
      let i = 0;
      while (i < classic.html.length && classic.html[i] === natural.html[i]) i += 1;
      process.stdout.write(`first difference at ${i}: classic "${classic.html.slice(Math.max(0, i - 40), i + 80)}" / natural "${natural.html.slice(Math.max(0, i - 40), i + 80)}"\n`);
    }
    check("page-layout view (印刷ビュー), PDF and DOCX files", "NOT VERIFIED", "this smoke compares the flow-layout preview HTML only");
    return results.some((r) => r.status === "FAIL") ? 1 : 0;
  } catch (error) {
    check("smoke ran to the end", "FAIL", String(error?.stack ?? error));
    return 1;
  } finally {
    if (jsonPath) await writeFile(jsonPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
})();
process.exit(exitCode);
