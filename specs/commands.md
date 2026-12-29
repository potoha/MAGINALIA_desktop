# コマンドから要件を引く表

どのコマンドが、どの仕様書のどの要件にあたるかの一覧。コードを直す前に、ここで要件を引き、その受け入れ条件とテストを確かめる。

- コマンドを足す・名前を変える・消すときは、この表も同じ PR で直す。`apps/desktop/src/renderer/spec-command-coverage.test.ts` が、抜けた行、消えたコマンドの行、無い要件、廃止した要件、違う名前、無い章を見つける。
- 「名前」は画面に出る日本語（`packages/toolkit/src/words.ts`）。「—」は、名前が動くときに作られるもの。
- 「説明書」は、その名前が書いてある `manual/` の章。「—」は、説明書にその名前が無いもの（書くべきだという意味ではない）。
- 要件の ID がコマンドより広いことがある。1 つのコマンドだけの約束は、要件の本文を読む。
- 2026-12-29 に、コマンドの一覧（`docs/design/exo-natural-access-map.md` と同じ読み取り）と説明書から作った。

## 1. 使う人が実行するコマンド

### ファイル → 文書

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.document.closeView` | アクティブなタブを閉じる | PRJ-10, SET-01 | 13-reference.md |
| `maginalia.document.open` | ドキュメントを開く | PRJ-10 | — |
| `maginalia.document.save` | 保存 | PRJ-08 | 04-project.md |
| `maginalia.documentHistory.open` | この文書の前の状態を見る… | DHI-03 | 09-history-backup.md、12-trouble.md |
| `maginalia.workbench.showQuickOpen` | 名前で文書を開く… | WBN-03 | 04-project.md、13-reference.md |

### ファイル → 書き出し

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.document.export` | Markdown に書き出す | OUT-01, OUT-04 | 08-export.md |
| `maginalia.document.exportDocx` | Word（DOCX）に書き出す | OUT-01, OUT-04 | 08-export.md |
| `maginalia.document.exportPdf` | PDF に書き出す | OUT-01, OUT-04 | 08-export.md |
| `maginalia.document.preflight` | 書き出し前のチェック | PRE-01, PRE-02 | 03-screen.md、05-write.md、08-export.md、12-trouble.md |
| `maginalia.export.openSettings` | 書き出し設定を開く | EXP-08 | 03-screen.md、08-export.md |
| `maginalia.exportPreset.applyDefault` | プロジェクト既定の書き出しプリセットを適用 | EXP-07, EXP-08 | — |
| `maginalia.exportPreset.next` | 次の書き出しプリセットを適用 | EXP-06, EXP-08 | — |
| `maginalia.exportPreset.open` | 書き出しプリセットを開く | EXP-06, EXP-08 | 08-export.md |
| `maginalia.exportPreset.saveCurrent` | 現在の書き出し設定をプリセットとして保存 | EXP-06, EXP-08 | 08-export.md |
| `maginalia.renderer.setHorizontal` | 書き出しを横書きに | PRV-07 | — |
| `maginalia.renderer.setVertical` | 書き出しを縦書きに | PRV-07 | 08-export.md |

### ファイル → ファイルとフォルダー

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.explorer.delete` | ごみ箱へ移動 | PRJ-07, NFL-06 | 04-project.md、13-reference.md |
| `maginalia.explorer.newFolder` | 新しいフォルダー | NFL-04 | 04-project.md、06-collect.md |
| `maginalia.explorer.newMemo` | — | PRJ-06 | — |
| `maginalia.explorer.open` | 開く | PRJ-10, NFL-03 | — |
| `maginalia.explorer.rename` | 名前を変更 | PRJ-07, NFL-04 | 04-project.md、13-reference.md |
| `maginalia.explorer.toggleShowAll` | すべてのファイルを表示 | NFL-01 | 04-project.md |

### ファイル → 別の Project の文書

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.referenceView.close` | 横の文書を閉じる | MPV-05 | 04-project.md |
| `maginalia.referenceView.open` | 別の Project の文書を見る… | MPV-01 | 04-project.md |
| `maginalia.referenceView.reload` | 横の文書を読み直す | MPV-06 | — |
| `maginalia.referenceView.switchProject` | 横の文書の Project に切り替える | MPV-05 | 04-project.md |

