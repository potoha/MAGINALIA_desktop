/*
 * Builds the bundled user manual (マニュアル.pdf) from manual/*.md.
 *
 * Usage, from the repository root (needs `pandoc` on PATH and Japanese fonts):
 *   npx electron apps/desktop/scripts/build-manual-pdf.mjs
 * On a machine without a display (Linux): prefix with `xvfb-run -a`, and add --no-sandbox as root.
 *
 * The order and the parts come from manual/SUMMARY.md, which GitBook reads too.
 * It prints twice: the first pass finds each chapter's page for the contents.
 */
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow } from "electron";
import { getDocumentProxy } from "unpdf";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const manual = path.join(root, "manual");
const outputs = ["apps/desktop/packaging/manual/マニュアル.pdf", "assets/マニュアル.pdf"].map((file) => path.join(root, file));
const { version } = JSON.parse(await readFile(path.join(root, "apps/desktop/package.json"), "utf8"));
const codename = /RELEASE_CODENAME = "([^"]+)"/u.exec(await readFile(path.join(root, "apps/desktop/src/branding.ts"), "utf8"))[1];

const escapeHtml = (text) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
const chapterId = (file) => `chapter-${path.basename(file, ".md")}`;

/** `## part` and `* [title](file)` lines of SUMMARY.md, in order. */
async function readContents() {
  const rows = [];
  for (const line of (await readFile(path.join(manual, "SUMMARY.md"), "utf8")).split(/\r?\n/u)) {
    const part = /^## (.+)$/u.exec(line);
    const chapter = /^\* \[(.+)\]\((.+\.md)\)$/u.exec(line);
    if (part) rows.push({ part: part[1] });
    else if (chapter) rows.push({ title: chapter[1], file: chapter[2] });
  }
  return rows;
}

function chapterHtml(file) {
  const id = chapterId(file);
  const html = execFileSync("pandoc", ["-f", "gfm", "-t", "html5", "--wrap=none", `--id-prefix=${id}-`, path.join(manual, file)], { encoding: "utf8" });
  return `<section class="chapter" id="${id}">${html
    .replace(/<code>(?=[^<]{1,24}<\/code>)/gu, '<code class="short">')
    .replace(/href="([\w-]+\.md)"/gu, (_, target) => `href="#${chapterId(target)}"`)
    .replace(/src="images\//gu, `src="${pathToFileURL(path.join(manual, "images")).href}/`)}</section>`;
}

const css = `
  @page { size: A4; margin: 22mm 20mm 20mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #222; font: 10pt/1.75 "Noto Sans CJK JP", "BIZ UDPGothic", "Yu Gothic", sans-serif; line-break: strict; overflow-wrap: anywhere; }
  .cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; }
  .cover img { width: 120mm; }
  .cover p { margin: 6mm 0 0; font-size: 20pt; font-weight: 700; }
  .cover small { margin-top: 3mm; font-size: 12pt; }
  .contents, .chapter { break-before: page; }
  /* Keeps the text off the page edge: Chromium otherwise draws it on both pages and doubles the outline title. */
  h1 { padding-top: 2mm; }
  h1, .contents-title { margin: 0 0 7mm; padding-bottom: 2mm; border-bottom: 2.5pt solid #baff13; font-size: 20pt; line-height: 1.4; }
  h2 { margin: 9mm 0 3mm; font-size: 14.5pt; line-height: 1.45; }
  h3 { margin: 6mm 0 2mm; font-size: 11.5pt; line-height: 1.5; }
  h1, h2, h3 { break-after: avoid; }
  p, ul, ol { margin: 0 0 3mm; }
  ul, ol { padding-left: 6mm; }
  li { margin-bottom: 1mm; }
  li > p { margin-bottom: 1mm; }
  p, li { orphans: 2; widows: 2; }
  a { color: #1f4e79; text-decoration: none; }
  code { padding: 0 .3em; border-radius: 2pt; background: #f1f0ea; font: 9pt "Noto Sans Mono CJK JP", "BIZ UDGothic", Consolas, monospace; }
  pre { padding: 3mm; background: #f1f0ea; white-space: pre-wrap; }
  pre code { padding: 0; }
  table { width: 100%; margin: 0 0 4mm; border-collapse: collapse; font-size: 9pt; line-height: 1.6; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { padding: 1.4mm 2mm; border: .5pt solid #bbb; text-align: left; vertical-align: top; }
  th:first-child, td:first-child { min-width: 26mm; }
  td code.short { white-space: nowrap; }
  th { background: #f6f5ef; }
  figure { margin: 0; }
  p:has(> img), figure { margin: 3mm 0 5mm; text-align: center; break-inside: avoid; }
  figcaption { display: none; }
  .chapter img { max-width: 150mm; max-height: 95mm; border: .5pt solid #ccc; }
  .contents-title { font-weight: 700; }
  .contents .part { margin: 5mm 0 1mm; font-weight: 700; color: #666; }
  .contents a { display: flex; gap: 2mm; color: inherit; }
  .contents a i { flex: 1; border-bottom: .8pt dotted #aaa; transform: translateY(-1.4mm); }
`;

