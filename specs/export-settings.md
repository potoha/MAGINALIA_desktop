# 書き出し設定の拡張とプロジェクト単位のプリセット

- 機能の略称：EXP（要件 ID の接頭辞）
- 追加バージョン：v0.2.4
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.4 = 書き出し設定の拡張 #127 と標準の Knowledge Importer #34）。Issue #127（親 #118）。
- 範囲の決定（Product Owner、2026-12-06）：0.2.4 は #127 と、Importer の契約 #47 と Markdown・DOCX・テキスト PDF の取り込み #48。スキャン・OCR #49 は後の版。
- 追加の要望（Product Owner、2026-12-07 01:01・01:03 JST）：縦書きと横書き、字下げ、余白、段組。縦書きでは Markdown の表を操作なしで列が軸の表に組み替え、表の行・列の要素がすべて入って途切れないこと。
- 実装ブランチ：`claude/project-thread-22kgcb`

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-EXP-01 PDF の出力エンジン | Vivliostyle に一本化する（Product Owner）。実装は Vivliostyle.js（`@vivliostyle/core`）をアプリに同梱し、隔離した隠しウィンドウで組版して、Chromium の `printToPDF`（CSS のページサイズ）で PDF にする。開発時と配布版で同じ経路。別の Chromium や CLI の同梱は不要。外部の Vivliostyle CLI は開発時の比較用（`MAGINALIA_PDF_ENGINE=vivliostyle-cli`）だけに残す | 2026-12-06 |
| D-EXP-02 プリセットの保存先と形式 | `<プロジェクト>/.maginalia/export-presets.json`（`{version:1, defaultPresetId, presets:[{id, name, settings}]}`）。値だけを持ち、機械固有の絶対パスやフォントファイルのパスを持たない（書体は「明朝体」などの役割で持つ） | 2026-12-06（エージェント案を Product Owner が承認 2026-12-07） |
| D-EXP-03 既定値 | A4 縦、本文 明朝体 10.5pt、見出し ゴシック体、行間 1.7、余白 上下 25mm・左右 22mm、横書き、1 段、字下げあり、ページ番号あり。0.2.3 までの見た目（sans-serif）は書体「システムの標準」で選べる | 2026-12-06（エージェント案を Product Owner が承認 2026-12-07） |
| D-EXP-04 表の組み替え | 縦書きでは表も縦書きのまま組む（CSS の `writing-mode: vertical-rl` を表が継承する）。Markdown の行は右から左へ並ぶ列になり、見出し行は右端の列になる。原稿は変えない | 2026-12-07 |

## 設計

### 1. 設定値
- `ExportPresentationSettings`（`apps/desktop/src/export-presentation-settings.ts`）に、`margins {top,right,bottom,left}`（mm、5〜60）、`bodyFont` / `headingFont`（`mincho` / `gothic` / `biz-ud-mincho` / `biz-ud-gothic` / `sans-serif`）、`fontSize`（pt、7〜20）、`lineHeight`（1〜3）、`writingMode`（`horizontal` / `vertical`）、`columns`（1〜3）を足した。
- 0.2.3 までに保存された値（新しい項目が無い）は有効のまま読み、足りない項目は既定値で埋める（localStorage・IPC・プリセットのいずれも）。
- 書体は役割ごとの CSS フォントスタック（Windows の游明朝・游ゴシック・BIZ UD → macOS → Noto CJK → 総称）。

### 2. 設定の入口
- 既存の Settings Registry に行を足した（`renderer/export-settings-registration.ts`）。設定パネルの「書き出し」カテゴリにそのまま並ぶ。数値の範囲は設定パネルの `numberConstraints` 既定表で入力欄に付く。
- 書き込みは従来どおり 1 か所（registry → `updateExportPresentationSettings`）。

### 3. PDF の組版
- `renderExportDocumentHtml`（`export-pdf.ts`）が設定から CSS を作る。`@page` の余白、本文・見出しの書体、文字サイズ、行間、縦書き（`writing-mode: vertical-rl`）、段組（`column-count`）。
- 柱（ヘッダー）とページ番号は縦書きでも横書きのまま。
- `writePdfWithVivliostyleEngine`：一時フォルダにホスト HTML（文書は JSON 文字列として埋め込み、`<` はエスケープ、CSP つき）を書き、隠しウィンドウで `dist/vivliostyle/vivliostyle-page.js` を読み込む。ページが `window.__MAGINALIA_VIVLIOSTYLE_STATUS__` に完了を出したら、フォントと画像を待って `printToPDF`。組版エラー・時間切れ・不正な PDF のときは保存先を変えない。ウィンドウは従来の隔離（専用 partition、sandbox、外部通信の遮断）のまま。

### 4. 表（EXP-12）
- 表は行の長さ（inline-size）を超えない。セルは折り返す（`overflow-wrap: anywhere`）。6 文字以下の短いセル（年・番号・分類記号）は 1 行に保つ。見出しはページごとに繰り返し（`table-header-group`）、行の途中では改ページしない。長い表は次のページへ続く。
- 縦書きでは表がそのまま縦書きになり、行が列に組み替わる。

