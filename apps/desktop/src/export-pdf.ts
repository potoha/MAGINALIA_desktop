import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { commitStagedArtifact } from "./export-artifact-transaction";
import { parseMarkdownInlines, type MarkdownInline } from "./renderer/markdown-inline";
import { assertExportImagesResolved, type ExportImageAssets } from "./export-project-images";
import { isMarkdownFenceClosing, openingMarkdownFence, parseMarkdownHeading } from "./renderer/markdown-fence";
import { parseMarkdownListItem } from "./renderer/markdown-structure";
import { parseSpecialSyntax, rewrite } from "./features/special-syntax/shared/special-syntax";
import type { ExportDocumentBlock, ExportDocumentModel, ExportDocumentTable } from "./renderer/export-document-model";
import { EXPORT_FONT_STACKS, type ExportPresentationSettings, type ExportPaperSize } from "./export-presentation-settings";

const PAGE_DIMENSIONS: Readonly<Record<ExportPaperSize, readonly [number, number]>> = Object.freeze({
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B3: [364, 515],
  B4: [257, 364],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
});

function html(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function htmlText(value: string): string {
  return html(value);
}

function cssString(value: string): string {
  // CSS strings are not JSON strings. In particular, authored header text
  // must not terminate the HTML style element.
  return `"${value.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"').replace(/[\r\n]/gu, " ").replace(/</gu, "\\3c ")}"`;
}

function renderInlines(nodes: readonly MarkdownInline[], images: ExportImageAssets): string {
  return nodes.map((node): string => {
    if (node.kind === "text") {
      if (/!\[\[|!\[[^\]]*\]\(/u.test(node.text)) throw new Error("PDF export cannot resolve Project media in this document.");
      if (node.text.includes("maginalia:synced-block") || node.text.includes("maginalia:quote-ref")) {
        throw new Error("PDF export contains an unresolved MAGINALIA marker.");
      }
      return html(node.text);
    }
    if (node.kind === "code") return `<code>${html(node.text)}</code>`;
    if (node.kind === "strong") return `<strong>${renderInlines(node.children, images)}</strong>`;
    if (node.kind === "emphasis") return `<em>${renderInlines(node.children, images)}</em>`;
    if (node.kind === "link") return `<a href="${html(node.href)}">${renderInlines(node.label, images)}</a>`;
    if (node.kind === "internal-link") return renderInlines(node.label, images);
    if (node.kind === "local-media") {
      const image = images.get(node.target);
      if (image === undefined) throw new Error(`Project内の画像「${node.target}」を確認できないため、書き出せませんでした。`);
      return `<img src="${html(image.dataUrl)}" alt="${html(node.alt)}">`;
    }
    throw new Error("PDF export contains an unresolved quotation marker.");
  }).join("");
}

function plainInline(value: string, images: ExportImageAssets): string {
  return renderInlines(parseMarkdownInlines(value), images);
}

const PLACEHOLDER_BASE = 0xe000;

/**
 * Inline Markdown with the special syntax (#120): ruby becomes `<ruby>` (mono ruby one `<rt>` per character),
 * notes become Vivliostyle footnotes. Each construct is swapped for a private-use placeholder before the
 * ordinary inline parse, so emphasis around it still pairs, and is rendered back into the escaped output.
 */
function inline(value: string, images: ExportImageAssets): string {
  const spans = parseSpecialSyntax(value).filter((span) => span.kind === "ruby" || span.kind === "note");
  if (spans.length === 0 || /[\uE000-\uF8FF]/u.test(value)) return plainInline(value, images);
  const rendered: string[] = [];
  const source = rewrite(value, spans, (span) => {
    if (span.kind === "ruby") {
      const base = Array.from(span.base);
      const html = span.mono
        ? base.map((char, index) => `${plainInline(char, images)}<rt>${htmlText(span.ruby[index] ?? "")}</rt>`).join("")
        : `${plainInline(span.base, images)}<rt>${htmlText(span.ruby.join(""))}</rt>`;
      rendered.push(`<ruby>${html}</ruby>`);
    } else if (span.kind === "note") {
      const body = inline(value.slice(span.bodyFrom, span.bodyTo), images);
      rendered.push(`<span class="footnote note-${span.placement}">${body}</span>`);
    }
    return String.fromCharCode(PLACEHOLDER_BASE + rendered.length - 1);
  });
  return plainInline(source, images).replace(/[\uE000-\uF8FF]/gu, (char) => rendered[char.charCodeAt(0) - PLACEHOLDER_BASE] ?? "");
}

const SHORT_TABLE_CELL_LENGTH = 6;

/**
 * Tables (EXP-12): on vertical pages a table inherits vertical-rl, so the Markdown rows become columns read
 * right to left (the header row is the rightmost column) without any authoring change. In both directions the
 * table is limited to the line length, every cell wraps instead of overflowing, the header repeats on each page
 * and a long table continues on the next page, so no row, column or cell is cut off.
 */
function tableHtml(table: ExportDocumentTable | undefined, images: ExportImageAssets): string {
  // Tables are parsed once while constructing ExportDocumentModel. The PDF
  // adapter consumes that typed projection and must not parse table grammar.
  if (table === undefined) throw new Error("PDF export received a table block without its Export Document Model projection.");
  // Short cells (numbers, years, codes) stay on one line so a long neighbour cannot squeeze them into
  // fragments; every other cell may wrap anywhere, which keeps the table within the line length.
  const shortCell = (cell: string): boolean => Array.from(cell.trim()).length <= SHORT_TABLE_CELL_LENGTH && !/!\[/u.test(cell);
  const row = (cells: readonly string[], tag: "th" | "td"): string =>
    `<tr>${cells.map((cell) => `<${tag}${shortCell(cell) ? ' class="cell-short"' : ""}>${inline(cell, images)}</${tag}>`).join("")}</tr>`;
  return `<table><thead>${row(table.header, "th")}</thead><tbody>${table.rows.map((cells) => row(cells, "td")).join("")}</tbody></table>`;
}

function blockHtml(block: ExportDocumentBlock, images: ExportImageAssets): string {
  if (block.kind === "metadata" || block.kind === "raw") return "";
  if (block.kind === "heading") {
    const line = block.markdown.replace(/\r?\n$/u, "");
    const heading = parseMarkdownHeading(line);
    return heading === null ? `<p>${inline(line, images)}</p>` : `<h${heading.level}>${inline(heading.content, images)}</h${heading.level}>`;
  }
  if (block.kind === "paragraph") {
    return `<p class="body-paragraph">${inline(block.markdown.replace(/\r?\n$/u, "").replace(/\r?\n/gu, "\n"), images)}</p>`;
  }
  if (block.kind === "blockquote") {
    const text = block.markdown.split(/\r?\n/gu).filter((line) => line.length > 0).map((line) => line.replace(/^>\s?/u, "")).join("\n");
    return `<blockquote>${inline(text, images)}</blockquote>`;
  }
  if (block.kind === "code") {
    const lines = block.markdown.split(/\r?\n/gu);
    const opener = openingMarkdownFence(lines[0]!.replace(/^\uFEFF/u, ""));
    const content = lines.slice(1);
    if (content.at(-1) === "") content.pop();
    if (opener !== null && content.length > 0 && isMarkdownFenceClosing(content.at(-1)!, opener)) content.pop();
    return `<pre><code>${html(content.join("\n"))}</code></pre>`;
  }
  if (block.kind === "table") {
    return tableHtml(block.table, images);
  }
  const lines = block.markdown.split(/\r?\n/gu).filter((line) => line.length > 0);
  const items = lines.map((line) => {
    const item = parseMarkdownListItem(line);
    return item === null ? `<li>${inline(line, images)}</li>` : `<li>${inline(item.content, images)}</li>`;
  }).join("");
  return `<${block.ordered ? "ol" : "ul"}>${items}</${block.ordered ? "ol" : "ul"}>`;
}

function pageSize(settings: ExportPresentationSettings): string {
  const [short, long] = PAGE_DIMENSIONS[settings.paperSize];
  return settings.orientation === "portrait" ? `${short}mm ${long}mm` : `${long}mm ${short}mm`;
}

export interface ElectronPdfWindow {
  readonly webContents: {
    executeJavaScript(code: string): Promise<unknown>;
    printToPDF(options: {
      readonly displayHeaderFooter: false;
      readonly landscape: boolean;
      readonly pageSize: { readonly width: number; readonly height: number };
      readonly preferCSSPageSize: true;
      readonly printBackground: true;
    }): Promise<Uint8Array>;
  };
  loadFile(filePath: string): Promise<void>;
  isDestroyed(): boolean;
  destroy(): void;
}

function electronPageSize(settings: ExportPresentationSettings): { readonly width: number; readonly height: number } {
  const [short, long] = PAGE_DIMENSIONS[settings.paperSize];
  const [widthMm, heightMm] = settings.orientation === "portrait" ? [short, long] : [long, short];
  return Object.freeze({ width: widthMm / 25.4, height: heightMm / 25.4 });
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Convert the format-neutral model into Vivliostyle input HTML. */
export function renderExportDocumentHtml(
  model: ExportDocumentModel,
  settings: ExportPresentationSettings,
  images: ExportImageAssets = new Map()
): string {
  assertExportImagesResolved(model, images);
  const header = settings.header;
  const headerCss = [
    `@top-left { content: ${cssString(header.left)}; }`,
    `@top-center { content: ${cssString(header.center)}; }`,
    `@top-right { content: ${cssString(header.right)}; }`,
    settings.pageNumber ? `@bottom-center { content: counter(page); }` : ""
  ].join("\n");
  const body = model.blocks.map((block) => blockHtml(block, images)).join("\n");
  const [shortHeight, longHeight] = PAGE_DIMENSIONS[settings.paperSize];
  const pageHeight = settings.orientation === "portrait" ? longHeight : shortHeight;
  const { margins } = settings;
  const printableImageHeight = Math.max(50, pageHeight - margins.top - margins.bottom);
  const bodyFont = EXPORT_FONT_STACKS[settings.bodyFont];
  const headingFont = EXPORT_FONT_STACKS[settings.headingFont];
  const vertical = settings.writingMode === "vertical";
  // Running headers and page numbers stay horizontal, also on vertical pages.
  const marginBox = `font-family: ${bodyFont}; font-size: 9pt; writing-mode: horizontal-tb;`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>
@page { size: ${pageSize(settings)}; margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; ${headerCss} }
@page { @top-left { ${marginBox} } @top-center { ${marginBox} } @top-right { ${marginBox} } @bottom-center { ${marginBox} } }
html { font-family: ${bodyFont}; font-size: ${settings.fontSize}pt;${vertical ? " writing-mode: vertical-rl; text-orientation: mixed;" : ""} }
body { color: #111; line-height: ${settings.lineHeight}; margin: 0;${settings.columns > 1 ? ` column-count: ${settings.columns}; column-gap: 2em;` : ""} }
p { margin: 0 0 0.5em; }
.body-paragraph { white-space: pre-wrap; ${settings.paragraphIndent ? "text-indent: 1em;" : ""} }
h1, h2, h3, h4, h5, h6 { font-family: ${headingFont}; line-height: 1.4; break-after: avoid; }
h1 { font-size: 1.6em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4, h5, h6 { font-size: 1em; }
blockquote { margin-block: 1em; margin-inline: 2em; border-inline-start: 0.2em solid #888; padding-inline-start: 1em; }
pre { white-space: pre-wrap; font-family: monospace; font-size: 0.9em; line-height: 1.5; background: #f5f5f5; padding: 0.7em; }
table { border-collapse: collapse; inline-size: 100%; max-inline-size: 100%; table-layout: auto; line-height: 1.5; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #888; padding: 0.25em 0.5em; vertical-align: top; overflow-wrap: anywhere; word-break: normal; line-break: strict; }
th { background: #eee; }
.cell-short { white-space: nowrap; overflow-wrap: normal; }
td img, th img { max-inline-size: 100%; }
.footnote { float: footnote; font-size: 0.8em; line-height: 1.5; text-indent: 0; }
ruby rt { font-size: 0.5em; }
${vertical ? "pre { writing-mode: horizontal-tb; }\nem { font-style: normal; text-emphasis: filled sesame; }\n" : ""}img { max-width: 100%; max-height: ${printableImageHeight}mm; width: auto; height: auto; object-fit: contain; vertical-align: middle; break-inside: avoid; }
</style></head><body>${body}</body></html>`;
}

/** Status the Vivliostyle page publishes on `window` (src/features/export-pdf/page/vivliostyle-page.ts). */
export type VivliostylePageStatus =
  | { readonly state: "loading" }
  | { readonly state: "complete"; readonly pages: number }
  | { readonly state: "error"; readonly message: string };

/** The host page the hidden window loads: the resolved document as data, then the Vivliostyle bundle. */
export function renderVivliostyleHostHtml(documentHtml: string, pageScriptUrl: string): string {
  // JSON inside a script element: escape "<" so authored text can never close the element.
  const input = JSON.stringify(documentHtml).replace(/</gu, "\\u003c").replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' file:; style-src 'unsafe-inline'; img-src data: file:; font-src data: file:">
<style>html, body { margin: 0; padding: 0; }</style></head>
<body><div id="vivliostyle-viewport"></div>
<script>window.__MAGINALIA_VIVLIOSTYLE_INPUT__ = ${input};</script>
<script src="${html(pageScriptUrl)}"></script></body></html>`;
}

const WAIT_FOR_VIVLIOSTYLE = `new Promise((resolve) => {
  const tick = () => {
    const status = window.__MAGINALIA_VIVLIOSTYLE_STATUS__;
    if (status && status.state !== "loading") {
      Promise.all([document.fonts.ready, ...Array.from(document.images, (image) => image.decode().catch(() => undefined))])
        .then(() => resolve(status), () => resolve(status));
      return;
    }
    setTimeout(tick, 50);
  };
  tick();
})`;

function isVivliostylePageStatus(value: unknown): value is VivliostylePageStatus {
  if (value === null || typeof value !== "object") return false;
  const state = (value as { state?: unknown }).state;
  return state === "complete" || state === "error" || state === "loading";
}

/**
 * The single PDF engine (0.2.4, EXP-04 / Product Owner decision 2026-12-06:
 * Vivliostyle). Vivliostyle's layout engine (@vivliostyle/core, bundled with
 * the app) typesets every page inside an isolated, hidden Electron window, and
 * Chromium's printToPDF writes those pages with the CSS page size. Development
 * and the packaged app use the same code path, so the output is the same, and
 * no separate Chromium or CLI has to be installed. All artifacts stay outside
 * the user's Project; the destination is replaced only after a valid PDF exists.
 */
export async function writePdfWithVivliostyleEngine(
  outputPath: string,
  model: ExportDocumentModel,
  settings: ExportPresentationSettings,
  createWindow: () => ElectronPdfWindow,
  pageScriptPath: string,
  timeoutMs = 120_000,
  images: ExportImageAssets = new Map(),
): Promise<void> {
  const documentHtml = renderExportDocumentHtml(model, settings, images);
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), "maginalia-vivliostyle-pdf-日本語-"));
  const hostPath = path.join(temporaryRoot, "host.html");
  const stagedPdfPath = path.join(temporaryRoot, "resolved.pdf");
  let window: ElectronPdfWindow | undefined;
  try {
    await writeFile(hostPath, renderVivliostyleHostHtml(documentHtml, pathToFileURL(pageScriptPath).href), "utf8");
    window = createWindow();
    await withTimeout(window.loadFile(hostPath), timeoutMs, "PDFの準備に時間がかかっています。もう一度お試しください。");
    if (window.isDestroyed()) throw new Error("The PDF rendering window closed before the document loaded.");
    const status = await withTimeout(
      window.webContents.executeJavaScript(WAIT_FOR_VIVLIOSTYLE),
      timeoutMs,
      "PDFの組版に時間がかかっています。もう一度お試しください。",
    );
    if (!isVivliostylePageStatus(status) || status.state !== "complete") {
      const detail = isVivliostylePageStatus(status) && status.state === "error" ? `（${status.message}）` : "";
      throw new Error(`PDFを組版できませんでした${detail}。`);
    }
    if (status.pages < 1) throw new Error("PDFを組版できませんでした（ページがありません）。");
    const printed = await withTimeout(window.webContents.printToPDF({
      displayHeaderFooter: false,
      landscape: settings.orientation === "landscape",
      pageSize: electronPageSize(settings),
      preferCSSPageSize: true,
      printBackground: true,
    }), timeoutMs, "PDFを書き出せませんでした。保存先を確認して、もう一度お試しください。");
    const bytes = Buffer.from(printed);
    if (bytes.length < 5 || !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new Error("Vivliostyle did not create a valid PDF.");
    }
    await writeFile(stagedPdfPath, bytes, { flag: "wx" });
    await commitPdf(stagedPdfPath, outputPath);
  } finally {
    if (window !== undefined && !window.isDestroyed()) window.destroy();
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function executableOnPath(executable: string): Promise<string> {
  if (path.isAbsolute(executable)) return executable;
  if (executable.includes("/") || executable.includes("\\")) return path.resolve(executable);
  const names = process.platform === "win32" && path.extname(executable) === ""
    ? [`${executable}.cmd`, `${executable}.exe`, executable]
    : [executable];
  for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) {
      const candidate = path.join(directory, name);
      try { await access(candidate); return candidate; } catch { /* Check the next PATH entry. */ }
    }
  }
  throw new Error("Vivliostyle CLI was not found. Configure its executable or JavaScript CLI entry.");
}

async function vivliostyleCommand(executable: string, args: readonly string[], envOverride: NodeJS.ProcessEnv): Promise<{
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}> {
  const resolved = await executableOnPath(executable);
  let entry = resolved;
  if (/\.(?:cmd|bat)$/iu.test(resolved)) {
    // Standard npm Windows shims cannot be spawned without a shell. Resolve
    // only their known JS entries; no shell ever receives user output paths.
    const relative = /^npx\.cmd$/iu.test(path.basename(resolved))
      ? "node_modules/npm/bin/npx-cli.js"
      : /^vivliostyle\.cmd$/iu.test(path.basename(resolved))
        ? "node_modules/@vivliostyle/cli/dist/cli.js"
        : null;
    if (relative === null) throw new Error("Configure the Vivliostyle JavaScript CLI entry instead of a command script.");
    entry = path.join(path.dirname(resolved), relative);
    await access(entry);
  }
  if (/\.(?:mjs|cjs|js)$/iu.test(entry)) {
    return { executable: process.execPath, args: [entry, ...args], env: { ...process.env, ...envOverride, ELECTRON_RUN_AS_NODE: "1" } };
  }
  return { executable: resolved, args, env: { ...process.env, ...envOverride } };
}

async function runVivliostyle(executable: string, args: readonly string[], workingDirectory: string, envOverride: NodeJS.ProcessEnv): Promise<void> {
  const command = await vivliostyleCommand(executable, args, envOverride);
  return new Promise((resolve, reject) => {
    const child = spawn(command.executable, [...command.args], {
      cwd: workingDirectory,
      stdio: ["ignore", "pipe", "pipe"],
      env: command.env,
      shell: false,
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => { stdout = (stdout + chunk.toString()).slice(-16_384); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16_384); });
    child.once("error", reject);
    child.once("close", (code) => code === 0
      ? resolve()
      : reject(new Error((stderr || stdout).trim() || `Vivliostyle exited with ${code ?? "unknown"}.`)));
  });
}

/** Backwards-compatible PDF entry point over the shared export transaction. */
export const commitPdf = commitStagedArtifact;

/**
 * Development-only comparison path: the external Vivliostyle CLI. Used only
 * when `MAGINALIA_PDF_ENGINE=vivliostyle-cli`; the app itself always uses
 * `writePdfWithVivliostyleEngine`.
 */
export async function writePdfWithVivliostyle(
  outputPath: string,
  model: ExportDocumentModel,
  settings: ExportPresentationSettings,
  executable = process.env.MAGINALIA_VIVLIOSTYLE_BIN ?? "vivliostyle",
  envOverride: NodeJS.ProcessEnv = {},
  images: ExportImageAssets = new Map()
): Promise<void> {
  // The installed app directory may be read-only; keep all Vivliostyle
  // intermediate artifacts in the operating system's writable temp root.
  const inputDirectory = await mkdtemp(path.join(tmpdir(), "maginalia-vivliostyle-input-"));
  let stagingDirectory: string;
  try {
    stagingDirectory = await mkdtemp(path.join(tmpdir(), "maginalia-vivliostyle-output-"));
  } catch (error: unknown) {
    await rm(inputDirectory, { recursive: true, force: true });
    throw error;
  }
  const inputPath = path.join(inputDirectory, "resolved.html");
  const stagedPdfPath = path.join(stagingDirectory, "resolved.pdf");
  try {
    await writeFile(inputPath, renderExportDocumentHtml(model, settings, images), "utf8");
    const relativeInputPath = path.relative(inputDirectory, inputPath);
    const relativeStagedPdfPath = path.relative(inputDirectory, stagedPdfPath);
    const commandArgs = /(?:^|[\\/])npx(?:\.cmd)?$/iu.test(executable)
      ? ["--yes", "@vivliostyle/cli", "build", relativeInputPath, "-o", relativeStagedPdfPath, "-d", "--no-enable-static-serve"]
      : ["build", relativeInputPath, "-o", relativeStagedPdfPath, "-d", "--no-enable-static-serve"];
    await runVivliostyle(executable, commandArgs, inputDirectory, envOverride);
    const output = await stat(stagedPdfPath);
    if (!output.isFile() || output.size < 5 || !(await readFile(stagedPdfPath)).subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new Error("Vivliostyle did not create a valid PDF.");
    }
    // Commit only after successful generation and validation. Failed processes
    // cannot leave a truncated artifact at the user's selected destination.
    await commitPdf(stagedPdfPath, outputPath);
  } finally {
    await Promise.all([
      rm(inputDirectory, { recursive: true, force: true }),
      rm(stagingDirectory, { recursive: true, force: true })
    ]);
  }
}