### ファイル → Project

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.project.open` | Project を開く… | PRJ-03 | 04-project.md |
| `maginalia.project.openFile` | Project の文書を開く… | PRJ-10 | — |

### ファイル → Research Table

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.workdesk.copyToProject` | この文書を Project へコピー… | PRJ-05 | — |
| `maginalia.workdesk.create` | 新しい Research Table… | PRJ-01 | — |
| `maginalia.workdesk.createProject` | 新しい Project… | PRJ-03 | 02-first-run.md、04-project.md |
| `maginalia.workdesk.open` | Research Table を開く… | PRJ-01 | — |
| `maginalia.workdesk.openProject` | Project の一覧を見る | PRJ-03 | — |
| `maginalia.workdesk.registerProject` | 今ある Project を加える… | PRJ-03 | 04-project.md |
| `maginalia.workdesk.return` | Research Tableに戻る | PRJ-02, NFL-02 | 04-project.md |

### ファイル → 保存した版

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.repository.activate` | 開いた保管場所を使う | VER-01 | — |
| `maginalia.repository.create` | 保管場所を作る… | VER-01 | — |
| `maginalia.repository.history.openCopy` | 選んだ版の写しを開く | VER-03 | — |
| `maginalia.repository.history.record` | 今の状態を版として残す | VER-02 | — |
| `maginalia.repository.history.refresh` | 版の一覧を読み直す | VER-02 | — |
| `maginalia.repository.open` | 保管場所を開く… | VER-01 | — |

### ファイル → バックアップ

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.sync.disconnect` | バックアップの接続を解除 | SYNC-17 | 09-history-backup.md |
| `maginalia.sync.now` | 今すぐ同期 | SYNC-21, SYNC-28 | 09-history-backup.md、12-trouble.md |
| `maginalia.sync.reconnect` | 再接続 | SYNC-16 | — |
| `maginalia.sync.restore` | 別の端末・以前のバックアップから復元 | SYNC-08 | 09-history-backup.md |
| `maginalia.sync.sendMode` | バックアップの送り方を変える | SYNC-33 | 09-history-backup.md |
| `maginalia.sync.setup` | バックアップ・共有を始める | SYNC-12 | 09-history-backup.md |
| `maginalia.sync.showStatus` | 同期の状態を見る | SYNC-33 | — |
| `maginalia.sync.workdeskAll` | プロジェクトをまとめてバックアップ | SYNC-34 | 09-history-backup.md |

### ファイル → 本棚

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.shelf.addSelection` | 選んだ文を Shelf に追加… | SHC-01 | 06-collect.md |
| `maginalia.shelf.changePrivateShelf` | Shelf の登録先を変更… | REV-36, REV-37 | 12-trouble.md |
| `maginalia.shelf.closeReviewer` | エディターに戻る | SET-01 | — |
| `maginalia.shelf.correctSelected` | 本棚で選んだ引用の誤りを直す… | SHC-07 | 07-quote.md |
| `maginalia.shelf.openReviewer` | 取り込む・確認する | REV-59 | 03-screen.md、06-collect.md、07-quote.md、12-trouble.md |
| `maginalia.shelf.refresh` | 本棚を更新 | SLF-03 | 07-quote.md、12-trouble.md |
| `maginalia.shelf.search` | Shelf を検索 | SLF-01 | — |

### ファイル → 資料

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.knowledge.import` | 資料を取り込む… | KNW-08 | 06-collect.md |
| `maginalia.knowledge.ocr` | 資料の文字認識をやり直す（OCR） | OCR-06 | 06-collect.md、12-trouble.md |
| `maginalia.knowledge.open` | 取り込んだ資料を開く | KNW-08 | 06-collect.md |
| `maginalia.knowledge.search` | 取り込んだ資料を検索 | KNW-07, KNW-08 | 06-collect.md |

