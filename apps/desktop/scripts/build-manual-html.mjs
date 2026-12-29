/*
 * Builds the HTML user guide from manual/*.md: one page with contents, search and pictures, that needs no network.
 * The app opens it when the GitBook site cannot be reached (src/user-guide.ts).
 *
 * Usage, from the repository root (needs `pandoc` on PATH):
 *   node apps/desktop/scripts/build-manual-html.mjs            writes apps/desktop/packaging/manual/index.html (committed)
 *   node apps/desktop/scripts/build-manual-html.mjs --web DIR  writes a copy to put on the Web (web fonts, no PDF link)
 *
 * images/ beside index.html is a copy of manual/images, for development only: git ignores it, and
 * electron-builder takes the pictures from manual/images.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { manualSourceHash } from "./manual-source-hash.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const manual = path.join(root, "manual");
const webAt = process.argv.indexOf("--web");
const web = webAt >= 0;
if (web && process.argv[webAt + 1] === undefined) throw new Error("--web needs a folder.");
const output = web ? path.resolve(process.argv[webAt + 1]) : path.join(root, "apps/desktop/packaging/manual");
const { version } = JSON.parse(await readFile(path.join(root, "apps/desktop/package.json"), "utf8"));
const escapeHtml = (text) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");

const nav = [];
const chapters = [];
for (const line of (await readFile(path.join(manual, "SUMMARY.md"), "utf8")).split(/\r?\n/u)) {
  const part = /^## (.+)$/u.exec(line);
  const chapter = /^\* \[(.+)\]\((.+)\.md\)$/u.exec(line);
  if (part) nav.push(`<p>${escapeHtml(part[1])}</p>`);
  if (chapter) {
    chapters.push({ id: chapter[2], title: chapter[1] });
    nav.push(`<a href="#${chapter[2]}">${escapeHtml(chapter[1])}</a>`);
  }
}

/** Tables of three or more columns become a list of rows on a narrow screen; the CSS needs the column names there. */
function table(html) {
  const heads = [...html.matchAll(/<th[^>]*>(.*?)<\/th>/gsu)].map((match) => match[1].replace(/<.*?>/gu, ""));
  if (heads.length <= 2) return `<div class="scroll">${html}</div>`;
  const stacked = html
    .replace("<table", '<table class="stack"')
    .replace(/<tr[^>]*>.*?<\/tr>/gsu, (row) => {
      let column = 0;
      return row.replace(/<td/gu, () => `<td data-l="${escapeHtml(heads[column++])}"`);
    })
    .replace(/(<td[^>]*>)(.*?)<\/td>/gsu, "$1<div>$2</div></td>");
  return `<div class="scroll">${stacked}</div>`;
}

const sizes = new Map();
async function chapterHtml({ id }) {
  let html = execFileSync("pandoc", ["-f", "gfm", "-t", "html5", "--wrap=none", path.join(manual, `${id}.md`)], { encoding: "utf8" }).replace(/\r\n/gu, "\n");
  let heading = 0;
  html = html
    .replace(/<h([1-3])[^>]*>/gu, (_, level) => level === "1" ? "<h1>" : `<h${level} id="${id}-${++heading}">`)
    .replace(/<colgroup>.*?<\/colgroup>/gsu, "")
    .replace(/<table.*?<\/table>/gsu, table)
    .replace(/href="([\w-]+)\.md"/gu, 'href="#$1"');
  for (const [, file] of html.matchAll(/src="(images\/[^"]+)"/gu)) {
    if (!sizes.has(file)) sizes.set(file, await sharp(path.join(manual, file)).metadata());
  }
  html = html.replace(/src="(images\/[^"]+)"/gu, (_, file) => `src="${file}" width="${sizes.get(file).width}" height="${sizes.get(file).height}" loading="lazy"`);
  if (/\.md#|\.md"/u.test(html)) throw new Error(`${id}.md has a link this script cannot turn into a chapter link.`);
  return html;
}

const body = [];
for (const [index, chapter] of chapters.entries()) {
  const previous = chapters[index - 1];
  const next = chapters[index + 1];
  const pager = (previous ? `<a href="#${previous.id}"><small>前の章</small>${escapeHtml(previous.title)}</a>` : "")
    + (next ? `<a class="next" href="#${next.id}"><small>次の章</small>${escapeHtml(next.title)}</a>` : "");
  body.push(`<article id="${chapter.id}"${index > 0 ? " hidden" : ""}>\n${await chapterHtml(chapter)}<nav class="pager" aria-label="前後の章">${pager}</nav>\n</article>`);
}

const head = web
  ? '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&display=swap">'
  : `<meta name="maginalia-manual-source" content="${await manualSourceHash(root)}">`;
const parts = {
  HEAD: head,
  VERSION: version,
  NAV: nav.join("\n"),
  PDF: web ? "" : '\n<p>印刷するとき</p>\n<a href="マニュアル.pdf">PDF 版を開く</a>',
  CHAPTERS: body.join("\n"),
};
const template = (await readFile(path.join(root, "apps/desktop/scripts/manual-html/template.html"), "utf8")).replace(/\r\n/gu, "\n");
const page = template.replace(/<!--([A-Z]+)-->/gu, (_, name) => parts[name]);

await mkdir(path.join(output, "images"), { recursive: true });
await writeFile(path.join(output, "index.html"), page);
for (const file of sizes.keys()) await cp(path.join(manual, file), path.join(output, file));
console.log(`MANUAL_HTML_OK ${chapters.length} chapters, ${sizes.size} pictures, ${Buffer.byteLength(page)} bytes`);
