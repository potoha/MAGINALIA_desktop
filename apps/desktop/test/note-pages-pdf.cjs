// NTF: typesets 頭注・脚注 page by page with the built PDF path, horizontal and vertical, with the usual look and with
// NTF-01: makes the PDFs to look at.
// 注の書式設定 on. Usage: electron test/note-pages-pdf.cjs <dist> <outDir> <userDataDir>
const { app, BrowserWindow } = require("electron");
const path = require("path");
const [dist, outDir, userData] = process.argv.slice(-3);
app.setPath("userData", userData);
app.on("window-all-closed", () => {});
const { writePdfWithVivliostyleEngine } = require(path.join(dist, "main/export-pdf.js"));
const { createExportPresentationSettings } = require(path.join(dist, "main/export-presentation-settings.js"));
const { createExportDocumentModel } = require(path.join(dist, "main/renderer/export-document-model.js"));

const text = "どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。";
const head = (n, long = 1) => `^["頭注その${n}。(吾輩)[わがはい]の*由来*を書く。${"書生というのは人間の中で一番獰悪な種族である。".repeat(long)}頭注${n}の終わり]`;
const foot = (n, long = 1) => `^[_脚注その${n}。${"『吾輩は猫である』の本文を見よ。".repeat(long)}脚注${n}の終わり]`;
const source = [
  "# 頭注と脚注の試験", "",
  ...Array.from({ length: 40 }, (_, i) => {
    const n = i + 1;
    const note = n === 5 ? head("い") + foot("い") : n === 6 ? head("ろ") : n === 12 ? head("は", 40) : n === 13 ? foot("は", 45) : n === 25 ? foot("に") : n === 40 ? head("ほ", 30) + foot("ほ") : "";
    return `第${n}段落。${text}${note}${text.repeat(2)}`;
  }).flatMap((line) => [line, ""])
].join("\n");
const notes = { noteFormat: true, headNoteShare: 25, footNoteShare: 15, headNoteFontSize: 7, footNoteFontSize: 9 };
const header = { left: "", center: "ヘッダー", right: "" };

app.whenReady().then(async () => {
  const model = createExportDocumentModel(source);
  await Promise.all([
    ["horizontal", {}], ["vertical", { writingMode: "vertical" }],
    ["horizontal-set", { ...notes, noteRule: false }], ["vertical-set", { ...notes, writingMode: "vertical", columns: 2 }]
  ].map(async ([name, input]) => {
    const started = Date.now();
    await writePdfWithVivliostyleEngine(path.join(outDir, `${name}.pdf`), model, createExportPresentationSettings({ paperSize: "A5", header, ...input }),
      () => new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true, contextIsolation: true, partition: `maginalia-notes-${name}` } }),
      path.join(dist, "vivliostyle/vivliostyle-page.js"));
    console.log("OK", name, `${Date.now() - started}ms`);
  }));
  app.quit();
}).catch((error) => { console.error("FAIL", (error && error.stack) || error); app.exit(1); });