### ファイル → Collector

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.collector.clearSaveDestination` | Collector の保存先を解除 | COL-10, COL-14 | — |
| `maginalia.collector.configureSaveDestination` | Collector の保存先を設定 | COL-10, COL-14 | — |
| `maginalia.collector.openBrowserExtensions` | ブラウザーで拡張機能の画面を開く | COL-14 | — |
| `maginalia.collector.setup` | Collector 連携を設定 | COL-14, WIZ-01 | 06-collect.md、12-trouble.md |

### ファイル → 設定

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.settings.close` | 設定を閉じる | SET-01, SET-10 | — |
| `maginalia.settings.createProjectTemplate` | プロジェクト設定テンプレートを作成 | SET-07, SET-10 | — |
| `maginalia.settings.exportKeybindings` | ショートカットをファイルに書き出し | SET-10, SET-15 | 10-customize.md |
| `maginalia.settings.focusSearch` | 設定を検索 | SET-02, SET-10 | 10-customize.md |
| `maginalia.settings.importKeybindings` | ショートカットをファイルから読み込み | SET-10, SET-15 | 10-customize.md |
| `maginalia.settings.open` | 設定 | SET-01, SET-10 | 01-install.md、03-screen.md、05-write.md、07-quote.md、08-export.md、10-customize.md、11-files.md、12-trouble.md、13-reference.md |
| `maginalia.settings.resetCurrentCategory` | このカテゴリをリセット | SET-04, SET-10 | — |
| `maginalia.settings.resetCurrentSetting` | この設定を既定値に戻す | SET-04, SET-10 | — |
| `maginalia.settings.resetProject` | プロジェクト設定をすべてリセット | SET-06, SET-10 | — |
| `maginalia.settings.resetUser` | ユーザー設定をすべてリセット | SET-05, SET-10 | — |
| `maginalia.settings.shortcuts` | ショートカット設定 | SET-01, SET-10 | 10-customize.md |

### ファイル → MOD

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.mods.installFolder` | MOD を導入する（フォルダから）… | MOD-02 | 10-customize.md |
| `maginalia.mods.installZip` | MOD を導入する（ZIP から）… | MOD-03 | 10-customize.md |
| `maginalia.mods.manage` | MOD の一覧と管理… | MOD-05 | 03-screen.md、10-customize.md |
| `maginalia.mods.openFolder` | MOD のフォルダーを開く | MOD-09 | 10-customize.md、11-files.md |
| `maginalia.mods.reload` | MOD を読み込み直す | MOD-09 | — |
| `maginalia.mods.remove` | MOD を削除する… | MOD-04 | 10-customize.md |
| `maginalia.mods.toggle` | MOD を有効・無効にする… | MOD-01, MOD-05 | 10-customize.md |

### 編集 → 取り消し

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.redo` | やり直し | BED-04, DHI-08 | — |
| `maginalia.editor.undo` | 取り消し | BED-04, DHI-08 | — |

### 編集 → さがす

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.findInDocument` | 本文内を検索 | EDT-07, EDT-17 | 05-write.md、13-reference.md |
| `maginalia.editor.replaceInDocument` | 本文内を置換 | EDT-07, EDT-17 | 05-write.md、13-reference.md |
| `maginalia.libraryIndex.rebuild` | ライブラリ索引を作り直す | LIX-04 | — |
| `maginalia.libraryIndex.search` | ライブラリ索引で探す… | LIX-04 | 05-write.md、07-quote.md |
| `maginalia.search.projectMarkdown` | Project 内の Markdown を検索 | SLF-04 | 05-write.md |

### 編集 → まとまりの移動

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.moveOutlineUnitDown` | このまとまりを下へ移す | CHO-02 | 05-write.md |
| `maginalia.editor.moveOutlineUnitUp` | このまとまりを上へ移す | CHO-02 | 05-write.md |
| `maginalia.editor.selectOutlineUnit` | このまとまりを子ごと選ぶ | CHO-02 | 05-write.md |

