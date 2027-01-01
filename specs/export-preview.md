# 書き出しプレビュー・印刷ビュー・ソースコードモード

- 機能の略称：PRV（要件 ID の接頭辞）
- 追加バージョン：v0.2.x（dev0.2.x）
- 根拠：Product Owner の依頼（2026-12-13）と決定カード。#72（2026-11-15）「CM6 の実装後、水平方向の Preview モードは閉じる」「縦書きは Preview のみ、読み取り専用」「ソースは高度な編集・検証・復旧のための明示的な選択肢として維持する」、#73（同期ブロックは表示のみ）。
- 名前の指定（Product Owner、2026-12-14）：「ソースコードモード」「プレビュー」「印刷ビュー」。プレビュー類（プレビュー・印刷ビュー）は編集できない。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-PRV-01 モードの数と名前 | 書く / ソースコードモード / プレビュー / 印刷ビュー の 4 つ。プレビュー = 流す表示（ページに切らず、書き出しと同じ HTML を流す）、印刷ビュー = ページ表示（Vivliostyle、PDF と同じ組版） | 2026-12-14 |
| D-PRV-02 読み取り専用 | プレビューと印刷ビューは編集できない。同期ブロックの参照元はプレビューから開けない（書くビューのカードから開く） | 2026-12-14 |
| D-PRV-03 向きの正本 | 縦書き・横書きは書き出し設定の writingMode のみ。旧設定「文字方向」は廃止 | 2026-12-13 |
| D-PRV-04 経路 | 書き出しと同じ renderExportDocumentHtml（`features/export-pdf/shared/export-html.ts`）。プレビュー用の別変換は書かない | 2026-12-13 |
| D-PRV-05 止めない | 未解決の引用・見つからない画像・同期ブロックの失敗・参考文献マーカーの衝突があってもプレビューは止まらず、その場に印を出し、上部に「このままでは書き出せません」の理由を出す | 2026-12-13 |

## 要件

### PRV-01 プレビュー（流す表示）
- 受け入れ条件：コマンド `maginalia.renderer.showPreview` かボタン「プレビュー」で、書き出し設定（書体・字の大きさ・行間・縦横・段組・字下げ）を反映した本文が iframe に出る。本文の幅は用紙から余白を引いた値にそろう。縦書きでは、紙は本文の長さに合わせて左へ伸び、全部の文字が白い紙の上に載る。1 行の長さは用紙に合わせ、窓に収まらないときは窓の高さで折り返すので、横のスクロールだけで読める（2026-12-26）。ページに切らないので、脚注は文中に番号を置き、本文の後ろにまとめて並べる（2026-12-28）。
- 関連コード：`features/export-preview/shared/build-preview.ts`（`buildExportPreview`、`flowLayoutCss`、`flowDocumentHtml`）、`features/export-preview/renderer/view.ts`（`ExportPreviewView`）、`renderer/main.ts`（`applyViewMode`）、`exo/natural/src/dock.ts`
- テスト：`features/export-preview/shared/build-preview.test.ts`、`test/export-preview-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：コマンドとボタンの実機の操作、実際の見た目（縦書きの紙と横スクロール）、natural の ▤ が印刷ビューを開くこと

natural の原稿の右上の ▤ は印刷ビュー（ページの切れ目が見える）を開く（PO 2026-12-28）。流すプレビューは「表示」とコマンドから開く。

### PRV-02 印刷ビュー（ページ表示）
- 受け入れ条件：コマンド `maginalia.renderer.showPrintView` かボタン「印刷ビュー」で、PDF と同じ HTML を Vivliostyle で組んだページ（用紙・余白・柱・ノンブル）が出て、ページ数が表示される。iframe は `sandbox="allow-scripts"`（allow-same-origin なし）で、HTML は postMessage で渡す。組んだ全ページを 1 ページ目から下へ順に並べ、スクロールで最後のページまで読める（表示しているページの数は状態表示の数と一致）。見開きにはしない。縦書きでも 1 ページ目が上。PDF の出力は変わらない（2026-12-21：Vivliostyle は今のページ以外を `display:none` にするので、画面用の CSS で全ページを出す）。
- 関連コード：`features/export-preview/page/export-preview-frame.ts`（`typesetPages`、`PageViewMode`）、`features/export-preview/renderer/view.ts`（`ExportPreviewView`）
- テスト：`test/export-preview-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：用紙・余白・柱・ノンブルが PDF と同じになること、PDF の出力が変わらないこと（実機で PDF と並べて確かめる）

