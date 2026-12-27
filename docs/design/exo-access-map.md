# 機能一覧（exo/classic）への到達マップ

<!-- このファイルは生成物です。直接編集しないでください。再生成: node exo/classic/scripts/build-access-map.mjs -->

## 1. 凡例と生成方法

- このファイルは `exo/classic/scripts/build-access-map.mjs` が `apps/desktop/src` を静的に読んで生成する（手書きの一覧は持たない）。
- 再生成: `node exo/classic/scripts/build-access-map.mjs` ／ 最新かどうかの確認: `node exo/classic/scripts/build-access-map.mjs --check`（差があれば終了コード 1）。
- 対象は、registry に登録される public コマンド。`visibility: "internal"` の宣言は対象外（末尾に列挙）。
- 「既存のマウス入口」は、アプリケーションメニュー、右クリックメニュー、ユーティリティバー、画面のボタン（`data-command-id` / `data-workbench-command` と、クリックに結ばれた `executeCommand("…")`）から静的に拾った入口。括弧内は到達までの目安クリック数。
- コマンドパレットは全コマンドを持つが、キーボード専用の入口として扱い、マウス入口には数えない。
- 「機能一覧での経路」は、Menu ビューを開く（1）→ グループを開く（2）→ ボタン（3）の 3 クリック。機能一覧は `CommandRegistry.list(ctx, true)` の public コマンドをすべて出す。グループ名は、宣言の `category`、なければ機能ごとの登録側の `category`、なければ `maginalia.<区分>` の対応表（`function-index.ts` の `SEGMENT_LABELS`）からの静的推定で、実機の表示と違うことがある。
- タイトルは登録時の文字列のまま（英語のものは未翻訳）。
- 状態: 「届く（既存）」= 既存のマウス入口がある／「届く（機能一覧のみ）」= 機能一覧が初めて届かせる／「届かない」= 登録宣言も入口も検出できない（要確認）。
- 静的解析であり、実行時の registry との一致は実機で確認する（コマンドパレットの件数と機能一覧の件数を見比べる）。
- 静的解析の限界: `when` が常に偽のコマンドは検出できない（機能一覧はその場合もボタンを無効表示で出す）。

## 2. 到達表