### 編集 → 画像の大きさと揃え

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.alignImageCenter` | この画像を中央に揃える | EDT-16 | 05-write.md |
| `maginalia.editor.alignImageDefault` | この画像の揃えを文書の設定に戻す | EDT-16 | 05-write.md |
| `maginalia.editor.alignImageLeft` | この画像を左に揃える | EDT-16 | 05-write.md |
| `maginalia.editor.alignImageRight` | この画像を右に揃える | EDT-16 | 05-write.md |
| `maginalia.editor.setImageSize` | 画像の大きさを変える… | EDT-14 | 05-write.md |

### 編集 → 書式

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.authoring.toggleNoIndent` | この段落は字下げしない（切り替え） | EDT-15 | 05-write.md |
| `maginalia.editor.clearFormatting` | 書式を消す | NTB-03 | 05-write.md |
| `maginalia.editor.cycleHeading` | 見出し（押すたびにレベルを下げる） | IUI-07 | — |
| `maginalia.editor.setHeading1` | 見出し 1 にする | BED-02 | 05-write.md |
| `maginalia.editor.setHeading2` | 見出し 2 にする | BED-02 | — |
| `maginalia.editor.setHeading3` | 見出し 3 にする | BED-02 | — |
| `maginalia.editor.setHeading4` | 見出し 4 にする | BED-02 | — |
| `maginalia.editor.setHeading5` | 見出し 5 にする | BED-02 | — |
| `maginalia.editor.setHeading6` | 見出し 6 にする | BED-02 | 05-write.md |
| `maginalia.editor.setParagraph` | 本文にする | BED-02 | 05-write.md、13-reference.md |
| `maginalia.editor.toggleBlockquote` | 字下げ（引用の段落） | BED-03 | 05-write.md、07-quote.md |
| `maginalia.editor.toggleBold` | 太字 | BED-01 | 05-write.md |
| `maginalia.editor.toggleBulletList` | 箇条書き | BED-03 | 05-write.md |
| `maginalia.editor.toggleChecklist` | チェックリストにする・外す | NTB-03 | — |
| `maginalia.editor.toggleHeadingUnnumbered` | この見出しに章番号を付けない（切り替え） | CHO-01 | 05-write.md |
| `maginalia.editor.toggleHighlight` | ハイライトを付ける・外す | NTB-03 | 05-write.md |
| `maginalia.editor.toggleInlineCode` | コード | BED-01 | 05-write.md |
| `maginalia.editor.toggleItalic` | 斜体 | BED-01 | 05-write.md |
| `maginalia.editor.toggleNumberedList` | 番号付きの箇条書き | BED-03 | 05-write.md |
| `maginalia.editor.toggleStrikethrough` | 打ち消し線を付ける・外す | NTB-03 | 05-write.md |
| `maginalia.editor.toggleUnderline` | 下線を付ける・外す | NTB-03 | 05-write.md |

