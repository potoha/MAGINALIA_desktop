# natural の到達マップ

<!-- このファイルは生成物です。直接編集しないでください。再生成: node exo/natural/scripts/build-access-map.mjs -->

natural の画面から、マウスだけで各機能に何回押せば届くか。**届かない機能: 0 件**（対象 255 件）。

- 「メニュー」の置き場所は、画面のメニューと「機能の一覧」パネルを作っている表（`packages/toolkit/src/functions.ts`）そのもの。推定ではない。
- 回数は、メニュー名を押すところから数える。横に開く組は、組を押すのを 1 回と数える。
- どの機能も「機能の一覧」パネル（ヘルプ → 機能の一覧を開く）からも届く。パネルを出してからは、組を開く、機能を押す、の 2 回。
- 「近道」は、パネルのボタンや行、上と下の帯。そのパネルが出ているときの回数。
- コマンドの一覧はソースを文字として読んで集めている。実行時の一覧との一致と、押した結果が見えることは `apps/desktop/test/exo-natural-reach-smoke.mjs` で確かめる。

| 数えたもの | 件数 |
| --- | --- |
| メニューと「機能の一覧」から届く | 241 |
| うち近道もある | 100 |
| classic の画面だけのもの（natural では出さず、代わりがある） | 14 |
| 引数が要る内部用（対象外） | 17 |
| 届かない | 0 |

## 1. 機能ごとの行き方