### 5. プリセット（モジュール）
```
apps/desktop/src/features/export-presets/
  manifest.ts      コマンド
  shared/          preset-schema.ts, ipc-contract.ts, preload-api.ts
  main/            export-presets-main.ts（プロジェクトの root を projectId から main 側で解決。送信元を検証、無ければ全要求を拒否）
  renderer/        export-presets-service.ts, export-settings-port.ts（registry 経由で読み書き）, export-presets-category.ts（設定パネルのカテゴリ）, register.ts, export-presets.css
```
- プロジェクトを開いたとき、既定のプリセットがあれば 1 回だけ適用して通知する。
- 壊れたファイルは `export-presets.json.corrupt-<時刻>` に退避（削除しない）。新しい版のファイルは上書きしない（読み取り専用）。書き込みは一時ファイル → rename。

## 要件

### EXP-01 余白を設定でき、PDF に反映される
- 受け入れ条件：上・下・左・右の余白を mm（5〜60）で設定でき、PDF のページ余白に反映される。範囲外は保存されず、行内にエラーが出る。
- 関連コード：`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`export-presentation-settings.test.ts`、`renderer/export-settings-registration.test.ts`、`export-pdf.test.ts`。NOT VERIFIED：設定パネルの行内にエラーが出ること、出来た PDF の余白の実寸（自動テストは組版に渡す CSS まで）
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-02 本文と見出しの書体を日本語の書体から選べる
- 受け入れ条件：本文と見出しの書体を、明朝体・ゴシック体・BIZ UD明朝・BIZ UDゴシック・システムの標準から選べ、PDF に反映される。保存値は書体の役割で、フォントファイルのパスではない。
- 関連コード：`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`export-presentation-settings.ts`（`EXPORT_FONT_STACKS`）
- テスト：`export-presentation-settings.test.ts`、`renderer/export-settings-registration.test.ts`、`export-pdf.test.ts`、`features/export-presets/shared/preset-schema.test.ts`。NOT VERIFIED：出来た PDF の書体（実機で PDF を開いて確かめる）
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-03 文字サイズと行間を設定できる
- 受け入れ条件：本文の文字サイズ（pt、7〜20）と行間（1〜3）を設定でき、PDF に反映される。見出しは本文に比例する。
- 関連コード：`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`export-presentation-settings.test.ts`、`renderer/export-settings-registration.test.ts`、`export-pdf.test.ts`。NOT VERIFIED：見出しの大きさが本文に比例すること、出来た PDF の見た目
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-04 PDF のエンジンは Vivliostyle に一本化されている
- 受け入れ条件：開発時もパッケージ版も、PDF は同梱の Vivliostyle.js で組版される（D-EXP-01）。組版の失敗・時間切れでは保存先のファイルを変えず、一時ファイルを残さない。
- 関連コード：`export-pdf.ts`（`writePdfWithVivliostyleEngine`、`renderVivliostyleHostHtml`）、`features/export-pdf/page/vivliostyle-page.ts`（`typesetPages`）、`main.ts`（`writePdf`、`writePdfWithVivliostyleEngine`）、`vite.config.mts`（`vivliostyle`）
- テスト：`export-pdf.test.ts`、`test/export-smoke.mjs`（Electron で PDF を実際に作り、画像の埋め込みを確認。2027-01-01 PASS）。NOT VERIFIED：パッケージ版での組版、OS の一時フォルダに一時ファイルが残らないこと
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-05 既定値で読みやすい出力になる
- 受け入れ条件：何も設定しなくても、D-EXP-03 の既定値で組まれる。0.2.3 までの保存値は失われず、足りない項目だけ既定値になる。
- 関連コード：`export-presentation-settings.ts`（`DEFAULT_EXPORT_PRESENTATION_SETTINGS`、`createExportPresentationSettings`）、`features/export-presets/shared/preset-schema.ts`（`parseExportPresetsFile`）
- テスト：`export-presentation-settings.test.ts`、`features/export-presets/shared/preset-schema.test.ts`。NOT VERIFIED：localStorage と IPC から古い値を読む経路そのもの
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-06 設定をプロジェクト単位のプリセットとして保存できる
- 受け入れ条件：現在の書き出し設定に名前を付けてプロジェクトに保存でき、適用・上書き・名前の変更・削除ができる。保存先は D-EXP-02 のファイルで、再起動後も保持される。プロジェクトが開かれていないときは理由を表示して何もしない。
- 関連コード：`features/export-presets/renderer/export-presets-service.ts`（`createExportPresetsService`）、`features/export-presets/renderer/export-settings-port.ts`（`createRegistryExportSettingsPort`）、`features/export-presets/renderer/export-presets-category.ts`（`createExportPresetsCategory`）、`features/export-presets/main/export-presets-main.ts`（`createExportPresetsStore`）、`features/export-presets/shared/preset-schema.ts`（`validateExportPresetsFile`）
- テスト：`features/export-presets/renderer/export-presets-service.test.ts`、`features/export-presets/main/export-presets-main.test.ts`、`features/export-presets/shared/preset-schema.test.ts`。NOT VERIFIED：設定パネルの「書き出しプリセット」の画面操作
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-07 プロジェクトの既定プリセット
- 受け入れ条件：プリセットの 1 つをプロジェクトの既定にでき、そのプロジェクトを開いたときに 1 回だけ適用され、通知が出る。既定のプリセットを削除すると既定は解除される。
- 関連コード：`features/export-presets/renderer/export-presets-service.ts`（`createExportPresetsService`、`setDefault`、`remove`）、`features/export-presets/renderer/register.ts`（`registerExportPresets`）
- テスト：`features/export-presets/renderer/export-presets-service.test.ts`、`features/export-presets/main/export-presets-main.test.ts`
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-08 すべてコマンドパレットから実行できる
- 受け入れ条件：`maginalia.export.openSettings`（書き出し設定を開く）、`maginalia.exportPreset.open`、`maginalia.exportPreset.saveCurrent`、`maginalia.exportPreset.applyDefault`、`maginalia.exportPreset.next` がパレットにある。個々の値の変更は書き出し設定のカテゴリで行う。
- 関連コード：`features/export-presets/manifest.ts`（`EXPORT_PRESETS_COMMANDS`）、`features/export-presets/renderer/register.ts`（`registerExportPresets`）
- テスト：`features/export-presets/renderer/export-presets-service.test.ts`
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-09 独立モジュール
- 受け入れ条件：プリセットは `features/export-presets/` にまとまり、`renderer/main.ts` は登録 1 行（と、設定パネルの登録への `extraCategories` の追加と `exportCategory` の 1 行、import）、`src/main.ts` は登録 1 行（と import）、`preload-api.ts` は公開 1 行と型 1 行。
- 備考：設定値そのものの拡張（EXP-01〜03・10・11）は既存の書き出しコードの変更で、`renderer/main.ts` の `updateExportPresentationSettings` に余白の合成 1 行を足した。
- 関連コード：`features/export-presets/renderer/register.ts`（`registerExportPresets`）、`features/export-presets/main/export-presets-main.ts`（`registerExportPresetsMain`）、`features/export-presets/shared/preload-api.ts`（`createExportPresetsPreloadApi`）、`renderer/main.ts`（`registerExportPresets`）、`main.ts`（`registerExportPresetsMain`）、`preload-api.ts`（`createExportPresetsPreloadApi`）
- テスト：`features/export-presets/boundary.test.ts`
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-10 縦書きと横書き
- 受け入れ条件：組み方向を横書き・縦書きから選べる。縦書きでは本文が右から左へ縦に組まれ、ページも右から左へ進む。柱とページ番号は横書きのまま。コードブロックは横書きのまま。
- 関連コード：`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`export-presentation-settings.test.ts`、`export-pdf.test.ts`。NOT VERIFIED：出来た PDF でページが右から左へ進むことと見た目
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-11 段組
- 受け入れ条件：本文を 1〜3 段に組める。縦書きでは段が上下に並ぶ。
- 関連コード：`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`renderer/export-settings-registration.ts`（`registerExportPresentationSettings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`export-presentation-settings.test.ts`、`export-pdf.test.ts`。NOT VERIFIED：出来た PDF の段の並び（縦書きの上下を含む）
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