### 編集 → 表

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.table.addColumnAfter` | 右に列を足す | EDT-18 | — |
| `maginalia.table.addColumnBefore` | 左に列を足す | EDT-18 | — |
| `maginalia.table.addRowAbove` | 上に行を足す | EDT-18 | — |
| `maginalia.table.addRowBelow` | 下に行を足す | EDT-18 | — |
| `maginalia.table.alignCenter` | 列を中央揃え | EDT-18 | 05-write.md |
| `maginalia.table.alignLeft` | 列を左揃え | EDT-18 | 05-write.md |
| `maginalia.table.alignRight` | 列を右揃え | EDT-18 | 05-write.md |
| `maginalia.table.delete` | 表を消す | EDT-18 | 05-write.md |
| `maginalia.table.deleteColumn` | 列を消す | EDT-18 | — |
| `maginalia.table.deleteRow` | 行を消す | EDT-18 | — |
| `maginalia.table.duplicateColumn` | 列を複製 | EDT-18 | — |
| `maginalia.table.duplicateRow` | 行を複製 | EDT-18 | — |
| `maginalia.table.moveColumnLeft` | 列を左へ | EDT-18 | — |
| `maginalia.table.moveColumnRight` | 列を右へ | EDT-18 | — |
| `maginalia.table.moveRowDown` | 行を下へ | EDT-18 | — |
| `maginalia.table.moveRowUp` | 行を上へ | EDT-18 | — |
| `maginalia.table.sortAscending` | 小さい順に並べ替え | EDT-18 | 05-write.md |
| `maginalia.table.sortDescending` | 大きい順に並べ替え | EDT-18 | 05-write.md |

### 編集 → 表記

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.authoring.collapseSpaces` | 選択範囲の余分な空白をまとめる | NTB-04 | — |
| `maginalia.authoring.joinLines` | 選択範囲の行を結合 | NTB-04 | — |
| `maginalia.authoring.removeBlankLines` | 選択範囲の空行を削除 | NTB-04 | — |
| `maginalia.authoring.removeSpaces` | 選択範囲の空白をすべて削除 | NTB-04 | — |
| `maginalia.authoring.toFullWidth` | 選択範囲を全角にする | NTB-04 | — |
| `maginalia.authoring.toHalfWidth` | 選択範囲を半角にする | SYN-06 | — |
| `maginalia.notation.arabicToKanji` | 算用数字を漢数字にする（1 件ずつ確認） | NUM-03 | 05-write.md |
| `maginalia.notation.convertEra` | 和暦・西暦を換算（この箇所） | NUM-05 | 05-write.md |
| `maginalia.notation.editDictionary` | 数字の除外辞書を編集 | NUM-02 | 05-write.md |
| `maginalia.notation.kanjiToArabic` | 漢数字を算用数字にする（1 件ずつ確認） | NUM-01 | 05-write.md |
| `maginalia.notation.unifyKanji` | 漢数字の書き方を揃える（二九八〇／二千九百八十） | NUM-04 | 05-write.md |
| `maginalia.notation.unifyWidth` | 英数字の半角・全角を揃える | NUM-06 | 05-write.md |

### 編集 → リンク

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.link.openExternalAtCursor` | カーソルの所の外部リンクを開く | LNK-01 | — |
| `maginalia.link.openInternalAtCursor` | カーソルの所の文書リンクを開く | LNK-01 | — |

### 挿入 → 注・ルビ

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.authoring.insertEmphasisNote` | （傍点引用者）を付ける | IUI-06 | 05-write.md、07-quote.md |
| `maginalia.authoring.insertFootNote` | 脚注を入れる | IUI-01 | 05-write.md |
| `maginalia.authoring.insertHeadNote` | 頭注を入れる | IUI-01 | 05-write.md |
| `maginalia.authoring.insertNote` | 注を入れる | IUI-01 | 05-write.md |
| `maginalia.authoring.insertNumberedNote` | 注番号を入れて本文を書く | SYN-09 | 05-write.md |
| `maginalia.authoring.insertRuby` | ルビを付ける… | IUI-01 | 05-write.md |
| `maginalia.authoring.insertSic` | （ママ）を付ける | IUI-06 | 05-write.md、07-quote.md |
| `maginalia.authoring.insertSupplement` | 〔 〕で補う | IUI-06 | 05-write.md、07-quote.md |
| `maginalia.authoring.toggleBouten` | 傍点を付ける・外す | SYN-11 | 05-write.md |
| `maginalia.authoring.toggleRetreat` | コメントにする・外す | SYN-05 | 05-write.md、13-reference.md |