| 機能 | id | メニュー（回数） | 近道（回数） |
| --- | --- | --- | --- |
| アクティブなタブを閉じる | `maginalia.document.closeView` | ファイル（2） | 見出し（タブ）と文書の枠（1） |
| ドキュメントを開く | `maginalia.document.open` | ファイル（2） |  |
| 保存 | `maginalia.document.save` | ファイル（2） | 上と下の帯（1） |
| この文書の前の状態を見る… | `maginalia.documentHistory.open` | ファイル（2） | 「historyTree」のボタン（1）<br>「保存した版」のボタン（1） |
| 名前で文書を開く… | `maginalia.workbench.showQuickOpen` | ファイル（2） |  |
| Markdown に書き出す | `maginalia.document.export` | ファイル → 書き出し（3） | 「書き出し」のボタン（1）<br>「書き出す」メニュー（2） |
| Word（DOCX）に書き出す | `maginalia.document.exportDocx` | ファイル → 書き出し（3） | 「書き出し」のボタン（1）<br>「書き出す」メニュー（2） |
| PDF に書き出す | `maginalia.document.exportPdf` | ファイル → 書き出し（3） | 「書き出し」のボタン（1）<br>「書き出す」メニュー（2） |
| 書き出し前のチェック | `maginalia.document.preflight` | ファイル → 書き出し（3） | 「書き出し前のチェック」のボタン（1）<br>「書き出し」のボタン（1）<br>「書き出す」メニュー（2） |
| 書き出し設定を開く | `maginalia.export.openSettings` | ファイル → 書き出し（3） | 「書き出す」メニュー（2） |
| プロジェクト既定の書き出しプリセットを適用 | `maginalia.exportPreset.applyDefault` | ファイル → 書き出し（3） |  |
| 次の書き出しプリセットを適用 | `maginalia.exportPreset.next` | ファイル → 書き出し（3） |  |
| 書き出しプリセットを開く | `maginalia.exportPreset.open` | ファイル → 書き出し（3） | 「書き出し」のボタン（1） |
| 現在の書き出し設定をプリセットとして保存 | `maginalia.exportPreset.saveCurrent` | ファイル → 書き出し（3） |  |
| 書き出しを横書きに | `maginalia.renderer.setHorizontal` | ファイル → 書き出し（3） |  |
| 書き出しを縦書きに | `maginalia.renderer.setVertical` | ファイル → 書き出し（3） |  |
| ごみ箱へ移動 | `maginalia.explorer.delete` | ファイル → ファイルとフォルダー（3） | 「ファイル」のボタン（1）<br>「ファイル」の行を右クリック（2） |
| 新しいフォルダー | `maginalia.explorer.newFolder` | ファイル → ファイルとフォルダー（3） | 「ファイル」のボタン（1）<br>「ファイル」の行を右クリック（2） |
| — | `maginalia.explorer.newMemo` | ファイル → ファイルとフォルダー（3） | 「ファイル」のボタン（1）<br>「ファイル」の行を右クリック（2） |
| 開く | `maginalia.explorer.open` | ファイル → ファイルとフォルダー（3） | 「ファイル」の行を右クリック（2） |
| 名前を変更 | `maginalia.explorer.rename` | ファイル → ファイルとフォルダー（3） | 「ファイル」のボタン（1）<br>「ファイル」の行を右クリック（2） |
| すべてのファイルを表示 | `maginalia.explorer.toggleShowAll` | ファイル → ファイルとフォルダー（3） | 「ファイル」のボタン（1） |
| 横の文書を閉じる | `maginalia.referenceView.close` | ファイル → 別の Project の文書（3） |  |
| 別の Project の文書を見る… | `maginalia.referenceView.open` | ファイル → 別の Project の文書（3） | 「ファイル」のボタン（1） |
| 横の文書を読み直す | `maginalia.referenceView.reload` | ファイル → 別の Project の文書（3） |  |
| 横の文書の Project に切り替える | `maginalia.referenceView.switchProject` | ファイル → 別の Project の文書（3） |  |
| Project を開く… | `maginalia.project.open` | ファイル → Project（3） | 「ファイル」のボタン（1） |
| Project の文書を開く… | `maginalia.project.openFile` | ファイル → Project（3） | 「ファイル」の行（1）<br>「Project 内を探す」の行（1） |
| この文書を Project へコピー… | `maginalia.workdesk.copyToProject` | ファイル → Research Table（3） |  |
| 新しい Research Table… | `maginalia.workdesk.create` | ファイル → Research Table（3） |  |
| 新しい Project… | `maginalia.workdesk.createProject` | ファイル → Research Table（3） | 「ファイル」のボタン（1） |
| Research Table を開く… | `maginalia.workdesk.open` | ファイル → Research Table（3） |  |
| Project の一覧を見る | `maginalia.workdesk.openProject` | ファイル → Research Table（3） | 「ファイル」の行（1）<br>「ファイル」の行を右クリック（2） |
| 今ある Project を加える… | `maginalia.workdesk.registerProject` | ファイル → Research Table（3） | 「ファイル」のボタン（1） |
| Research Tableに戻る | `maginalia.workdesk.return` | ファイル → Research Table（3） | 「ファイル」のボタン（1）<br>上と下の帯（1） |
| 細かい履歴を見る | `maginalia.history.autosave.list` | ファイル → 保存した版（3） |  |
| 細かい履歴に今すぐ記録 | `maginalia.history.autosave.recordNow` | ファイル → 保存した版（3） |  |
| 開いた保管場所を使う | `maginalia.repository.activate` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| 保管場所を作る… | `maginalia.repository.create` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| 選んだ版の写しを開く | `maginalia.repository.history.openCopy` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| 今の状態を版として残す | `maginalia.repository.history.record` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| 版の一覧を読み直す | `maginalia.repository.history.refresh` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| 保管場所を開く… | `maginalia.repository.open` | ファイル → 保存した版（3） | 「保存した版」のボタン（1） |
| バックアップの接続を解除 | `maginalia.sync.disconnect` | ファイル → バックアップ（3） |  |
| 今すぐ同期 | `maginalia.sync.now` | ファイル → バックアップ（3） |  |
| 再接続 | `maginalia.sync.reconnect` | ファイル → バックアップ（3） |  |
| 別の端末・以前のバックアップから復元 | `maginalia.sync.restore` | ファイル → バックアップ（3） |  |
| バックアップの送り方を変える | `maginalia.sync.sendMode` | ファイル → バックアップ（3） |  |
| バックアップ・共有を始める | `maginalia.sync.setup` | ファイル → バックアップ（3） |  |
| 同期の状態を見る | `maginalia.sync.showStatus` | ファイル → バックアップ（3） |  |
| 選んだ文を Shelf に追加… | `maginalia.shelf.addSelection` | ファイル → 本棚（3） |  |
| Shelf の登録先を変更… | `maginalia.shelf.changePrivateShelf` | ファイル → 本棚（3） |  |
| エディターに戻る | `maginalia.shelf.closeReviewer` | ファイル → 本棚（3） |  |
| 本棚で選んだ引用の誤りを直す… | `maginalia.shelf.correctSelected` | ファイル → 本棚（3） |  |
| 取り込む・確認する | `maginalia.shelf.openReviewer` | ファイル → 本棚（3） | 「取り込み・確認」のボタン（1） |
| 本棚を更新 | `maginalia.shelf.refresh` | ファイル → 本棚（3） | 「本棚」のボタン（1） |
| Shelf を検索 | `maginalia.shelf.search` | ファイル → 本棚（3） | 「本棚」の検索欄（1） |
| 資料を取り込む… | `maginalia.knowledge.import` | ファイル → 資料（3） | 「取り込み・確認」のボタン（1） |
| 資料の文字認識をやり直す（OCR） | `maginalia.knowledge.ocr` | ファイル → 資料（3） |  |
| 取り込んだ資料を開く | `maginalia.knowledge.open` | ファイル → 資料（3） | 「取り込み・確認」のボタン（1） |
| 取り込んだ資料を検索 | `maginalia.knowledge.search` | ファイル → 資料（3） |  |
| Collector の保存先を解除 | `maginalia.collector.clearSaveDestination` | ファイル → Collector（3） |  |
| Collector の保存先を設定 | `maginalia.collector.configureSaveDestination` | ファイル → Collector（3） |  |
| ブラウザーで拡張機能の画面を開く | `maginalia.collector.openBrowserExtensions` | ファイル → Collector（3） |  |
| Collector 連携を設定 | `maginalia.collector.setup` | ファイル → Collector（3） |  |
| 設定を閉じる | `maginalia.settings.close` | ファイル → 設定（3） |  |
| プロジェクト設定テンプレートを作成 | `maginalia.settings.createProjectTemplate` | ファイル → 設定（3） |  |
| ショートカットをファイルに書き出し | `maginalia.settings.exportKeybindings` | ファイル → 設定（3） |  |
| 設定を検索 | `maginalia.settings.focusSearch` | ファイル → 設定（3） |  |
| ショートカットをファイルから読み込み | `maginalia.settings.importKeybindings` | ファイル → 設定（3） |  |
| 設定 | `maginalia.settings.open` | ファイル → 設定（3） | 「画面の設定」のボタン（1）<br>上と下の帯（1） |
| このカテゴリをリセット | `maginalia.settings.resetCurrentCategory` | ファイル → 設定（3） |  |
| この設定を既定値に戻す | `maginalia.settings.resetCurrentSetting` | ファイル → 設定（3） |  |
| プロジェクト設定をすべてリセット | `maginalia.settings.resetProject` | ファイル → 設定（3） |  |
| ユーザー設定をすべてリセット | `maginalia.settings.resetUser` | ファイル → 設定（3） |  |
| ショートカット設定 | `maginalia.settings.shortcuts` | ファイル → 設定（3） |  |
| MOD を導入する（フォルダから）… | `maginalia.mods.installFolder` | ファイル → MOD（3） |  |
| MOD を導入する（ZIP から）… | `maginalia.mods.installZip` | ファイル → MOD（3） |  |
| MOD の一覧と管理… | `maginalia.mods.manage` | ファイル → MOD（3） |  |
| MOD のフォルダーを開く | `maginalia.mods.openFolder` | ファイル → MOD（3） |  |
| MOD を読み込み直す | `maginalia.mods.reload` | ファイル → MOD（3） |  |
| MOD を削除する… | `maginalia.mods.remove` | ファイル → MOD（3） |  |
| MOD を有効・無効にする… | `maginalia.mods.toggle` | ファイル → MOD（3） |  |
| やり直し | `maginalia.editor.redo` | 編集（2） | 上と下の帯（1） |
| 取り消し | `maginalia.editor.undo` | 編集（2） | 上と下の帯（1） |
| 本文内を検索 | `maginalia.editor.findInDocument` | 編集 → さがす（3） |  |
| 本文内を置換 | `maginalia.editor.replaceInDocument` | 編集 → さがす（3） |  |
| ライブラリ索引を作り直す | `maginalia.libraryIndex.rebuild` | 編集 → さがす（3） |  |
| ライブラリ索引で探す… | `maginalia.libraryIndex.search` | 編集 → さがす（3） | 原稿のツールバー（1） |
| Project 内の Markdown を検索 | `maginalia.search.projectMarkdown` | 編集 → さがす（3） | 「Project 内を探す」の検索欄（1） |
| このまとまりを下へ移す | `maginalia.editor.moveOutlineUnitDown` | 編集 → まとまりの移動（3） |  |
| このまとまりを上へ移す | `maginalia.editor.moveOutlineUnitUp` | 編集 → まとまりの移動（3） |  |
| このまとまりを子ごと選ぶ | `maginalia.editor.selectOutlineUnit` | 編集 → まとまりの移動（3） |  |
| この画像を中央に揃える | `maginalia.editor.alignImageCenter` | 編集 → 画像の大きさと揃え（3） |  |
| この画像の揃えを文書の設定に戻す | `maginalia.editor.alignImageDefault` | 編集 → 画像の大きさと揃え（3） |  |
| この画像を左に揃える | `maginalia.editor.alignImageLeft` | 編集 → 画像の大きさと揃え（3） |  |
| この画像を右に揃える | `maginalia.editor.alignImageRight` | 編集 → 画像の大きさと揃え（3） |  |
| 画像の大きさを変える… | `maginalia.editor.setImageSize` | 編集 → 画像の大きさと揃え（3） |  |
| この段落は字下げしない（切り替え） | `maginalia.authoring.toggleNoIndent` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 書式を消す | `maginalia.editor.clearFormatting` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 見出し（押すたびにレベルを下げる） | `maginalia.editor.cycleHeading` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 見出し 1 にする | `maginalia.editor.setHeading1` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 見出し 2 にする | `maginalia.editor.setHeading2` | 編集 → 書式（3） | 原稿のツールバー（1）<br>原稿のツールバーの一覧（2） |
| 見出し 3 にする | `maginalia.editor.setHeading3` | 編集 → 書式（3） | 原稿のツールバー（1）<br>原稿のツールバーの一覧（2） |
| 見出し 4 にする | `maginalia.editor.setHeading4` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 見出し 5 にする | `maginalia.editor.setHeading5` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 見出し 6 にする | `maginalia.editor.setHeading6` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 本文にする | `maginalia.editor.setParagraph` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 字下げ（引用の段落） | `maginalia.editor.toggleBlockquote` | 編集 → 書式（3） | 原稿のツールバー（1）<br>原稿のツールバーの一覧（2） |
| 太字 | `maginalia.editor.toggleBold` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 箇条書き | `maginalia.editor.toggleBulletList` | 編集 → 書式（3） | 原稿のツールバー（1）<br>原稿のツールバーの一覧（2） |
| チェックリストにする・外す | `maginalia.editor.toggleChecklist` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| この見出しに章番号を付けない（切り替え） | `maginalia.editor.toggleHeadingUnnumbered` | 編集 → 書式（3） |  |
| ハイライトを付ける・外す | `maginalia.editor.toggleHighlight` | 編集 → 書式（3） | 原稿のツールバー（1） |
| コード | `maginalia.editor.toggleInlineCode` | 編集 → 書式（3） |  |
| 斜体 | `maginalia.editor.toggleItalic` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 番号付きの箇条書き | `maginalia.editor.toggleNumberedList` | 編集 → 書式（3） | 原稿のツールバーの一覧（2） |
| 打ち消し線を付ける・外す | `maginalia.editor.toggleStrikethrough` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 下線を付ける・外す | `maginalia.editor.toggleUnderline` | 編集 → 書式（3） | 原稿のツールバー（1） |
| 右に列を足す | `maginalia.table.addColumnAfter` | 編集 → 表（3） |  |
| 左に列を足す | `maginalia.table.addColumnBefore` | 編集 → 表（3） |  |
| 上に行を足す | `maginalia.table.addRowAbove` | 編集 → 表（3） |  |
| 下に行を足す | `maginalia.table.addRowBelow` | 編集 → 表（3） |  |
| 列を中央揃え | `maginalia.table.alignCenter` | 編集 → 表（3） |  |
| 列を左揃え | `maginalia.table.alignLeft` | 編集 → 表（3） |  |
| 列を右揃え | `maginalia.table.alignRight` | 編集 → 表（3） |  |
| 表を消す | `maginalia.table.delete` | 編集 → 表（3） |  |
| 列を消す | `maginalia.table.deleteColumn` | 編集 → 表（3） |  |
| 行を消す | `maginalia.table.deleteRow` | 編集 → 表（3） |  |
| 列を複製 | `maginalia.table.duplicateColumn` | 編集 → 表（3） |  |
| 行を複製 | `maginalia.table.duplicateRow` | 編集 → 表（3） |  |
| 列を左へ | `maginalia.table.moveColumnLeft` | 編集 → 表（3） |  |
| 列を右へ | `maginalia.table.moveColumnRight` | 編集 → 表（3） |  |
| 行を下へ | `maginalia.table.moveRowDown` | 編集 → 表（3） |  |
| 行を上へ | `maginalia.table.moveRowUp` | 編集 → 表（3） |  |
| 小さい順に並べ替え | `maginalia.table.sortAscending` | 編集 → 表（3） |  |
| 大きい順に並べ替え | `maginalia.table.sortDescending` | 編集 → 表（3） |  |
| 選択範囲の余分な空白をまとめる | `maginalia.authoring.collapseSpaces` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 選択範囲の行を結合 | `maginalia.authoring.joinLines` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 選択範囲の空行を削除 | `maginalia.authoring.removeBlankLines` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 選択範囲の空白をすべて削除 | `maginalia.authoring.removeSpaces` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 選択範囲を全角にする | `maginalia.authoring.toFullWidth` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 選択範囲を半角にする | `maginalia.authoring.toHalfWidth` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 算用数字を漢数字にする（1 件ずつ確認） | `maginalia.notation.arabicToKanji` | 編集 → 表記（3） |  |
| 和暦・西暦を換算（この箇所） | `maginalia.notation.convertEra` | 編集 → 表記（3） | 原稿のツールバーの一覧（2） |
| 数字の除外辞書を編集 | `maginalia.notation.editDictionary` | 編集 → 表記（3） |  |
| 漢数字を算用数字にする（1 件ずつ確認） | `maginalia.notation.kanjiToArabic` | 編集 → 表記（3） |  |
| 漢数字の書き方を揃える（二九八〇／二千九百八十） | `maginalia.notation.unifyKanji` | 編集 → 表記（3） |  |
| 英数字の半角・全角を揃える | `maginalia.notation.unifyWidth` | 編集 → 表記（3） |  |
| カーソルの所の外部リンクを開く | `maginalia.link.openExternalAtCursor` | 編集 → リンク（3） |  |
| カーソルの所の文書リンクを開く | `maginalia.link.openInternalAtCursor` | 編集 → リンク（3） |  |
| （傍点引用者）を付ける | `maginalia.authoring.insertEmphasisNote` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 脚注を入れる | `maginalia.authoring.insertFootNote` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 頭注を入れる | `maginalia.authoring.insertHeadNote` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 注を入れる | `maginalia.authoring.insertNote` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 注番号を入れて本文を書く | `maginalia.authoring.insertNumberedNote` | 挿入（2） | 原稿のツールバーの一覧（2） |
| ルビを付ける… | `maginalia.authoring.insertRuby` | 挿入（2） | 原稿のツールバー（1） |
| （ママ）を付ける | `maginalia.authoring.insertSic` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 〔 〕で補う | `maginalia.authoring.insertSupplement` | 挿入（2） | 原稿のツールバーの一覧（2） |
| 傍点を付ける・外す | `maginalia.authoring.toggleBouten` | 挿入（2） | 原稿のツールバー（1） |
| コメントにする・外す | `maginalia.authoring.toggleRetreat` | 挿入（2） | 原稿のツールバー（1） |
| 同期ブロックとして挿入 | `maginalia.explorer.insertSyncedBlock` | 挿入 → 引用と同期ブロック（3） | 「ファイル」の行を右クリック（2） |
| Project の文書の一部を挿入… | `maginalia.project.insertExcerpt` | 挿入 → 引用と同期ブロック（3） | 「Project 内を探す」のボタン（1） |
| この引用の誤りを直す… | `maginalia.quote.correctAtCursor` | 挿入 → 引用と同期ブロック（3） |  |
| この引用から一部を切り出す… | `maginalia.quote.excerptAtCursor` | 挿入 → 引用と同期ブロック（3） |  |
| 選んだ引用を文中に挿入 | `maginalia.quote.insertSelectedInline` | 挿入 → 引用と同期ブロック（3） | 原稿のツールバーの一覧（2） |
| 選んだ引用の一部を挿入… | `maginalia.quote.insertSelectedPart` | 挿入 → 引用と同期ブロック（3） | 原稿のツールバーの一覧（2） |
| 引用を文中／段落で切り替え | `maginalia.quote.toggleDisplay` | 挿入 → 引用と同期ブロック（3） | 原稿のツールバーの一覧（2） |
| 選択した引用を挿入 | `maginalia.shelf.insertSelectedQuote` | 挿入 → 引用と同期ブロック（3） | 「本棚」のボタン（1） |
| 文書を同期ブロックとして挿入 | `maginalia.syncedBlock.insertDocument` | 挿入 → 引用と同期ブロック（3） |  |
| 同期ブロックの元の文書を開く | `maginalia.syncedBlock.openSource` | 挿入 → 引用と同期ブロック（3） |  |
| 画像を入れる… | `maginalia.editor.importImage` | 挿入 → 画像・リンク・表（3） | 原稿のツールバー（1） |
| 外部へのリンクを入れる | `maginalia.editor.insertExternalLink` | 挿入 → 画像・リンク・表（3） | 原稿のツールバー（1） |
| 区切り線を入れる | `maginalia.editor.insertHorizontalRule` | 挿入 → 画像・リンク・表（3） | 原稿のツールバーの一覧（2） |
| 文書へのリンクを入れる | `maginalia.editor.insertInternalLink` | 挿入 → 画像・リンク・表（3） | 原稿のツールバーの一覧（2） |
| 表を入れる | `maginalia.editor.insertTable` | 挿入 → 画像・リンク・表（3） | 原稿のツールバー（1） |
| 参考文献を手で追加… | `maginalia.bibliography.addManual` | 挿入 → 出典と参考文献（3） |  |
| 参考文献の不足を確かめる | `maginalia.bibliography.check` | 挿入 → 出典と参考文献（3） |  |
| 参考文献を見る・直す… | `maginalia.bibliography.edit` | 挿入 → 出典と参考文献（3） |  |
| この引用を使っている文書を探す | `maginalia.citations.findUses` | 挿入 → 出典と参考文献（3） |  |
| Project の引用一覧（出典ごと） | `maginalia.citations.list` | 挿入 → 出典と参考文献（3） |  |
| 注と引用を読み直す | `maginalia.references.refresh` | 挿入 → 出典と参考文献（3） | 「注と引用」のボタン（1） |
| 次のタブへ切り替え | `maginalia.document.activateNext` | 表示 → タブ（3） |  |
| 前のタブへ切り替え | `maginalia.document.activatePrevious` | 表示 → タブ（3） |  |
| 章番号の区切りを替える（- , .） | `maginalia.editor.cycleHeadingNumberSeparator` | 表示 → 原稿の見え方（3） |  |
| 章番号を付ける・外す | `maginalia.editor.toggleHeadingNumbers` | 表示 → 原稿の見え方（3） |  |
| ライブプレビューを切り替え | `maginalia.editor.toggleLivePreview` | 表示 → 原稿の見え方（3） |  |
| 見出しに合わせた字下げを切り替え | `maginalia.editor.toggleOutlineIndent` | 表示 → 原稿の見え方（3） |  |
| 書く（エディタ） | `maginalia.renderer.showEdit` | 表示 → 原稿の見え方（3） | 文書の枠の切り替えボタン（1） |
| プレビュー（読み取り専用） | `maginalia.renderer.showPreview` | 表示 → 原稿の見え方（3） |  |
| 印刷ビュー（読み取り専用） | `maginalia.renderer.showPrintView` | 表示 → 原稿の見え方（3） | 「書き出し」のボタン（1）<br>「noteFormat」のボタン（1） |
| ソースコードモード | `maginalia.renderer.showSource` | 表示 → 原稿の見え方（3） | 「文書の情報」のボタン（1）<br>文書の枠の切り替えボタン（1） |
| テーマを書き出す | `maginalia.theme.export` | 表示 → テーマと大きさ（3） |  |
| テーマを読み込む | `maginalia.theme.import` | 表示 → テーマと大きさ（3） |  |
| 次のテーマに切り替える | `maginalia.theme.next` | 表示 → テーマと大きさ（3） |  |
| テーマを開く | `maginalia.theme.open` | 表示 → テーマと大きさ（3） |  |
| 文字とボタンの大きさを切り替える | `natural.scale.toggle` | 表示 → テーマと大きさ（3） |  |
| 画面の形を切り替える… | `exo.switch` | 表示 → 画面の形（3） |  |
| ページ数を数える | `maginalia.manuscriptCount.countPages` | 表示 → 文字数とページ数（3） |  |
| 文字数の内訳を見る | `maginalia.manuscriptCount.open` | 表示 → 文字数とページ数（3） |  |
| 執筆の記録を消す… | `maginalia.writingStats.clear` | 表示 → 執筆の記録（3） |  |
| 執筆の記録を見る | `maginalia.writingStats.open` | 表示 → 執筆の記録（3） | 「執筆の記録」のボタン（1） |
| 称号を見る | `maginalia.writingStats.openTitles` | 表示 → 執筆の記録（3） | 「執筆の記録」のボタン（1） |
| 執筆の記録をオン・オフ | `maginalia.writingStats.toggle` | 表示 → 執筆の記録（3） |  |
| 称号を得たときの知らせをオン・オフ | `maginalia.writingStats.toggleNotices` | 表示 → 執筆の記録（3） |  |
| 執筆の記録の称号を表示・非表示 | `maginalia.writingStats.toggleTitles` | 表示 → 執筆の記録（3） |  |
| 配置を JSON で書き出す… | `natural.layout.export` | 表示 → 配置（3） |  |
| 配置を JSON から読み込む… | `natural.layout.import` | 表示 → 配置（3） |  |
| 今の配置を既定にする | `natural.layout.makeDefault` | 表示 → 配置（3） |  |
| 配置を管理… | `natural.layout.manage` | 表示 → 配置（3） |  |
| 配置を初期に戻す | `natural.layout.reset` | 表示 → 配置（3） | 「画面の設定」のボタン（1）<br>上と下の帯（1）<br>見出し（タブ）と文書の枠のメニュー（2） |
| 今の配置を保存… | `natural.layout.save` | 表示 → 配置（3） |  |
| 配置を切り替える… | `natural.layout.switch` | 表示 → 配置（3） | 上と下の帯（1） |
| 配置を元に戻す | `natural.layout.undo` | 表示 → 配置（3） |  |
| 原稿を下に並べて開く | `natural.editor.splitDown` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| 原稿を右に並べて開く | `natural.editor.splitRight` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| パネルへ移動する | `natural.focusPanel` | 表示 → パネルとウィンドウ（3） |  |
| 下ペインを表示・非表示 | `natural.pane.toggleBottom` | 表示 → パネルとウィンドウ（3） |  |
| 左ペインを表示・非表示 | `natural.pane.toggleLeft` | 表示 → パネルとウィンドウ（3） |  |
| 右ペインを表示・非表示 | `natural.pane.toggleRight` | 表示 → パネルとウィンドウ（3） |  |
| パネルを閉じる | `natural.panel.close` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| パネルをほかの枠とまとめる | `natural.panel.combineWith` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠（1） |
| 浮かせたパネルをペインに戻す | `natural.panel.dock` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| パネルを浮かせる | `natural.panel.float` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| パネルを下ペインへ移す | `natural.panel.moveBottom` | 表示 → パネルとウィンドウ（3） |  |
| パネルを左ペインへ移す | `natural.panel.moveLeft` | 表示 → パネルとウィンドウ（3） |  |
| パネルを右ペインへ移す | `natural.panel.moveRight` | 表示 → パネルとウィンドウ（3） |  |
| パネルを別のウィンドウで開く | `natural.panel.openInWindow` | 表示 → パネルとウィンドウ（3） | 見出し（タブ）と文書の枠のメニュー（2） |
| パネルを表示する | `natural.panel.show` | 表示 → パネルとウィンドウ（3） |  |
| 別ウィンドウをメインに戻す… | `natural.window.return` | 表示 → パネルとウィンドウ（3） |  |
| 別ウィンドウを全部メインに戻す | `natural.window.returnAll` | 表示 → パネルとウィンドウ（3） |  |
| ショートカット一覧 | `maginalia.help.cheatSheet` | ヘルプ（2） |  |
| 取扱説明書を開く | `maginalia.help.openManual` | ヘルプ（2） |  |
| チュートリアル: 前にもどる | `maginalia.tutorial.back` | ヘルプ（2） |  |
| チュートリアル（基礎）を始める | `maginalia.tutorial.basics` | ヘルプ（2） |  |
| チュートリアルを終わる | `maginalia.tutorial.close` | ヘルプ（2） |  |
| チュートリアル: 代わりにやる | `maginalia.tutorial.doIt` | ヘルプ（2） |  |
| チュートリアル: 次へ | `maginalia.tutorial.next` | ヘルプ（2） |  |
| チュートリアルをえらぶ… | `maginalia.tutorial.open` | ヘルプ（2） |  |
| コマンドを検索… | `maginalia.workbench.showCommandPalette` | ヘルプ（2） |  |
| 機能の一覧を開く | `natural.functions.show` | ヘルプ（2） |  |