| id | タイトル | 既存のマウス入口（クリック数） | 機能一覧での経路 | 状態 |
| --- | --- | --- | --- | --- |
| `maginalia.authoring.collapseSpaces` | 選択範囲の余分な空白をまとめる | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.insertEmphasisNote` | （傍点引用者）を付ける | 右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertFootNote` | 脚注を入れる | 右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertHeadNote` | 頭注を入れる | 右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertNote` | 注を入れる | ユーティリティバー「注」（1）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertNumberedNote` | 注番号を入れて本文を書く | 右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertRuby` | ルビを付ける… | ユーティリティバー「ルビ」（1）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertSic` | （ママ）を付ける | 右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.insertSupplement` | 〔 〕で補う | 右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.joinLines` | 選択範囲の行を結合 | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.removeBlankLines` | 選択範囲の空行を削除 | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.removeSpaces` | 選択範囲の空白をすべて削除 | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.toFullWidth` | 選択範囲を全角にする | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.toHalfWidth` | 選択範囲を半角にする | ユーティリティバー「半角」（1）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.toggleBouten` | 傍点を付ける・外す | 右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.authoring.toggleNoIndent` | この段落は字下げしない（切り替え） | なし | Menu →「執筆」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.authoring.toggleRetreat` | コメントにする・外す | ユーティリティバー「コメント」（1）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.bibliography.addManual` | 参考文献を手で追加… | なし | Menu →「参考文献」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.bibliography.check` | 参考文献の不足を確かめる | なし | Menu →「参考文献」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.bibliography.edit` | 参考文献を見る・直す… | なし | Menu →「参考文献」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.citations.findUses` | この引用を使っている文書を探す | 右クリックメニュー（editor.quote-ref）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.citations.list` | Project の引用一覧（出典ごと） | なし | Menu →「引用」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.collector.clearSaveDestination` | Collector の保存先を解除 | アプリケーションメニュー「ファイル」>「Collector の保存先を解除…」（2） | Menu →「Collector」→ ボタン（3） | 届く（既存） |
| `maginalia.collector.configureSaveDestination` | Collector の保存先を設定 | アプリケーションメニュー「ファイル」>「Collector の保存先を設定…」（2） | Menu →「Collector」→ ボタン（3） | 届く（既存） |
| `maginalia.collector.openBrowserExtensions` | ブラウザーで拡張機能の画面を開く | なし | Menu →「Collector」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.collector.setup` | Collector 連携を設定 | アプリケーションメニュー「ファイル」>「Collector 連携を設定…」（2） | Menu →「Collector」→ ボタン（3） | 届く（既存） |
| `maginalia.document.activateNext` | 次のタブへ切り替え | なし | Menu →「文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.document.activatePrevious` | 前のタブへ切り替え | なし | Menu →「文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.document.applyProperties` | Apply Properties | 画面のボタン「Apply」（1）<br>画面のボタン／行の操作（1） | Menu →「Document」→ ボタン（3） | 届く（既存） |
| `maginalia.document.closeView` | アクティブなタブを閉じる | 画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「タブを閉じる」（2） | Menu →「Document」→ ボタン（3） | 届く（既存） |
| `maginalia.document.export` | Export Markdown | 画面のボタン「Export Markdown」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「Markdown をエクスポート…」（2） | Menu →「文書」→ ボタン（3） | 届く（既存） |
| `maginalia.document.exportDocx` | Export DOCX | 画面のボタン「Export DOCX」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「DOCX にエクスポート…」（2） | Menu →「文書」→ ボタン（3） | 届く（既存） |
| `maginalia.document.exportPdf` | Export PDF | 画面のボタン「Export PDF」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「PDF にエクスポート…」（2） | Menu →「文書」→ ボタン（3） | 届く（既存） |
| `maginalia.document.open` | ドキュメントを開く | 画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「ドキュメントを開く…」（2） | Menu →「ドキュメント」→ ボタン（3） | 届く（既存） |
| `maginalia.document.preflight` | 書き出し前のチェック | なし | Menu →「書き出し」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.document.reloadProperties` | Reload Properties | 画面のボタン「Reload Properties」（1）<br>画面のボタン／行の操作（1） | Menu →「Document」→ ボタン（3） | 届く（既存） |
| `maginalia.document.save` | Save Document | 画面のボタン「Save」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「保存」（2） | Menu →「文書」→ ボタン（3） | 届く（既存） |
| `maginalia.documentHistory.open` | この文書の前の状態を見る… | なし | Menu →「履歴」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.alignImageCenter` | この画像を中央に揃える | 右クリックメニュー（editor.media）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.alignImageDefault` | この画像の揃えを文書の設定に戻す | 右クリックメニュー（editor.media）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.alignImageLeft` | この画像を左に揃える | 右クリックメニュー（editor.media）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.alignImageRight` | この画像を右に揃える | 右クリックメニュー（editor.media）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.clearFormatting` | 書式を消す | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.cycleHeading` | 見出し（押すたびにレベルを下げる） | ユーティリティバー「見出し」（1）<br>右クリックメニュー（editor.caret）（2） | Menu →「Editor」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.cycleHeadingNumberSeparator` | 章番号の区切りを替える（- , .） | なし | Menu →「執筆」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.findInDocument` | 本文内を検索 | アプリケーションメニュー「編集」>「本文内を検索」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.importImage` | Import Image | ユーティリティバー「画像」（1）<br>アプリケーションメニュー「挿入」>「画像を挿入…」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.media）（2） | Menu →「Editor」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.insertExternalLink` | Insert External Link | ユーティリティバー「リンク」（1）<br>アプリケーションメニュー「挿入」>「外部リンクを挿入」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.link.external）（2）<br>右クリックメニュー（editor.link.internal）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.insertHorizontalRule` | 区切り線を入れる | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.insertInternalLink` | Insert Internal Link | ユーティリティバー「内部リンク」（1）<br>アプリケーションメニュー「挿入」>「Project 内リンクを挿入」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.link.external）（2）<br>右クリックメニュー（editor.link.internal）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.insertProjectSearchSelection` | 検索結果の選択範囲を挿入 | なし | Menu →「Editor」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.insertTable` | Insert Table | ユーティリティバー「表」（1）<br>アプリケーションメニュー「挿入」>「表を挿入」（2） | Menu →「Editor」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.moveOutlineUnitDown` | このまとまりを下へ移す | 右クリックメニュー（editor.caret）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.moveOutlineUnitUp` | このまとまりを上へ移す | 右クリックメニュー（editor.caret）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.redo` | Redo | ユーティリティバー「やり直す」（1）<br>アプリケーションメニュー「編集」>「やり直す」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.link.external）（2）<br>右クリックメニュー（editor.link.internal）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.replaceInDocument` | 本文内を置換 | アプリケーションメニュー「編集」>「本文内を置換」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.selectOutlineUnit` | このまとまりを子ごと選ぶ | 右クリックメニュー（editor.caret）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading1` | （動的生成） | アプリケーションメニュー「書式」>「見出し 1」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading2` | （動的生成） | アプリケーションメニュー「書式」>「見出し 2」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading3` | （動的生成） | アプリケーションメニュー「書式」>「見出し 3」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading4` | （動的生成） | アプリケーションメニュー「書式」>「見出し 4」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading5` | （動的生成） | アプリケーションメニュー「書式」>「見出し 5」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setHeading6` | （動的生成） | アプリケーションメニュー「書式」>「見出し 6」（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.setImageSize` | 画像の大きさを変える… | なし | Menu →「執筆」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.setParagraph` | Set Paragraph | ユーティリティバー「本文」（1）<br>アプリケーションメニュー「書式」>「段落」（2）<br>右クリックメニュー（editor.caret）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleBlockquote` | Toggle Blockquote | ユーティリティバー「字下げ」（1）<br>アプリケーションメニュー「書式」>「字下げ（引用の段落）」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleBold` | Toggle Bold | ユーティリティバー「太字」（1）<br>アプリケーションメニュー「書式」>「太字」（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleBulletList` | Toggle Bulleted List | ユーティリティバー「•」（1）<br>アプリケーションメニュー「書式」>「箇条書き」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleChecklist` | チェックリストにする・外す | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleHeadingNumbers` | 章番号を付ける・外す | なし | Menu →「執筆」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleHeadingUnnumbered` | この見出しに章番号を付けない（切り替え） | 右クリックメニュー（editor.caret）（2） | Menu →「執筆」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleHighlight` | ハイライトを付ける・外す | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleInlineCode` | Toggle Inline Code | ユーティリティバー「コード」（1）<br>アプリケーションメニュー「書式」>「インラインコード」（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleItalic` | Toggle Italic | ユーティリティバー「強調」（1）<br>アプリケーションメニュー「書式」>「斜体」（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleLivePreview` | ライブプレビューを切り替え | なし | Menu →「エディタ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleNumberedList` | Toggle Numbered List | ユーティリティバー「1.」（1）<br>アプリケーションメニュー「書式」>「番号付きリスト」（2）<br>右クリックメニュー（editor.caret）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.editor.toggleOutlineIndent` | 見出しに合わせた字下げを切り替え | なし | Menu →「エディタ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleStrikethrough` | 打ち消し線を付ける・外す | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.toggleUnderline` | 下線を付ける・外す | なし | Menu →「書式」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.editor.undo` | Undo | ユーティリティバー「戻す」（1）<br>アプリケーションメニュー「編集」>「元に戻す」（2）<br>右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.link.external）（2）<br>右クリックメニュー（editor.link.internal）（2） | Menu →「編集」→ ボタン（3） | 届く（既存） |
| `maginalia.exo.active` | 画面の形 | なし | Menu →「画面」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.exo.openFunctionIndex` | 機能一覧を開く | アプリケーションメニュー「表示」>「機能一覧」（2） | Menu →「View」→ ボタン（3） | 届く（既存） |
| `maginalia.exo.scale` | 文字とボタンの大きさ | なし | Menu →「画面」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.explorer.createFile` | Create Markdown File | なし | Menu →「Explorer」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.explorer.delete` | ごみ箱へ移動 | 右クリックメニュー（explorer.entry）（2） | Menu →「Explorer」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.insertSyncedBlock` | 同期ブロックとして挿入 | 右クリックメニュー（explorer.entry）（2） | Menu →「Explorer」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.newFolder` | 新しいフォルダー | 右クリックメニュー（explorer.entry）（2） | Menu →「Explorer」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.newMemo` | （動的生成） | 右クリックメニュー（explorer.entry）（2） | Menu →「エクスプローラー」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.open` | 開く | 右クリックメニュー（explorer.entry）（2） | Menu →「Explorer」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.rename` | 名前を変更 | 右クリックメニュー（explorer.entry）（2） | Menu →「Explorer」→ ボタン（3） | 届く（既存） |
| `maginalia.explorer.toggleShowAll` | すべてのファイルを表示 | なし | Menu →「Explorer」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.export.openSettings` | 書き出し設定を開く | なし | Menu →「書き出し」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.exportPreset.applyDefault` | プロジェクト既定の書き出しプリセットを適用 | なし | Menu →「その他」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.exportPreset.next` | 次の書き出しプリセットを適用 | なし | Menu →「その他」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.exportPreset.open` | 書き出しプリセットを開く | なし | Menu →「その他」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.exportPreset.saveCurrent` | 現在の書き出し設定をプリセットとして保存 | なし | Menu →「その他」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.help.cheatSheet` | ショートカット一覧 | アプリケーションメニュー「ヘルプ」>「ショートカット一覧」（2） | Menu →「ヘルプ」→ ボタン（3） | 届く（既存） |
| `maginalia.help.openManual` | 取扱説明書を開く | アプリケーションメニュー「ヘルプ」>「取扱説明書を開く」（2） | Menu →「Help」→ ボタン（3） | 届く（既存） |
| `maginalia.history.autosave.list` | 細かい履歴を見る | なし | Menu →「履歴」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.history.autosave.recordNow` | 細かい履歴に今すぐ記録 | なし | Menu →「履歴」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.knowledge.import` | 資料を取り込む… | なし | Menu →「資料」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.knowledge.ocr` | 資料の文字認識をやり直す（OCR） | なし | Menu →「資料」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.knowledge.open` | 取り込んだ資料を開く | なし | Menu →「資料」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.knowledge.search` | 取り込んだ資料を検索 | なし | Menu →「資料」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.libraryIndex.rebuild` | ライブラリ索引を作り直す | なし | Menu →「索引」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.libraryIndex.search` | ライブラリ索引で探す… | なし | Menu →「索引」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.link.openExternalAtCursor` | Open External Link at Cursor | 右クリックメニュー（editor.link.external）（2） | Menu →「Links」→ ボタン（3） | 届く（既存） |
| `maginalia.link.openInternalAtCursor` | Open Internal Link at Cursor | 右クリックメニュー（editor.link.internal）（2） | Menu →「Links」→ ボタン（3） | 届く（既存） |
| `maginalia.manuscriptCount.countPages` | ページ数を数える | なし | Menu →「文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.manuscriptCount.open` | 文字数の内訳を見る | なし | Menu →「文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.mods.installFolder` | MOD を導入する（フォルダから）… | なし | Menu →「MOD」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.mods.installZip` | MOD を導入する（ZIP から）… | なし | Menu →「MOD」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.mods.manage` | MOD の一覧と管理… | なし | Menu →「MOD」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.mods.openFolder` | Open Mods folder | 画面のボタン／行の操作（1） | Menu →「MOD」→ ボタン（3） | 届く（既存） |
| `maginalia.mods.reload` | Reload Mods | 画面のボタン／行の操作（1） | Menu →「MOD」→ ボタン（3） | 届く（既存） |
| `maginalia.mods.remove` | MOD を削除する… | なし | Menu →「MOD」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.mods.toggle` | MOD を有効・無効にする… | なし | Menu →「MOD」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.notation.arabicToKanji` | 算用数字を漢数字にする（1 件ずつ確認） | なし | Menu →「表記」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.notation.convertEra` | 和暦・西暦を換算（この箇所） | 右クリックメニュー（editor.caret）（2）<br>右クリックメニュー（editor.selection）（2） | Menu →「表記」→ ボタン（3） | 届く（既存） |
| `maginalia.notation.editDictionary` | 数字の除外辞書を編集 | なし | Menu →「表記」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.notation.kanjiToArabic` | 漢数字を算用数字にする（1 件ずつ確認） | なし | Menu →「表記」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.notation.unifyKanji` | 漢数字の書き方を揃える（二九八〇／二千九百八十） | なし | Menu →「表記」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.notation.unifyWidth` | 英数字の半角・全角を揃える | なし | Menu →「表記」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.project.create` | Create Project | なし | Menu →「Project」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.project.insertExcerpt` | Project の文書の一部を挿入… | なし | Menu →「Project」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.project.open` | Open another Project | アプリケーションメニュー「ファイル」>「別の Project を開く…」（2） | Menu →「Project」→ ボタン（3） | 届く（既存） |
| `maginalia.project.openFile` | Open Project document | なし | Menu →「Project」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.quote.correctAtCursor` | この引用の誤りを直す… | 右クリックメニュー（editor.quote-ref）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.quote.excerptAtCursor` | この引用から一部を切り出す… | 右クリックメニュー（editor.quote-ref）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.quote.insertSelectedInline` | 選んだ引用を文中に挿入 | ユーティリティバー「引用を文中に」（1）<br>右クリックメニュー（editor.caret）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.quote.insertSelectedPart` | 選んだ引用の一部を挿入… | ユーティリティバー「引用の一部…」（1）<br>右クリックメニュー（editor.caret）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.quote.toggleDisplay` | 引用を文中／段落で切り替え | ユーティリティバー「文中⇔段落」（1）<br>右クリックメニュー（editor.quote-ref）（2） | Menu →「引用」→ ボタン（3） | 届く（既存） |
| `maginalia.referenceView.close` | 横の文書を閉じる | なし | Menu →「別の Project の文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.referenceView.open` | 別の Project の文書を見る… | なし | Menu →「別の Project の文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.referenceView.reload` | 横の文書を読み直す | なし | Menu →「別の Project の文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.referenceView.switchProject` | 横の文書の Project に切り替える | なし | Menu →「別の Project の文書」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.references.refresh` | Refresh References | 画面のボタン「Refresh References」（1）<br>画面のボタン／行の操作（1）<br>右クリックメニュー（editor.quote-ref）（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.setHorizontal` | 書き出しを横書きに | ユーティリティバー「横書き」（1）<br>画面のボタン「横書き」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「書式」>「書き出しを横書きに」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.setVertical` | 書き出しを縦書きに | ユーティリティバー「縦書き」（1）<br>画面のボタン「縦書き」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「書式」>「書き出しを縦書きに」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.showEdit` | 書く（エディタ） | 画面のボタン「書く」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「書く（エディタ）」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.showPreview` | プレビュー（読み取り専用） | 画面のボタン「プレビュー」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「プレビュー」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.showPrintView` | 印刷ビュー（読み取り専用） | 画面のボタン「印刷ビュー」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「印刷ビュー」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.renderer.showSource` | ソースコードモード | 画面のボタン「ソースコードモード」（1）<br>画面のボタン「ソースコードモードで開く」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「ソースコードモード」（2） | Menu →「その他」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.activate` | Activate Repository | 画面のボタン／行の操作（1） | Menu →「Repository」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.create` | Create Repository | 画面のボタン／行の操作（1） | Menu →「Repository」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.history.openCopy` | Open Repository History Copy | 画面のボタン／行の操作（1） | Menu →「Repository History」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.history.record` | Record Repository History | 画面のボタン／行の操作（1） | Menu →「Repository History」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.history.refresh` | Refresh Repository History | 画面のボタン／行の操作（1） | Menu →「Repository History」→ ボタン（3） | 届く（既存） |
| `maginalia.repository.open` | Open Repository | 画面のボタン／行の操作（1） | Menu →「Repository」→ ボタン（3） | 届く（既存） |
| `maginalia.search.projectMarkdown` | Project 内の Markdown を検索 | なし | Menu →「Search」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.close` | 設定を閉じる | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.createProjectTemplate` | プロジェクト設定テンプレートを作成 | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.exportKeybindings` | ショートカットをファイルに書き出し | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.focusSearch` | 設定を検索 | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.importKeybindings` | ショートカットをファイルから読み込み | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.open` | 設定 | 画面のボタン／行の操作（1）<br>アプリケーションメニュー「ファイル」>「設定…」（2） | Menu →「設定」→ ボタン（3） | 届く（既存） |
| `maginalia.settings.resetCurrentCategory` | このカテゴリをリセット | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.resetCurrentSetting` | この設定を既定値に戻す | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.resetProject` | プロジェクト設定をすべてリセット | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.resetUser` | ユーザー設定をすべてリセット | なし | Menu →「設定」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.settings.shortcuts` | ショートカット設定 | アプリケーションメニュー「ファイル」>「ショートカット設定…」（2） | Menu →「設定」→ ボタン（3） | 届く（既存） |
| `maginalia.shelf.addSelection` | 選んだ文を Shelf に追加… | 右クリックメニュー（editor.selection）（2） | Menu →「Shelf」→ ボタン（3） | 届く（既存） |
| `maginalia.shelf.changePrivateShelf` | Shelf の登録先を変更… | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.closeReviewer` | エディターに戻る | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.correctSelected` | 本棚で選んだ引用の誤りを直す… | なし | Menu →「引用」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.insertSelectedQuote` | 選択した引用を挿入 | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.openReviewer` | 取り込む・確認する | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.refresh` | Refresh Shelf | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.shelf.search` | Shelf を検索 | なし | Menu →「Shelf」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.disconnect` | バックアップの接続を解除 | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.now` | 今すぐ同期 | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.reconnect` | 再接続 | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.restore` | 別の端末・以前のバックアップから復元 | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.sendMode` | バックアップの送り方を変える | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.setup` | バックアップ・共有を始める | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.sync.showStatus` | 同期の状態を見る | なし | Menu →「バックアップ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.syncedBlock.insertDocument` | Insert as Synced Block | なし | Menu →「Project」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.syncedBlock.openSource` | Open Synced Block Source | なし | Menu →「Project」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.addColumnAfter` | addColumnAfter | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.addColumnBefore` | addColumnBefore | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.addRowAbove` | addRowAbove | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.addRowBelow` | addRowBelow | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.alignCenter` | alignCenter | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.alignLeft` | alignLeft | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.alignRight` | alignRight | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.delete` | 表: 表を消す | なし | Menu →「Table」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.deleteColumn` | deleteColumn | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.deleteRow` | deleteRow | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.duplicateColumn` | duplicateColumn | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.duplicateRow` | duplicateRow | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.moveColumnLeft` | moveColumnLeft | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.moveColumnRight` | moveColumnRight | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.moveRowDown` | moveRowDown | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.moveRowUp` | moveRowUp | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.sortAscending` | sortAscending | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.table.sortDescending` | sortDescending | なし | Menu →「表」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.theme.export` | テーマを書き出す | なし | Menu →「テーマ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.theme.import` | テーマを読み込む | なし | Menu →「テーマ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.theme.next` | 次のテーマに切り替える | なし | Menu →「テーマ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.theme.open` | テーマを開く | なし | Menu →「テーマ」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.back` | チュートリアル: 前にもどる | なし | Menu →「使い方」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.basics` | チュートリアル（基礎）を始める | なし | Menu →「使い方」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.close` | チュートリアルを終わる | なし | Menu →「使い方」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.doIt` | チュートリアル: 代わりにやる | なし | Menu →「使い方」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.next` | チュートリアル: 次へ | なし | Menu →「使い方」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.tutorial.open` | チュートリアルをえらぶ… | アプリケーションメニュー「ヘルプ」>「チュートリアルをえらぶ…」（2） | Menu →「使い方」→ ボタン（3） | 届く（既存） |
| `maginalia.view.show.library` | （動的生成） | アプリケーションメニュー「表示」>「Shelf」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.show.menu` | （動的生成） | アプリケーションメニュー「表示」>「メニュー」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.show.properties` | （動的生成） | アプリケーションメニュー「表示」>「プロパティ」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.show.workspace` | （動的生成） | アプリケーションメニュー「表示」>「Project」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.toggleActivityBar` | Toggle Activity Bar | 画面のボタン「Activity」（1）<br>画面のボタン「A」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「アクティビティバーを表示／非表示」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.toggleEditorOnly` | Toggle Editor-only Mode | 画面のボタン「Editor only」（1）<br>画面のボタン「E」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「エディターのみの表示を切り替え」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.togglePrimarySidebar` | Toggle Primary Sidebar | 画面のボタン「Primary」（1）<br>画面のボタン「P」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「Project サイドバーを表示／非表示」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.view.toggleSecondarySidebar` | Toggle Secondary Sidebar | 画面のボタン「Secondary」（1）<br>画面のボタン「S」（1）<br>画面のボタン／行の操作（1）<br>アプリケーションメニュー「表示」>「Shelf サイドバーを表示／非表示」（2） | Menu →「表示」→ ボタン（3） | 届く（既存） |
| `maginalia.workbench.showCommandPalette` | Show Command Palette | ユーティリティバー「その他…」（1）<br>アプリケーションメニュー「表示」>「コマンドパレットを表示…」（2） | Menu →「Workbench」→ ボタン（3） | 届く（既存） |
| `maginalia.workbench.showQuickOpen` | Quick Open document | アプリケーションメニュー「ファイル」>「Project 内の文書を開く…」（2） | Menu →「Workbench」→ ボタン（3） | 届く（既存） |
| `maginalia.workdesk.copyToProject` | Copy Research Table Document to Project | 右クリックメニュー（editor.caret）（2） | Menu →「Research Table」→ ボタン（3） | 届く（既存） |
| `maginalia.workdesk.create` | Create Research Table | アプリケーションメニュー「ファイル」>「Research Table を作成…」（2） | Menu →「Research Table」→ ボタン（3） | 届く（既存） |
| `maginalia.workdesk.createProject` | New Project | なし | Menu →「Research Table」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.workdesk.open` | Open Research Table | アプリケーションメニュー「ファイル」>「Research Table を開く…」（2） | Menu →「Research Table」→ ボタン（3） | 届く（既存） |
| `maginalia.workdesk.openProject` | Open registered Project | 画面のボタン／行の操作（1） | Menu →「Research Table」→ ボタン（3） | 届く（既存） |
| `maginalia.workdesk.registerProject` | Add existing Project | なし | Menu →「Research Table」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.workdesk.return` | ${WORKDESK_DISPLAY_NAME}に戻る | 画面のボタン「‹ ${WORKDESK_DISPLAY_NAME}」（1）<br>アプリケーションメニュー「ファイル」>「Research Table に戻る」（2） | Menu →「Research Table」→ ボタン（3） | 届く（既存） |
| `maginalia.writingStats.clear` | 執筆の記録を消す… | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.writingStats.open` | 執筆の記録を見る | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.writingStats.openTitles` | 称号を見る | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.writingStats.toggle` | 執筆の記録をオン・オフ | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.writingStats.toggleNotices` | 称号を得たときの知らせをオン・オフ | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `maginalia.writingStats.toggleTitles` | 執筆の記録の称号を表示・非表示 | なし | Menu →「執筆の記録」→ ボタン（3） | 届く（機能一覧のみ） |
| `natural.scale.toggle` | 文字とボタンの大きさを切り替える | アプリケーションメニュー「表示」>「文字とボタンの大きさを切り替える」（2） | Menu →「画面」→ ボタン（3） | 届く（既存） |