### 挿入 → 引用と同期ブロック

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.explorer.insertSyncedBlock` | 同期ブロックとして挿入 | LNK-02 | — |
| `maginalia.project.insertExcerpt` | Project の文書の一部を挿入… | PEX-01 | — |
| `maginalia.quote.correctAtCursor` | この引用の誤りを直す… | SHC-07 | 07-quote.md |
| `maginalia.quote.excerptAtCursor` | この引用から一部を切り出す… | QIN-08 | 07-quote.md、12-trouble.md |
| `maginalia.quote.insertSelectedInline` | 選んだ引用を文中に挿入 | QIN-03 | 07-quote.md |
| `maginalia.quote.insertSelectedPart` | 選んだ引用の一部を挿入… | QIN-05 | 07-quote.md |
| `maginalia.quote.toggleDisplay` | 引用を文中／段落で切り替え | QIN-03 | 07-quote.md |
| `maginalia.shelf.insertSelectedQuote` | 選択した引用を挿入 | SLF-02 | 07-quote.md |
| `maginalia.syncedBlock.insertDocument` | 文書を同期ブロックとして挿入 | LNK-02 | — |
| `maginalia.syncedBlock.openSource` | 同期ブロックの元の文書を開く | LNK-04 | — |

### 挿入 → 画像・リンク・表

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.importImage` | 画像を入れる… | BED-06 | 05-write.md |
| `maginalia.editor.insertExternalLink` | 外部へのリンクを入れる | BED-05 | — |
| `maginalia.editor.insertHorizontalRule` | 区切り線を入れる | NTB-03 | — |
| `maginalia.editor.insertInternalLink` | 文書へのリンクを入れる | BED-05 | — |
| `maginalia.editor.insertTable` | 表を入れる | NTB-05 | 05-write.md |

### 挿入 → 出典と参考文献

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.bibliography.addManual` | 参考文献を手で追加… | BIB-04 | 07-quote.md |
| `maginalia.bibliography.check` | 参考文献の不足を確かめる | BIB-03 | 07-quote.md |
| `maginalia.bibliography.edit` | 参考文献を見る・直す… | BIB-04 | 07-quote.md |
| `maginalia.citations.findUses` | この引用を使っている文書を探す | CIT-01 | 07-quote.md |
| `maginalia.citations.list` | Project の引用一覧（出典ごと） | CIT-03 | 07-quote.md |
| `maginalia.references.refresh` | 注と引用を読み直す | SLF-05 | — |

### 表示 → タブ

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.document.activateNext` | 次のタブへ切り替え | PRJ-10 | — |
| `maginalia.document.activatePrevious` | 前のタブへ切り替え | PRJ-10 | 13-reference.md |

### 表示 → 原稿の見え方

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.editor.cycleHeadingNumberSeparator` | 章番号の区切りを替える（- , .） | CHO-01 | 05-write.md |
| `maginalia.editor.toggleHeadingNumbers` | 章番号を付ける・外す | CHO-01 | 05-write.md |
| `maginalia.editor.toggleLivePreview` | ライブプレビューを切り替え | EDT-03 | — |
| `maginalia.editor.toggleOutlineIndent` | 見出しに合わせた字下げを切り替え | EDT-06 | — |
| `maginalia.renderer.showEdit` | 書く（エディタ） | PRV-06 | — |
| `maginalia.renderer.showPreview` | プレビュー（読み取り専用） | PRV-01 | — |
| `maginalia.renderer.showPrintView` | 印刷ビュー（読み取り専用） | PRV-02 | 03-screen.md、08-export.md |
| `maginalia.renderer.showSource` | ソースコードモード | PRV-06 | 13-reference.md |

### 表示 → テーマと大きさ

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.theme.export` | テーマを書き出す | THM-09, THM-10 | 10-customize.md |
| `maginalia.theme.import` | テーマを読み込む | THM-09, THM-10 | 10-customize.md |
| `maginalia.theme.next` | 次のテーマに切り替える | THM-03, THM-10 | 10-customize.md |
| `maginalia.theme.open` | テーマを開く | THM-05, THM-10 | 10-customize.md |
| `natural.scale.toggle` | 文字とボタンの大きさを切り替える | WBN-06 | 10-customize.md |

### 表示 → 画面の形

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `exo.switch` | 画面の形を切り替える… | WBN-05 | 01-install.md、10-customize.md、12-trouble.md |