## 2. classic の画面だけの機能

classic の部品を動かすだけなので、natural では何も起きない。メニューにも出さない（`when` に `screen.classic`）。

| id | natural での代わり |
| --- | --- |
| `maginalia.document.applyProperties` | 「文書の情報」→ ソースコードで直す |
| `maginalia.document.reloadProperties` | 「文書の情報」→ ソースコードで直す |
| `maginalia.editor.insertProjectSearchSelection` | 「Project 内を探す」→ 文書の一部を挿入… |
| `maginalia.exo.openFunctionIndex` | ヘルプ → 機能の一覧を開く |
| `maginalia.explorer.createFile` | 「ファイル」→ 新しい本文… など |
| `maginalia.project.create` | ファイル → Workdesk → New Project |
| `maginalia.view.show.library` | 表示 → 各パネル |
| `maginalia.view.show.menu` | 表示 → 各パネル |
| `maginalia.view.show.properties` | 表示 → 各パネル |
| `maginalia.view.show.workspace` | 表示 → 各パネル |
| `maginalia.view.toggleActivityBar` | 表示 → 各ペイン |
| `maginalia.view.toggleEditorOnly` | 表示 → 各ペイン |
| `maginalia.view.togglePrimarySidebar` | 表示 → 左ペイン |
| `maginalia.view.toggleSecondarySidebar` | 表示 → 右ペイン |