## 3. 集計

| 項目 | 件数 |
| --- | --- |
| 総数（public コマンド、静的 id） | 230 |
| 既存のマウス入口で届く | 106 |
| 機能一覧で初めて届く | 124 |
| 届かない | 0 |
| （参考）登録宣言を検出できず入口のみで拾った id | 0 |
| （参考）internal で対象外 | 17 |
| （参考）動的 id のパターン行 | 4 |

## 4. 動的登録（パターン行・MOD・テーマ）

次の id は実行時に生成されるため、静的な表の行にできない。機能一覧は registry から出すので、登録されれば 3 クリックで届く。

| パターン | タイトルの形 | 宣言位置 |
| --- | --- | --- |
| `maginalia.editor.setHeading${heading}` | Set Heading ${heading} | apps/desktop/src/renderer/core-commands.ts:55 |
| `maginalia.explorer.new${documentType[0]!.toUpperCase()}${documentType.slice(1)}` | 新しい${({ body: "本文", memo: "メモ", draft: "下書き", other: "その他の文書" } as const)[documentType]} | apps/desktop/src/renderer/main.ts:2947 |
| `maginalia.view.show.${view.id}` | Show ${view.title} | apps/desktop/src/renderer/workbench-commands.ts:42 |
| `maginalia.workdesk.new${documentType[0]!.toUpperCase()}${documentType.slice(1)}` | New Research Table ${documentType} | apps/desktop/src/renderer/main.ts:3120 |
| `maginalia.theme.use-<name>` | テーマごとに動的生成 | `apps/desktop/src/features/theme/manifest.ts`（`builtinThemeCommandId`） |
| MOD が登録するコマンド | MOD の宣言による | `apps/desktop/src/renderer/mod-contribution-bridge.ts`（origin `mod`） |