### PRV-03 書き出しと同じ内容
- 受け入れ条件：出典の表記（初出・著者年・前掲・同上）、参考文献一覧、ルビ・注、退避段落の除外、MOD の整形（export.quote / export.document）、同期ブロックの合成が、書き出しと同じに出る。
- 関連コード：`features/export-preview/shared/build-preview.ts`（`buildExportPreview`）、`renderer/export-renderer.ts`（`renderResolvedMarkdown`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）
- テスト：`renderer/export-renderer.test.ts`、`features/export-preview/shared/build-preview.test.ts`、`test/export-preview-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：出典の表記（著者年・前掲・同上）、参考文献一覧、MOD の整形が書き出しと同じになること（自動テストは解決済みの引用、ルビ・注、退避段落、同期ブロックの合成まで）

### PRV-04 止めずに印を出す
- 受け入れ条件：未解決・不正な引用は `〔引用：未解決〕`（Reviewer に接続できないときは `〔引用：Reviewer に接続できません〕`）、見つからない画像は `〔画像：<名前> が見つかりません〕` になり、残りは描かれる。上部の注意欄に理由が出る。書き出し（PDF）の挙動と文言は変わらない。
- 関連コード：`features/export-preview/shared/build-preview.ts`（`buildExportPreview`）、`renderer/export-renderer.ts`（`renderResolvedMarkdown`、`previewUnresolvedQuoteMark`）、`features/export-preview/renderer/view.ts`（`ExportPreviewView`）
- テスト：`renderer/export-renderer.test.ts`、`features/export-preview/shared/build-preview.test.ts`、`test/export-preview-smoke.mjs`（2027-01-01 PASS）

### PRV-05 更新の契機と性能
- 受け入れ条件：文書の変更・書き出し設定の変更・出典の表記の変更・Shelf の更新・同期ブロックの子の変更で、約 0.7 秒の debounce の後に組み直す。隠れている間は組まない。古い組み立ての結果は捨てる。印刷ビューは文書ごとに新しい iframe で組むので、組んでいる途中で設定を変えても（縦→横など）前の組版が次に残らない。プレビューと印刷ビューの切り替えでは組み直さない。アプリの外で変わった子は、表示していてウィンドウが隠れていない間は合成し直して比べ、違うときだけ組み直す。次の確認は前の確認が終わってから、その所要時間の 10 倍（最短 2 秒）後（2027-01-01）。タブで開いている子は開いている内容から読むので、アプリの外の変更は読み直すまで反映しない。
- 関連コード：`features/export-preview/renderer/controller.ts`（`ExportPreviewController`、`invalidate`、`setLayout`）、`features/export-preview/renderer/child-watch.ts`（`SyncedChildWatch`）、`features/export-preview/renderer/view.ts`（`showPages`）、`renderer/main.ts`（`syncedChildWatch`、`quoteResolveListeners`、`updateExportPresentationSettings`）
- テスト：`features/export-preview/renderer/controller.test.ts`、`features/export-preview/renderer/child-watch.test.ts`、`test/note-format-smoke.mjs`（組んでいる途中の縦→横。2027-01-01 PASS）。NOT VERIFIED：待ち時間が約 0.7 秒であること、Shelf の更新で組み直すこと、実機で同期ブロックの子の変更（アプリの内・外）で組み直すこと

### PRV-06 ソースコードモード
- 受け入れ条件：コマンド `maginalia.renderer.showSource` かボタンで、マーカー（引用・同期ブロック・参考文献）・front matter・記号がすべて文字のまま見え、行番号と等幅になり、編集できる。「ライブプレビュー」「字下げ」の保存設定は変わらない。書くに戻すと部品表示に戻り、元に戻す履歴は続く。
- 関連コード：`features/cm6-editor/renderer/cm6-surface.ts`（`setSourceView`）、`renderer/main.ts`（`applyViewMode`）
- テスト：`test/export-preview-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：等幅で表示されること、「ライブプレビュー」「字下げ」の保存設定が変わらないこと、IME の入力

### PRV-07 向きの付け替え
- 受け入れ条件：コマンド `maginalia.renderer.setHorizontal` / `setVertical`（ボタン「横書き」「縦書き」）は書き出し設定の writingMode を変え、プレビューが開いていなければプレビューに切り替える。設定「文字方向」は無い。
- 関連コード：`renderer/core-commands.ts`（`registerCoreCommands`、`setPreviewDirection`）、`renderer/main.ts`（`setExportWritingDirection`）
- テスト：`test/export-preview-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：プレビューが開いていないときにプレビューへ切り替わること、設定「文字方向」が無いこと

### PRV-08 旧 Preview（編集できる DOM プレビュー）の廃止
- 受け入れ条件：編集できるプレビュー、プレビュー上の表編集 UI、プレビューへの画像ドロップが無い。表の行・列のコマンドは書くビュー・ソースコードモードのキャレット位置の表を対象にする。CM6 の引用表示と書き出しは壊れていない。
- 関連コード：`renderer/main.ts`（`runTableOperation`、`applyViewMode`）、`features/export-preview/renderer/view.ts`（`ExportPreviewView`）
- テスト：`renderer/export-renderer.test.ts`、`test/export-preview-smoke.mjs`、`test/editor-cm6-smoke.mjs`（2 本とも 2027-01-01 PASS）。NOT VERIFIED：表の行・列のコマンドがキャレット位置の表を対象にすること、プレビューへの画像ドロップが無いこと

## 実機: 未確認
- 引用・同期ブロック・画像・ルビ・注を含む文書で、プレビュー・印刷ビュー・PDF を並べて見た目とページ数を比べること。縦書き 2 段。長い文書（50 枚相当）のもたつき。ソースコードモードでの IME 入力。
