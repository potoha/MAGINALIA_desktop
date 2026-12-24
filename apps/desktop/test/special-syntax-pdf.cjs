// 0.2.5: typeset a special-syntax sample (ruby, notes, retreat, emphasis) with the built Vivliostyle export
// path, horizontal and vertical. Usage: electron test/special-syntax-pdf.cjs <dist> <outDir> <userDataDir>
const { app, BrowserWindow } = require("electron");
const path = require("path");
const [dist, outDir, userData] = process.argv.slice(-3);
app.setPath("userData", userData);
app.on("window-all-closed", () => {});
const { writePdfWithVivliostyleEngine } = require(path.join(dist, "main/export-pdf.js"));
const { createExportPresentationSettings } = require(path.join(dist, "main/export-presentation-settings.js"));
const { createExportDocumentModel } = require(path.join(dist, "main/renderer/export-document-model.js"));
const { stripRetreatForExport } = require(path.join(dist, "main/features/special-syntax/shared/special-syntax.js"));
app.whenReady().then(async () => {
  const source = [
    "# 特殊記法の試験",
    "",
    "(吾輩)[わが|はい]は猫である。(名前)[なまえ]はまだ無い^[_漱石『吾輩は猫である』冒頭。]。",
    "",
    "%%この段落は退避したので出力に出ない。",
    "",
    "既定の注は最後の「注」に集まる^[一つ目の注。(漢字)[かんじ]と*強調*も使える。長い注は折り返しても、二行目からは番号の右にそろって並ぶことを確かめるために、少し長めに書いておく。]。二つ目もある^[二つ目の注。]。",
    "",
    "本文の途中に%%執筆メモ（出ない）%%メモがあっても続く。*傍点の試験*。",
    "",
    "頭注の試験^[\"頭注の本文（いまは脚注として組む）]。",
    "",
    ...Array.from({ length: 12 }, (_, i) => `第${i + 1}段落。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。`).flatMap((line) => [line, ""]),
    `十二番目までの番号${Array.from({ length: 10 }, (_, i) => `^[注その${i + 3}。]`).join("、")}。`,
    "",
    "## 参考文献",
    "",
    "- 夏目漱石『吾輩は猫である』"
  ].join("\n");
  const model = createExportDocumentModel(stripRetreatForExport(source));
  for (const [name, input] of [["s1-horizontal", {}], ["s2-vertical", { writingMode: "vertical" }]]) {
    await writePdfWithVivliostyleEngine(path.join(outDir, name + ".pdf"), model, createExportPresentationSettings(input),
      () => new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true, contextIsolation: true, partition: "maginalia-025-" + Math.random() } }),
      path.join(dist, "vivliostyle/vivliostyle-page.js"));
    console.log("OK", name);
  }
  app.quit();
}).catch((e) => { console.error("FAIL", e && e.stack || e); app.exit(1); });