MOD の登録コマンドは、MOD を読み込むたびに registry へ出入りする。機能一覧は registry の変更通知で再描画するため、読み込み後に同じ 3 クリックで届く。

## 5. internal（対象外）

`visibility: "internal"` の宣言。引数が必要など、人が直接押す前提でないもの。

| id | タイトル | 宣言位置 |
| --- | --- | --- |
| `maginalia.document.activate` | タブを切り替える | `apps/desktop/src/renderer/document-tab-commands.ts:38` |
| `maginalia.editor.revealLine` | 指定した行へ移動 | `apps/desktop/src/renderer/main.ts:1831` |
| `maginalia.explorer.cancelName` | 名前の入力をやめる | `apps/desktop/src/renderer/main.ts:3068` |
| `maginalia.explorer.commitName` | 入力した名前にする | `apps/desktop/src/renderer/main.ts:3060` |
| `maginalia.explorer.key` | 一覧の行でキーを押す | `apps/desktop/src/renderer/main.ts:3038` |
| `maginalia.explorer.move` | ファイルやフォルダーを移す | `apps/desktop/src/renderer/main.ts:3049` |
| `maginalia.explorer.select` | ファイルやフォルダーを選ぶ | `apps/desktop/src/renderer/main.ts:3005` |
| `maginalia.explorer.toggleSection` | 一覧の見出しを開く・たたむ | `apps/desktop/src/renderer/main.ts:3028` |
| `maginalia.export.setValue` | 書き出しの設定を変える | `apps/desktop/src/renderer/main.ts:2315` |
| `maginalia.historyTree.jump` | 履歴ツリーのこの状態にする | `apps/desktop/src/features/document-history/renderer/register.ts:83` |
| `maginalia.historyTree.more` | 履歴ツリーの前の手順を表示 | `apps/desktop/src/features/document-history/renderer/register.ts:88` |
| `maginalia.historyTree.toggle` | 履歴ツリーの分岐を開く・たたむ | `apps/desktop/src/features/document-history/renderer/register.ts:87` |
| `maginalia.link.openExternal` | Open External Link | `apps/desktop/src/renderer/link-commands.ts:111` |
| `maginalia.link.openInTab` | Open Internal Link in Tab | `apps/desktop/src/renderer/link-commands.ts:81` |
| `maginalia.repository.history.select` | 保存した版を選ぶ | `apps/desktop/src/renderer/main.ts:6371` |
| `maginalia.shelf.selectResult` | Shelf の結果を選択 | `apps/desktop/src/renderer/search-commands.ts:49` |
| `maginalia.workdesk.removeProject` | Remove Project from Research Table | `apps/desktop/src/renderer/main.ts:2817` |