## 3. 実行時に増える機能

テーマや MOD は、入れた分だけ増える。登録されれば、次の組に自動で並ぶ。知らない id の機能（MOD）は、ヘルプの、登録した分類の組に入る。

| id の形 | 組 |
| --- | --- |
| `maginalia.editor.setHeading${heading}` | 編集 → 書式 |
| `maginalia.explorer.new${documentType[0]!.toUpperCase()}${documentType.slice(1)}` | ファイル → ファイルとフォルダー |
| `maginalia.workdesk.new${documentType[0]!.toUpperCase()}${documentType.slice(1)}` | ファイル → Research Table |
| `maginalia.theme.use-<名前>` | 表示 → テーマと大きさ |

## 4. 引数が要る内部用

| id | 使っている所 |
| --- | --- |
| `maginalia.document.activate` | 見出し（タブ）と文書の枠（1） |
| `maginalia.editor.revealLine` | 「見出し」の行（1） |
| `maginalia.explorer.cancelName` | core の中、または natural のマウス操作 |
| `maginalia.explorer.commitName` | core の中、または natural のマウス操作 |
| `maginalia.explorer.key` | core の中、または natural のマウス操作 |
| `maginalia.explorer.move` | core の中、または natural のマウス操作 |
| `maginalia.explorer.select` | 「ファイル」の行（1） |
| `maginalia.explorer.toggleSection` | 「ファイル」の行（1） |
| `maginalia.export.setValue` | core の中、または natural のマウス操作 |
| `maginalia.historyTree.jump` | core の中、または natural のマウス操作 |
| `maginalia.historyTree.more` | core の中、または natural のマウス操作 |
| `maginalia.historyTree.toggle` | core の中、または natural のマウス操作 |
| `maginalia.link.openExternal` | core の中、または natural のマウス操作 |
| `maginalia.link.openInTab` | core の中、または natural のマウス操作 |
| `maginalia.repository.history.select` | 「保存した版」の行（1） |
| `maginalia.shelf.selectResult` | 「本棚」の行（1） |
| `maginalia.workdesk.removeProject` | 「ファイル」の行を右クリック（2） |

## 5. 届かない機能

0 件。
