# 頭注・脚注のページ組版と、注の書式設定

- 機能の略称：NTF（要件 ID の接頭辞）
- 根拠：Product Owner の依頼（2026-12-25）「ページのサイズを計算して、ページごとに組版して、上からヘッダー、頭注、本文、脚注、フッター」「注がある文章のための注の書式設定というデフォルトでは使用しない機能タブ」「頭注、脚注の文書における割合、フォントサイズを指定」「注と本文の間に線を引くかも」「書き出しタブも追加してください」
- 記法（`^["頭注]`・`^[_脚注]`）と「注」セクションは `specs/special-syntax.md`（SYN）

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-NTF-01 ページの並び | 上からヘッダー、頭注、本文、脚注、フッター | 2026-12-25（PO 決定） |
| D-NTF-02 縦書き | 縦書きでも頭注は紙の上、脚注は紙の下に、縦書きの文字で組む（以前の脚注は紙の左） | 2026-12-25（エージェント案、要確認） |
| D-NTF-03 割合 | 余白を除いた高さに対する**上限**（5〜40%）。注が少ないページでは、本文が残りを使う。上限を超えた分は次のページに続く | 2026-12-25（エージェント案、要確認） |
| D-NTF-04 書式を決めていないとき | 上限 30%、文字は本文の 0.8 倍、線あり。横書きの脚注には上限なし | 2026-12-25（エージェント案、要確認） |
| D-NTF-05 番号 | 頭注は「頭注1」、脚注は「1」。別々に 1 から数える | 2026-12-25（エージェント案、要確認） |
| D-NTF-06 タブ | natural のパネルにする。「書き出し」は「執筆」の配置に最初から入れ、「注の書式設定」は閉じておいて「表示」から開く。保存済みの配置は変えない | 2026-12-25（エージェント案、要確認） |

## 要件

### NTF-01 ページごとの組版
- 受け入れ条件：PDF と印刷ビューで、注は番号のあるページに置かれ、並びは D-NTF-01 のとおり。横書き・縦書き・段組で同じ。上限に入らない注は次のページの同じ場所へ続き、どの注も必ずどこかに全部出る（最後に残れば、ページを足す）。プレビュー（流す表示）では、頭注を本文の前に、縦書きの脚注を本文の後に並べる。
- 仕組み：横書きの脚注は Vivliostyle の脚注のまま。頭注と縦書きの脚注は、本文を組む → 番号のあるページを探す → 注の高さを計算してそのページの余白を増やす → 組み直す、を全ページが合うまで繰り返し、最後に注を置く。
- 関連コード：`features/export-pdf/shared/note-bands.ts`（`renderBandNotes`、`bandNoteMark`）、`features/export-pdf/page/typeset-pages.ts`（`typesetPages`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`features/export-pdf/shared/note-bands.test.ts`、`features/special-syntax/export.test.ts`、`test/note-format-smoke.mjs`（2027-01-01 PASS）、`test/note-pages-pdf.cjs`（PDF を作って目で見る。今回は未実行）。NOT VERIFIED：注が番号のあるページに置かれること、上限に入らない注が次のページへ続いてすべて出ること、段組で同じ並びになること（自動テストは HTML の組み立てと 1 ページ目の並びまで）

### NTF-02 注の書式設定
- 設定：「頭注・脚注の書式を自分で決める」（既定オフ）、頭注の割合・脚注の割合（5〜40%、既定 20）、頭注・脚注の文字サイズ（5〜16pt、既定 8）、「注と本文の間に線を引く」（既定オン）。「注の置き場所」「まとめる見出しレベル」（SYN-12）もこの区分に置き、こちらはスイッチに関係なく効く。
- 受け入れ条件：スイッチがオフの間、ほかの値を変えても仕上がりは変わらない。オンにすると PDF と印刷ビューに効く。範囲の外の値は断って元に戻す。書き出しプリセットにも入り、古いプリセットには既定値を補う。
- 関連コード：`export-presentation-settings.ts`（`effectiveNoteFormat`、`createExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`、`NOTE_FORMAT_CATEGORY`）、`features/export-presets/renderer/export-settings-port.ts`（`createRegistryExportSettingsPort`）
- テスト：`export-presentation-settings.test.ts`、`renderer/export-panel-fields.test.ts`、`test/note-format-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：書き出しプリセットに注の書式が入ること（今の実装は保存しない。findings の NTF-02 に記録）と、古いプリセットに注の既定値を補うこと、出来た PDF に効くこと

### NTF-03 タブ
- 受け入れ条件：natural の「書き出し」「注の書式設定」パネルで値を変えると、設定画面と同じ設定が変わり、印刷ビューに反映される。設定画面（classic・natural）には 2 つの区分として並ぶ。simple でも同じ欄を出す。
- 関連コード：`renderer/export-panel-fields.ts`（`exportPanelFields`、`setExportPanelField`）、`renderer/exo-ui-state.ts`（`exportFields`）、`packages/toolkit/src/fields.ts`（`createFieldList`）、`packages/exo-protocol/src/index.ts`（`ExoPanelContent`）、`exo/natural/src/panels.ts`（`createFieldList`）、`exo/simple/src/panel-view.ts`（`createFieldList`）
- テスト：`renderer/export-panel-fields.test.ts`、`test/note-format-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：設定画面に 2 つの区分として並ぶこと、simple で同じ欄が出ること

## 既知の制限
- Word（DOCX）には頭注が無い。頭注も Word の脚注になり、割合・文字の大きさ・線は効かない。
- 注の多い長い文書は組み直す分だけ時間がかかる（Linux のコンテナで、約 97 ページ・頭注 87 件が縦書き 13 秒、横書き 22 秒）。時間がかかりすぎるときは、注の一部が次のページへ回ることがある。
- Windows の実機、本物の Word は NOT VERIFIED。