async function render(contents, pages) {
  const rows = contents.map((row) => row.part !== undefined ? `<p class="part">${escapeHtml(row.part)}</p>`
    : `<a href="#${chapterId(row.file)}"><span>${escapeHtml(row.title)}</span><i></i><span>${pages.get(row.title) ?? "00"}</span></a>`).join("");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>MAGINALIA Desktop ${version} 取扱説明書</title><style>${css}</style></head><body>
    <div class="cover"><img src="${pathToFileURL(path.join(root, "assets/splash.png")).href}" alt="MAGINALIA"><p>取扱説明書</p><small>${escapeHtml(codename)}　v${version}</small></div>
    <nav class="contents"><p class="contents-title">目次</p>${rows}</nav>
    ${contents.filter((row) => row.file !== undefined).map((row) => chapterHtml(row.file)).join("\n")}</body></html>`;
  const file = path.join(work, "manual.html");
  await writeFile(file, html, "utf8");
  await window.loadFile(file);
  const broken = await window.webContents.executeJavaScript(`document.fonts.ready.then(() => [
    ...[...document.images].filter((image) => !image.complete || image.naturalWidth === 0).map((image) => image.src),
    ...[...document.querySelectorAll('a[href^="#"]')].filter((a) => !document.getElementById(a.getAttribute("href").slice(1))).map((a) => a.getAttribute("href"))
  ])`);
  if (broken.length > 0) throw new Error(`Missing images or link targets: ${broken.join(", ")}`);
  return window.webContents.printToPDF({
    preferCSSPageSize: true, printBackground: true, generateTaggedPDF: true, generateDocumentOutline: true,
    displayHeaderFooter: true, headerTemplate: "<span></span>",
    footerTemplate: `<div style="width:100%;text-align:center;font:8px sans-serif;color:#666"><span class="pageNumber"></span></div>`
  });
}

/** Page number of every chapter, read from the outline Chromium wrote from the h1 headings. */
async function chapterPages(pdf) {
  const document = await getDocumentProxy(new Uint8Array(pdf));
  const pages = new Map();
  const visit = async (items) => {
    for (const item of items) {
      const target = typeof item.dest === "string" ? await document.getDestination(item.dest) : item.dest;
      if (target && !pages.has(item.title)) pages.set(item.title, await document.getPageIndex(target[0]) + 1);
      await visit(item.items);
    }
  };
  await visit(await document.getOutline() ?? []);
  return pages;
}

let work;
let window;

async function build() {
  work = await mkdtemp(path.join(tmpdir(), "maginalia-manual-"));
  window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  const contents = await readContents();
  const pages = await chapterPages(await render(contents, new Map()));
  const missing = contents.filter((row) => row.title !== undefined && !pages.has(row.title));
  if (missing.length > 0) throw new Error(`No page found for: ${missing.map((row) => row.title).join(", ")}`);
  const pdf = await render(contents, pages);
  await writeFile(outputs[0], pdf);
  await copyFile(outputs[0], outputs[1]);
  console.log(`MANUAL_PDF_OK ${pdf.length} bytes`);
}

// Not a top-level await: Electron emits "ready" only after this module has finished loading.
void app.whenReady().then(build).then(() => 0, (error) => {
  console.error("MANUAL_PDF_FAILED", error);
  return 1;
}).then(async (code) => {
  if (work !== undefined) await rm(work, { recursive: true, force: true });
  app.exit(code);
});
