// 仕様: OUT-02, OUT-03, OUT-04
import { copyFile, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  EXPORT_ORIENTATIONS,
  EXPORT_PAPER_SIZES,
  createExportPresentationSettings
} from "./export-presentation-settings";
import { commitPdf, renderExportDocumentHtml, renderVivliostyleHostHtml, writePdfWithVivliostyle, writePdfWithVivliostyleEngine, type ElectronPdfWindow } from "./export-pdf";
import { createExportDocumentModel } from "./renderer/export-document-model";
import type { ExportImageAssets } from "./export-project-images";

const model = (source: string) => createExportDocumentModel(source);

describe("Vivliostyle PDF adapter", () => {
  it("consumes ExportDocumentModel blocks directly without rebuilding document structure", () => {
    const document = {
      kind: "export-document" as const,
      version: 1 as const,
      blocks: [{ kind: "heading" as const, level: 2, markdown: "## モデルから\n" }]
    };
    const html = renderExportDocumentHtml(document, createExportPresentationSettings({ headingNumbers: false }));
    expect(html).toContain("<h2>モデルから</h2>");
  });

  it("fails closed instead of printing unresolved local media or internal markers", () => {
    expect(() => renderExportDocumentHtml(model("本文 ![[images/figure.png]]\n"), createExportPresentationSettings({})))
      .toThrow("Project内の画像「images/figure.png」を確認できないため、書き出せませんでした。");
    expect(() => renderExportDocumentHtml(model("<!-- maginalia:synced-block v1 {\\\"target\\\":\\\"child.md\\\"} -->\n"), createExportPresentationSettings({})))
      .toThrow("unresolved MAGINALIA marker");
  });

  it("embeds authorized local image data at the original document position with bounded sizing", () => {
    const source = "本文の前 ![図 & 説明](assets/figure.png) の後、![[assets/図版 資料.webp]]。\n";
    const images: ExportImageAssets = new Map([
      ["assets/figure.png", { mimeType: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }],
      ["assets/図版 資料.webp", { mimeType: "image/webp", dataUrl: "data:image/webp;base64,UklGRg==" }]
    ]);
    const html = renderExportDocumentHtml(model(source), createExportPresentationSettings({ paperSize: "A5" }), images);

    expect(html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="図 &amp; 説明">');
    expect(html).toContain('<img src="data:image/webp;base64,UklGRg==" alt="図版 資料.webp">');
    expect(html.indexOf("本文の前")).toBeLessThan(html.indexOf("data:image/png"));
    expect(html.indexOf("data:image/png")).toBeLessThan(html.indexOf("の後"));
    expect(html).toContain("max-width: 100%; max-height: 160mm;");
    expect(html).not.toContain("assets/figure.png");
  });

  it("fails with a Japanese actionable message when any exact Project image was not resolved", () => {
    expect(() => renderExportDocumentHtml(model("![[assets/figure.png]]"), createExportPresentationSettings({})))
      .toThrow("Project内の画像「assets/figure.png」を確認できないため、書き出せませんでした。");
  });

  it("maps every supported paper size, including JIS B-series, and orientation", () => {
    const dimensions = {
      A3: [297, 420], A4: [210, 297], A5: [148, 210],
      B3: [364, 515], B4: [257, 364], B5: [182, 257],
      Letter: [215.9, 279.4], Legal: [215.9, 355.6]
    } as const;
    for (const paperSize of EXPORT_PAPER_SIZES) {
      for (const orientation of EXPORT_ORIENTATIONS) {
        const html = renderExportDocumentHtml(model("# 文書\n"), createExportPresentationSettings({ paperSize, orientation }));
        const [short, long] = dimensions[paperSize];
        expect(html).toContain(orientation === "portrait" ? `size: ${short}mm ${long}mm;` : `size: ${long}mm ${short}mm;`);
      }
    }
    expect(renderExportDocumentHtml(model("# B3\n"), createExportPresentationSettings({ paperSize: "B3" })))
      .toContain("364mm 515mm");
    expect(renderExportDocumentHtml(model("# B3\n"), createExportPresentationSettings({ paperSize: "B3", orientation: "landscape" })))
      .toContain("515mm 364mm");
  });

  it("reads a quotation's inline code paragraph by paragraph (EDT-16)", () => {
    const html = renderExportDocumentHtml(model("> 文 ` 一\n>\n> 書き方は `![[a.png]]` です。\n"), createExportPresentationSettings({}));
    expect(html).toContain("<code>![[a.png]]</code>");
  });

  it("keeps authored headers, links, and code from injecting HTML or corrupting attributes", () => {
    const html = renderExportDocumentHtml(model('[A & B](https://example.test/?a=1&b=2) `*literal* <unsafe>`\n'),
      createExportPresentationSettings({ header: { left: '</style><script>alert("x")</script>', center: "", right: "" } }));
    expect(html).not.toContain("<script>");
    expect(html).toContain('href="https://example.test/?a=1&amp;b=2"');
    expect(html).toContain("A &amp; B</a>");
    expect(html).toContain("<code>*literal* &lt;unsafe&gt;</code>");
  });

  it("preserves code after shorter closing runs and unterminated code fences", () => {
    const html = renderExportDocumentHtml(model("````md\n# inert\n```\nlast line\n"), createExportPresentationSettings({}));
    expect(html).toContain("<pre><code># inert\n```\nlast line</code></pre>");
    expect(html).not.toContain("<h1>");
  });

  it("renders indent, independent headers, and optional centered page number", () => {
    const settings = createExportPresentationSettings({
      paragraphIndent: true,
      header: { left: "左", center: "中央", right: "右" },
      pageNumber: true
    });
    const html = renderExportDocumentHtml(model("本文\n"), settings);
    expect(html).toContain("text-indent: 1em");
    expect(html).toContain('@top-left { content: "左"; }');
    expect(html).toContain('@top-center { content: "中央"; }');
    expect(html).toContain('@top-right { content: "右"; }');
    expect(html).toContain("@bottom-center { content: counter(page); }");

    const noNumber = renderExportDocumentHtml(model("本文\n"), createExportPresentationSettings({ paragraphIndent: false, pageNumber: false }));
    expect(noNumber).not.toContain("text-indent: 1em");
    expect(noNumber).not.toContain("counter(page)");
    expect(noNumber).toContain('@top-left { content: ""; }');
  });

  it("preserves Japanese, tables, code, links, and resolved references without internal markers", () => {
    const source = [
      "# 作品論",
      "",
      "本文。日本語 😀",
      "",
      "[公式サイト](https://example.test)",
      "",
      "[[notes/eco.md|エーコについて]]",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 二 |",
      "",
      "```ts",
      "const 日本語 = true;",
      "```",
      "",
      "引用元: resolved reference",
      ""
    ].join("\n");
    const original = source;
    const html = renderExportDocumentHtml(model(source), createExportPresentationSettings({}));

    expect(html).toContain("作品論");
    expect(html).toContain("日本語");
    expect(html).toContain("example.test");
    expect(html).toContain("エーコについて");
    expect(html).toContain("<table>");
    expect(html).toContain("const 日本語 = true;");
    expect(html).not.toContain("maginalia:synced-block");
    expect(html).not.toContain("maginalia:quote-ref");
    expect(html).not.toContain("documentId");
    expect(html).not.toContain("fileId");
    expect(html).not.toContain("notes/eco.md");
    expect(source).toBe(original);
  });
});

describe("Vivliostyle process transaction", () => {
  const directories: string[] = [];
  afterEach(async () => {
    for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
  });

  async function fixture(code: string): Promise<{ entry: string; output: string }> {
    const directory = await mkdtemp(path.join(os.tmpdir(), "maginalia-pdf-日本語 & "));
    directories.push(directory);
    const entry = path.join(directory, "fixture.cjs");
    await writeFile(entry, code, "utf8");
    return { entry, output: path.join(directory, "文書 & output.pdf") };
  }

  it("spawns a JS CLI without shell interpretation and commits a validated artifact", async () => {
    const { entry, output } = await fixture('const fs = require("node:fs"); const args = process.argv.slice(2); if (args[0] !== "build") process.exit(2); fs.writeFileSync(args[args.indexOf("-o") + 1], "%PDF-1.7\\nfixture");');
    await writePdfWithVivliostyle(output, model("日本語"), createExportPresentationSettings({}), entry);
    expect(await readFile(output, "utf8")).toBe("%PDF-1.7\nfixture");
  });

  it("passes an explicit packaged browser path to the Vivliostyle process", async () => {
    const { entry, output } = await fixture('const fs = require("node:fs"); const args = process.argv.slice(2); fs.writeFileSync(process.env.MAGINALIA_TEST_BROWSER_PATH_FILE, process.env.PUPPETEER_EXECUTABLE_PATH); fs.writeFileSync(args[args.indexOf("-o") + 1], "%PDF-1.7\\nfixture");');
    const browserPathFile = path.join(path.dirname(entry), "browser-path.txt");
    await writePdfWithVivliostyle(output, model("日本語"), createExportPresentationSettings({}), entry, {
      MAGINALIA_TEST_BROWSER_PATH_FILE: browserPathFile,
      PUPPETEER_EXECUTABLE_PATH: "C:/Program Files/MAGINALIA/resources/pdf-runtime/browser/chrome.exe",
    });
    expect(await readFile(browserPathFile, "utf8")).toBe("C:/Program Files/MAGINALIA/resources/pdf-runtime/browser/chrome.exe");
  });

  it("replaces an existing destination only after a validated artifact is staged", async () => {
    const { entry, output } = await fixture('const fs = require("node:fs"); const args = process.argv.slice(2); fs.writeFileSync(args[args.indexOf("-o") + 1], "%PDF-1.7\\nnew artifact");');
    await writeFile(output, "previous artifact", "utf8");
    await writePdfWithVivliostyle(output, model("日本語"), createExportPresentationSettings({}), entry);
    expect(await readFile(output, "utf8")).toBe("%PDF-1.7\nnew artifact");
  });

  it("rolls back the existing destination if install fails after displacement", async () => {
    const { output } = await fixture("");
    const staged = path.join(path.dirname(output), "stage.pdf");
    await writeFile(staged, "%PDF-new");
    await writeFile(output, "previous artifact", "utf8");
    let renameCount = 0;
    const io = {
      copyFile,
      stat,
      rm,
      rename: async (source: string, destination: string): Promise<void> => {
        renameCount += 1;
        if (renameCount === 2) throw new Error("simulated install failure after displacement");
        await rename(source, destination);
      }
    };
    await expect(commitPdf(staged, output, io)).rejects.toThrow("simulated install failure");
    expect(renameCount).toBe(3);
    expect(await readFile(output, "utf8")).toBe("previous artifact");
  });

  it("passes relative manuscript and output paths from its OS-temp working directory", async () => {
    const { entry, output } = await fixture("");
    const argvPath = path.join(path.dirname(entry), "argv.json");
    await writeFile(entry, `const fs = require("node:fs"); const args = process.argv.slice(2); fs.writeFileSync(${JSON.stringify(argvPath)}, JSON.stringify({ args, cwd: process.cwd() })); fs.writeFileSync(args[args.indexOf("-o") + 1], "%PDF-1.7\\nfixture");`, "utf8");
    await writePdfWithVivliostyle(output, model("cwd-independent"), createExportPresentationSettings({}), entry);
    const result = JSON.parse(await readFile(argvPath, "utf8")) as { readonly args: string[]; readonly cwd: string };
    const args = result.args;
    const inputArgument = args[1]!;
    const outputArgument = args[args.indexOf("-o") + 1]!;
    const input = path.resolve(result.cwd, inputArgument);
    const staged = path.resolve(result.cwd, outputArgument);
    const cwd = path.resolve(process.cwd());
    expect(path.isAbsolute(inputArgument)).toBe(false);
    expect(path.isAbsolute(outputArgument)).toBe(false);
    expect(inputArgument).toBe("resolved.html");
    expect(outputArgument).toMatch(/^\.\.[\\/]/u);
    expect(inputArgument).not.toContain(path.resolve(os.tmpdir()));
    expect(outputArgument).not.toContain(path.resolve(os.tmpdir()));
    expect(args).toContain("--no-enable-static-serve");
    expect(path.resolve(result.cwd).startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(path.resolve(result.cwd).startsWith(cwd)).toBe(false);
    expect(input.startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(staged.startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(input.startsWith(cwd)).toBe(false);
    expect(staged.startsWith(cwd)).toBe(false);
  });

  it("preserves an existing destination when the CLI writes partial output then fails", async () => {
    const { entry, output } = await fixture('const fs = require("node:fs"); const args = process.argv.slice(2); fs.writeFileSync(args[args.indexOf("-o") + 1], "%PDF-partial"); process.exit(1);');
    await writeFile(output, "existing artifact", "utf8");
    await expect(writePdfWithVivliostyle(output, model("日本語"), createExportPresentationSettings({}), entry)).rejects.toThrow();
    expect(await readFile(output, "utf8")).toBe("existing artifact");
  });

  it("rejects a successful CLI that produced an invalid artifact", async () => {
    const { entry, output } = await fixture('const fs = require("node:fs"); const args = process.argv.slice(2); fs.writeFileSync(args[args.indexOf("-o") + 1], "not a PDF");');
    await expect(writePdfWithVivliostyle(output, model("日本語"), createExportPresentationSettings({}), entry)).rejects.toThrow("valid PDF");
    await expect(readFile(output)).rejects.toThrow();
  });
});

// EXP-04: the bundled engine; a failed or timed-out layout leaves the destination alone.
describe("Electron PDF adapter", () => {
  const directories: string[] = [];
  afterEach(async () => {
    for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
  });

  async function fixture(): Promise<{ root: string; output: string }> {
    const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-electron-pdf-日本語-"));
    directories.push(root);
    return { root, output: path.join(root, "文書.pdf") };
  }

  it("prints the shared Export Document Model with CSS page layout and always closes the isolated window", async () => {
    const { root, output } = await fixture();
    let destroyed = false;
    let loadedHtml = "";
    let readyScript = "";
    const pageScript = path.join(root, "vivliostyle-page.js");
    let printOptions: Parameters<ElectronPdfWindow["webContents"]["printToPDF"]>[0] | undefined;
    const window: ElectronPdfWindow = {
      loadFile: async (filePath) => { loadedHtml = await readFile(filePath, "utf8"); },
      isDestroyed: () => destroyed,
      destroy: () => { destroyed = true; },
      webContents: {
        executeJavaScript: async (code) => { readyScript = code; return { state: "complete", pages: 2 }; },
        printToPDF: async (options) => {
          printOptions = options;
          return Buffer.from("%PDF-1.7\nElectron fixture");
        },
      },
    };

    await writePdfWithVivliostyleEngine(
      output,
      model("# 日本語の本文\n\n段落です。"),
      createExportPresentationSettings({ paperSize: "B4", orientation: "landscape", pageNumber: true }),
      () => window,
      pageScript,
    );

    expect(loadedHtml).toContain("日本語の本文");
    expect(loadedHtml).toContain("364mm 257mm");
    expect(loadedHtml).toContain("vivliostyle-viewport");
    expect(loadedHtml).toContain("vivliostyle-page.js");
    expect(readyScript).toContain("__MAGINALIA_VIVLIOSTYLE_STATUS__");
    expect(readyScript).toContain("document.fonts.ready");
    expect(printOptions).toMatchObject({
      displayHeaderFooter: false,
      landscape: true,
      preferCSSPageSize: true,
      printBackground: true,
    });
    expect(printOptions?.pageSize.width).toBeCloseTo(364 / 25.4);
    expect(printOptions?.pageSize.height).toBeCloseTo(257 / 25.4);
    expect(destroyed).toBe(true);
    expect(await readFile(output, "utf8")).toBe("%PDF-1.7\nElectron fixture");
    expect((await readdir(root)).sort()).toEqual(["文書.pdf"]);
  });

  it("preserves an existing destination and destroys the window when printing fails", async () => {
    const { root, output } = await fixture();
    await writeFile(output, "previous PDF", "utf8");
    let destroyed = false;
    const window: ElectronPdfWindow = {
      loadFile: async () => undefined,
      isDestroyed: () => destroyed,
      destroy: () => { destroyed = true; },
      webContents: {
        executeJavaScript: async () => ({ state: "complete", pages: 1 }),
        printToPDF: async () => { throw new Error("simulated print failure"); },
      },
    };
    await expect(writePdfWithVivliostyleEngine(output, model("本文"), createExportPresentationSettings({}), () => window, "/page.js"))
      .rejects.toThrow("simulated print failure");
    expect(destroyed).toBe(true);
    expect(await readFile(output, "utf8")).toBe("previous PDF");
    expect((await readdir(root)).sort()).toEqual(["文書.pdf"]);
  });

  it("bounds document loading and cleans up the hidden window and temporary files", async () => {
    const { root, output } = await fixture();
    let destroyed = false;
    const window: ElectronPdfWindow = {
      loadFile: () => new Promise<void>(() => undefined),
      isDestroyed: () => destroyed,
      destroy: () => { destroyed = true; },
      webContents: {
        executeJavaScript: async () => ({ state: "complete", pages: 1 }),
        printToPDF: async () => Buffer.from("%PDF-1.7\n"),
      },
    };
    await expect(writePdfWithVivliostyleEngine(output, model("本文"), createExportPresentationSettings({}), () => window, "/page.js", 5))
      .rejects.toThrow("PDFの準備に時間がかかっています");
    expect(destroyed).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });
  it("refuses to print when Vivliostyle reports a layout error, keeping the existing destination", async () => {
    const { root, output } = await fixture();
    await writeFile(output, "previous PDF", "utf8");
    let printed = false;
    let destroyed = false;
    const window: ElectronPdfWindow = {
      loadFile: async () => undefined,
      isDestroyed: () => destroyed,
      destroy: () => { destroyed = true; },
      webContents: {
        executeJavaScript: async () => ({ state: "error", message: "layout failed" }),
        printToPDF: async () => { printed = true; return Buffer.from("%PDF-1.7\n"); },
      },
    };
    await expect(writePdfWithVivliostyleEngine(output, model("本文"), createExportPresentationSettings({}), () => window, "/page.js"))
      .rejects.toThrow("PDFを組版できませんでした（layout failed）");
    expect(printed).toBe(false);
    expect(destroyed).toBe(true);
    expect(await readFile(output, "utf8")).toBe("previous PDF");
    expect((await readdir(root)).sort()).toEqual(["文書.pdf"]);
  });

  it("embeds the document as inert data so authored text cannot close the host script", () => {
    const host = renderVivliostyleHostHtml("<p></script><script>alert(1)</script></p>", "file:///app/vivliostyle-page.js");
    expect(host).not.toContain("</script><script>alert(1)");
    expect(host).toContain("\\u003c/script>");
    expect(host).toContain('<script src="file:///app/vivliostyle-page.js"></script>');
    expect(host).toContain("Content-Security-Policy");
  });
});

describe("Export presentation CSS (0.2.4)", () => {
  it("applies margins, font roles, size and line height to the typeset document (EXP-01, EXP-02, EXP-03)", () => {
    const html = renderExportDocumentHtml(model("# 見出し\n\n本文\n"), createExportPresentationSettings({
      margins: { top: 30, right: 20, bottom: 28, left: 35 },
      bodyFont: "gothic",
      headingFont: "mincho",
      fontSize: 12,
      lineHeight: 2
    }));
    expect(html).toContain("margin: 30mm 20mm 28mm 35mm;");
    expect(html).toMatch(/html \{ font-family: "Yu Gothic"[^}]*font-size: 12pt; \}/u);
    expect(html).toMatch(/h1, h2, h3, h4, h5, h6 \{ font-family: "Yu Mincho"/u);
    expect(html).toContain("line-height: 2;");
    expect(html).not.toMatch(/[A-Z]:[\\/]|\.ttf|\.otf/u);
  });

  it("typesets vertically and in columns (EXP-10, EXP-11)", () => {
    const vertical = renderExportDocumentHtml(model("本文\n"), createExportPresentationSettings({ writingMode: "vertical", columns: 2 }));
    expect(vertical).toContain("writing-mode: vertical-rl;");
    expect(vertical).toContain("column-count: 2;");
    expect(vertical).toContain("pre { writing-mode: horizontal-tb; }");
    const plain = renderExportDocumentHtml(model("本文\n"), createExportPresentationSettings({}));
    expect(plain).not.toContain("vertical-rl");
    expect(plain).not.toContain("column-count");
  });

  it("breaks lines at <br> in a cell only (EDT-18)", () => {
    const html = renderExportDocumentHtml(model("| A |\n| --- |\n| **一<br>二**<BR/>三 `<br>` |\n\n本文<br>続き\n"), createExportPresentationSettings({}));
    expect(html).toContain("<strong>一<br>二</strong><br>三 <code>&lt;br&gt;</code>");
    expect(html).toContain("本文&lt;br&gt;続き");
  });

  it("keeps tables within the line and readable in both directions (EXP-12)", () => {
    const source = "| 番号 | 備考 |\n| --- | --- |\n| 1905 | とても長い備考の文字列です。とても長い備考の文字列です。 |\n";
    const html = renderExportDocumentHtml(model(source), createExportPresentationSettings({ writingMode: "vertical" }));
    expect(html).toContain("thead { display: table-header-group; }");
    expect(html).toContain("inline-size: 100%;");
    expect(html).toContain("overflow-wrap: anywhere;");
    expect(html).toContain('<td class="cell-short">1905</td>');
    expect(html).toMatch(/<td>とても長い/u);
    // Vertical tables are not forced back to horizontal: rows become columns.
    expect(html).not.toContain("table { writing-mode: horizontal-tb");
    expect(html).toContain("writing-mode: horizontal-tb;"); // running headers only (EXP-10)
  });

  it("keeps the pre-0.2.4 face available as the system sans-serif choice", () => {
    const html = renderExportDocumentHtml(model("本文\n"), createExportPresentationSettings({ bodyFont: "sans-serif" }));
    expect(html).toContain("html { font-family: sans-serif;");
  });
});