### 表示 → 文字数とページ数

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.manuscriptCount.countPages` | ページ数を数える | MSC-02 | — |
| `maginalia.manuscriptCount.open` | 文字数の内訳を見る | MSC-04 | 03-screen.md |

### 表示 → 執筆の記録

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.writingStats.clear` | 執筆の記録を消す… | STA-04 | 10-customize.md |
| `maginalia.writingStats.open` | 執筆の記録を見る | STA-02 | 10-customize.md |
| `maginalia.writingStats.openTitles` | 称号を見る | STA-08 | 10-customize.md |
| `maginalia.writingStats.toggle` | 執筆の記録をオン・オフ | STA-04 | 10-customize.md |
| `maginalia.writingStats.toggleNotices` | 称号を得たときの知らせをオン・オフ | STA-09 | 10-customize.md |
| `maginalia.writingStats.toggleTitles` | 執筆の記録の称号を表示・非表示 | STA-03 | 10-customize.md |

### 表示 → 配置

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `natural.layout.export` | 配置を JSON で書き出す… | WBN-11 | 10-customize.md |
| `natural.layout.import` | 配置を JSON から読み込む… | WBN-11 | 10-customize.md |
| `natural.layout.makeDefault` | 今の配置を既定にする | WBN-11 | 10-customize.md |
| `natural.layout.manage` | 配置を管理… | WBN-11 | 10-customize.md |
| `natural.layout.reset` | 配置を初期に戻す | WBN-11 | 03-screen.md、10-customize.md、12-trouble.md |
| `natural.layout.save` | 今の配置を保存… | WBN-11 | 10-customize.md |
| `natural.layout.switch` | 配置を切り替える… | WBN-11 | 10-customize.md |
| `natural.layout.undo` | 配置を元に戻す | WBN-11 | 10-customize.md |

### 表示 → パネルとウィンドウ

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `natural.editor.splitDown` | 原稿を下に並べて開く | WBN-10 | 10-customize.md |
| `natural.editor.splitRight` | 原稿を右に並べて開く | WBN-10 | 10-customize.md |
| `natural.focusPanel` | パネルへ移動する | WBN-09 | — |
| `natural.pane.toggleBottom` | 下ペインを表示・非表示 | WBN-09 | — |
| `natural.pane.toggleLeft` | 左ペインを表示・非表示 | WBN-09 | — |
| `natural.pane.toggleRight` | 右ペインを表示・非表示 | WBN-09 | — |
| `natural.panel.close` | パネルを閉じる | WBN-09 | — |
| `natural.panel.combineWith` | パネルをほかの枠とまとめる | WBN-09 | — |
| `natural.panel.dock` | 浮かせたパネルをペインに戻す | WBN-09 | — |
| `natural.panel.float` | パネルを浮かせる | WBN-09 | — |
| `natural.panel.moveBottom` | パネルを下ペインへ移す | WBN-09 | — |
| `natural.panel.moveLeft` | パネルを左ペインへ移す | WBN-09 | — |
| `natural.panel.moveRight` | パネルを右ペインへ移す | WBN-09 | — |
| `natural.panel.openInWindow` | パネルを別のウィンドウで開く | NWN-07 | 10-customize.md |
| `natural.panel.show` | パネルを表示する | WBN-09 | — |
| `natural.window.return` | 別ウィンドウをメインに戻す… | NWN-07 | 10-customize.md |
| `natural.window.returnAll` | 別ウィンドウを全部メインに戻す | NWN-07 | 10-customize.md、12-trouble.md |

