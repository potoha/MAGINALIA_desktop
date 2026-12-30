import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { commitStagedArtifact } from "./export-artifact-transaction";
import { type ExportImageAssets } from "./export-project-images";
import type { ExportDocumentModel } from "./renderer/export-document-model";
import { PAGE_DIMENSIONS, html, renderExportDocumentHtml } from "./features/export-pdf/shared/export-html";
import { type ExportPresentationSettings } from "./export-presentation-settings";

export { renderExportDocumentHtml };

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
 * Returns the number of pages laid out.
 */
export async function writePdfWithVivliostyleEngine(
  outputPath: string,
  model: ExportDocumentModel,
  settings: ExportPresentationSettings,
  createWindow: () => ElectronPdfWindow,
  pageScriptPath: string,
  timeoutMs = 120_000,
  images: ExportImageAssets = new Map(),
): Promise<number> {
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
    return status.pages;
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