## 6. 届かない機能

0 件。

## 7. 要確認（入口だけで拾った id）

なし。

## 8. 未分類の id 候補

`apps/desktop/src` の `maginalia.<区分>.<名前>` 形式の文字列リテラルのうち、registry 宣言・入口・動的パターン・command-readings のいずれにも分類されなかったもの: **51 件**。検出の目安であり、0 でなくても異常とは限らない（コマンド以外の識別子を含む）。

- `maginalia.collector.experimental.v1`（`apps/desktop/src/collector-native-host-core.ts:10`）
- `maginalia.core.export`（`apps/desktop/src/renderer/export-settings-registration.ts:95`）
- `maginalia.core.settings-panel`（`apps/desktop/src/features/settings-panel/manifest.ts:33`）
- `maginalia.editor.cm6`（`apps/desktop/src/features/cm6-editor/manifest.ts:2`）
- `maginalia.editor.live-preview`（`apps/desktop/src/features/cm6-editor/manifest.ts:7`）
- `maginalia.editor.outline-indent`（`apps/desktop/src/features/cm6-editor/manifest.ts:8`）
- `maginalia.editor.preferences.v1`（`apps/desktop/src/features/cm6-editor/shared/editor-preferences.ts:12`）
- `maginalia.exo.active.v1`（`apps/desktop/src/renderer/exo-selection.ts:14`）
- `maginalia.exo.scale.v1`（`apps/desktop/src/renderer/exo-scale.ts:14`）
- `maginalia.explorer.collapsedSections`（`apps/desktop/src/renderer/main.ts:4117`）
- `maginalia.explorer.showAllFiles`（`apps/desktop/src/renderer/main.ts:4115`）
- `maginalia.export.body-font`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:119`）
- `maginalia.export.citation-notation`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:122`）
- `maginalia.export.columns`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:146`）
- `maginalia.export.font-size`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:140`）
- `maginalia.export.foot-note-font-size`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:145`）
- `maginalia.export.foot-note-share`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:143`）
- `maginalia.export.head-note-font-size`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:144`）
- `maginalia.export.head-note-share`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:142`）
- `maginalia.export.header-center`（`apps/desktop/src/renderer/export-settings-registration.ts:25`）
- `maginalia.export.header-left`（`apps/desktop/src/renderer/export-settings-registration.ts:24`）
- `maginalia.export.header-right`（`apps/desktop/src/renderer/export-settings-registration.ts:26`）
- `maginalia.export.heading-font`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:120`）
- `maginalia.export.heading-number-separator`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:123`）
- `maginalia.export.heading-numbers`（`apps/desktop/src/renderer/export-settings-registration.ts:47`）
- `maginalia.export.line-height`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:141`）
- `maginalia.export.margin-bottom`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:138`）
- `maginalia.export.margin-left`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:139`）
- `maginalia.export.margin-right`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:137`）
- `maginalia.export.margin-top`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:136`）
- `maginalia.export.note-format`（`apps/desktop/src/renderer/export-settings-registration.ts:41`）
- `maginalia.export.note-placement`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:124`）
- `maginalia.export.note-rule`（`apps/desktop/src/renderer/export-settings-registration.ts:46`）
- `maginalia.export.note-section-level`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:125`）
- `maginalia.export.orientation`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:118`）
- `maginalia.export.page-number`（`apps/desktop/src/renderer/export-settings-registration.ts:27`）
- `maginalia.export.paper-size`（`apps/desktop/src/renderer/export-settings-registration.ts:21`）
- `maginalia.export.paragraph-indent`（`apps/desktop/src/renderer/export-settings-registration.ts:23`）
- `maginalia.export.writing-mode`（`apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts:121`）
- `maginalia.history.checkpoint`（`apps/desktop/src/sync/sync-commands.ts:12`）
- `maginalia.keybindings.v1`（`apps/desktop/src/features/settings-panel/renderer/keybind-io/legacy-keybindings.ts:5`）
- `maginalia.mod.json`（`apps/desktop/src/mod-host.ts:31`）
- `maginalia.numberNotation.dictionary.v1`（`apps/desktop/src/features/number-notation/renderer/register.ts:45`）
- `maginalia.numberNotation.options.v1`（`apps/desktop/src/features/number-notation/renderer/register.ts:46`）
- `maginalia.renderer.preferences.v1`（`apps/desktop/src/renderer/renderer-preferences.ts:25`）
- `maginalia.settings.legacyKeybindingsPrompt.v1`（`apps/desktop/src/features/settings-panel/renderer/keybind-io/legacy-keybindings.ts:22`）
- `maginalia.theme.cache.v1`（`apps/desktop/src/features/theme/renderer/theme-engine.ts:18`）
- `maginalia.theme.use-night`（`apps/desktop/src/features/theme/manifest.ts:17`）
- `maginalia.workbench.layout.v1`（`apps/desktop/src/renderer/workbench-core.ts:24`）
- `maginalia.writingStats.prefs.v1`（`apps/desktop/src/features/writing-stats/renderer/stats-store.ts:10`）
- `maginalia.writingStats.v1`（`apps/desktop/src/features/writing-stats/renderer/stats-store.ts:9`）