### ヘルプ → 使い方

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.help.cheatSheet` | ショートカット一覧 | SET-01, SET-10 | 10-customize.md、13-reference.md |
| `maginalia.help.openManual` | 取扱説明書を開く | INS-10 | — |
| `maginalia.tutorial.back` | チュートリアル: 前にもどる | TUT-02 | — |
| `maginalia.tutorial.basics` | チュートリアル（基礎）を始める | TUT-01 | 02-first-run.md |
| `maginalia.tutorial.close` | チュートリアルを終わる | TUT-02 | 02-first-run.md |
| `maginalia.tutorial.doIt` | チュートリアル: 代わりにやる | TUT-02 | — |
| `maginalia.tutorial.next` | チュートリアル: 次へ | TUT-02 | — |
| `maginalia.tutorial.open` | チュートリアルをえらぶ… | TUT-01 | 02-first-run.md |
| `maginalia.workbench.showCommandPalette` | コマンドを検索… | WBN-02 | 03-screen.md、13-reference.md |
| `natural.functions.show` | 機能の一覧を開く | WBN-04 | 03-screen.md |

## 2. classic の画面だけのコマンド

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.document.applyProperties` | Apply Properties | BED-07 | — |
| `maginalia.document.reloadProperties` | Reload Properties | BED-07 | — |
| `maginalia.editor.insertProjectSearchSelection` | 検索結果の選択範囲を挿入 | SLF-04 | — |
| `maginalia.exo.openFunctionIndex` | 機能一覧を開く | WBN-04 | — |
| `maginalia.explorer.createFile` | Create Markdown File | PRJ-06 | — |
| `maginalia.project.create` | Create Project | PRJ-03 | — |
| `maginalia.view.show.library` | （動的生成） | WBN-07 | — |
| `maginalia.view.show.menu` | （動的生成） | WBN-07 | — |
| `maginalia.view.show.properties` | （動的生成） | WBN-07 | — |
| `maginalia.view.show.workspace` | （動的生成） | WBN-07 | — |
| `maginalia.view.toggleActivityBar` | Toggle Activity Bar | WBN-07 | — |
| `maginalia.view.toggleEditorOnly` | Toggle Editor-only Mode | WBN-07 | — |
| `maginalia.view.togglePrimarySidebar` | Toggle Primary Sidebar | WBN-07 | — |
| `maginalia.view.toggleSecondarySidebar` | Toggle Secondary Sidebar | WBN-07 | — |

## 3. 画面の部品が使う内部用のコマンド

探しても出ない。引数が要る。

| コマンド ID | 名前 | 要件 | 説明書 |
| --- | --- | --- | --- |
| `maginalia.document.activate` | タブを切り替える | PRJ-10 | — |
| `maginalia.editor.revealLine` | 指定した行へ移動 | WBN-13 | — |
| `maginalia.explorer.cancelName` | 名前の入力をやめる | NFL-04 | — |
| `maginalia.explorer.commitName` | 入力した名前にする | NFL-04 | — |
| `maginalia.explorer.key` | 一覧の行でキーを押す | NFL-03 | — |
| `maginalia.explorer.move` | ファイルやフォルダーを移す | PRJ-07, NFL-05 | — |
| `maginalia.explorer.select` | ファイルやフォルダーを選ぶ | NFL-01 | — |
| `maginalia.explorer.toggleSection` | 一覧の見出しを開く・たたむ | NFL-02 | — |
| `maginalia.export.setValue` | 書き出しの設定を変える | EXP-08 | — |
| `maginalia.historyTree.jump` | 履歴ツリーのこの状態にする | DHI-11 | — |
| `maginalia.historyTree.more` | 履歴ツリーの前の手順を表示 | DHI-11 | — |
| `maginalia.historyTree.toggle` | 履歴ツリーの分岐を開く・たたむ | DHI-11 | — |
| `maginalia.link.openExternal` | Open External Link | LNK-01 | — |
| `maginalia.link.openInTab` | Open Internal Link in Tab | LNK-01 | — |
| `maginalia.repository.history.select` | 保存した版を選ぶ | VER-02 | — |
| `maginalia.shelf.selectResult` | Shelf の結果を選択 | SLF-01 | — |
| `maginalia.workdesk.removeProject` | Remove Project from Research Table | PRJ-04 | — |

## 4. 動くときに増えるコマンド

ID が実行時に決まる。行の代わりに、形ごとに要件を書く。

| ID の形 | 要件 |
| --- | --- |
| `maginalia.explorer.new<種類>`（本文・メモ・下書き・その他） | PRJ-06 |
| `maginalia.workdesk.new<種類>`（メモ・下書き・その他） | PRJ-06 |
| `maginalia.theme.use-<名前>` | THM-03, THM-10 |
| MOD が足すコマンド | MOD-01 |