### EXP-12 表が途切れない（縦書きでは行と列を組み替える）
- 受け入れ条件：Markdown の表は、横書きでも縦書きでも行の長さを超えず、すべての行・列・セルの内容が PDF に入る。長い表は次のページへ続き、見出しが繰り返される。縦書きでは原稿を変えずに、行が列（右から左）に組み替わる。
- 関連コード：`features/export-pdf/shared/export-html.ts`（`tableHtml`）
- テスト：`export-pdf.test.ts`（CSS）。NOT VERIFIED：出来た PDF にすべての行・列・セルが入り、見出しが繰り返されること（自動テストは無い。2026-12-07 に Linux の Electron で 8 列 30 行の表を縦横それぞれ PDF にし、30 行すべてのテキストが入ることを手で確認した記録がある）
- 状態：検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58：自動 16 項目 PASS、PDF の見た目は Product Owner が OK。手元のファイルでの手動の通し確認は未実施）

## 既知の制限
1. DOCX（Pandoc）には、今回の余白・書体・文字サイズ・行間・縦書き・段組は反映しない（用紙サイズと向きは従来どおり）。DOCX のプレビューと合わせて #118 で扱う。
2. 縦書きの半角数字は横倒しになる（縦中横は未対応）。
3. Menu ビューの古い書き出しパネルには新しい項目を足していない（設定パネルの「書き出し」で編集する）。
4. クラウドの Linux には游明朝が無いため、縦書きの漢字の見え方はフォールバック書体のもの。Windows 実機で確認する。

## 未決事項
なし（D-EXP-02・D-EXP-03 は 2026-12-07 に PO が承認した）。
