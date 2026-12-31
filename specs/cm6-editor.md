# CodeMirror エディタとライブプレビュー

- 機能の略称：EDT（要件 ID の接頭辞）
- 追加バージョン：v0.2.5
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.5 = CM6 差し替え版（opt-in）と特殊記法。関門：日本語 IME、引用挿入のプレビュー、#120 の特殊記法、オートペア。不合格なら別のエディタを検討。D-01 = A、D-09 = (a)）。Issue #77（spike の候補 C）、#72。
- 0.2.6 で Live Preview を既定にするかを判断する（実機の IME 検収は人手）。0.2.6 では CodeMirror を既定に仮置きし（D-EDT-06）、判断に要る未確認の項目を自動で確かめた（EDT-09〜11）。
- 追加の要望（Product Owner、2026-12-07 11:08 JST）：Python の記法や数学の論文のような、アウトラインの階層に合わせた自動字下げ（オン・オフできる）。
- 実装ブランチ：`claude/project-thread-96v1lx`（0.2.5）、`claude/project-thread-yczwtl`（0.2.6）

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-EDT-01 既定のエディタ | 0.2.5 は Monaco のまま。CodeMirror は設定・パレットで選ぶ試験版。0.2.6 で D-EDT-06 に置き換え | 2026-12-07（plan/31 の opt-in） |
| D-EDT-02 切り替えの反映 | 再起動なしですぐ切り替える。文書と選択範囲は引き継ぎ、元に戻す履歴は新しいエディタで空から始まる | 2026-12-07（エージェント案、要確認） |
| D-EDT-03 アウトライン字下げの規則と既定 | 見出し（レベル n）は n−1 段、その下の本文は n 段。1 段 = 1.5em。表示だけでファイルは変えない。CodeMirror では既定でオン | 2026-12-07（エージェント案、要確認） |
| D-EDT-04 ライブプレビューの既定 | CodeMirror ではオン。オフにすると Markdown をそのまま見せる（Raw） | 2026-12-07 |
| D-EDT-06 0.2.6 の既定のエディタ | CodeMirror（ライブプレビュー・字下げオン）を既定にする。Monaco は「従来のエディタ」として設定とパレットからいつでも戻せる。0.2.5 で Monaco を明示的に選んだ人（設定に engine: monaco が保存済み）はそのまま | 2026-12-07（エージェント案、仮置き。PO の判断待ち：0.2.6 の実機ノート d1） |
| D-EDT-07 Monaco の撤去 | Monaco を外し、エディタは CodeMirror だけにする。切り替えの設定・コマンドもなくす。`engine: monaco` を保存していた人も CodeMirror で開く（ライブプレビューと字下げの選択は残る）。D-EDT-01・02・06 の Monaco の部分はこの決定で終わり | 2026-12-09（PO 決定、2026-12-24 着手許可、#72） |
| D-EDT-05 縦書き | CodeMirror の縦書き編集は 0.2.5 では扱わない（横書きのみ）。縦書きの見た目は印刷ビュー（PRV-02）と書き出しで確かめる | 2026-12-07（既知の制限） |

## 設計
- `features/cm6-editor/`（独立モジュール。`renderer/main.ts` には `createEditorSurface(...)` と `registerCm6Editor(...)` の 2 か所だけ）。
- `CodeMirrorMarkdownSurface`：WritingController が持つ唯一の WritingSurface の実装。位置はファイルの文字列（実際の改行コード、BOM はメタデータ扱い）の UTF-16。CodeMirror の内部（改行 1 文字）との対応は `shared/offsets.ts`。`applyEdit` 1 回 = 元に戻す 1 回。
- 依存：`@codemirror/state` `view` `commands` `language` `lang-markdown` `autocomplete` `search`、`@lezer/markdown`（いずれも MIT、版は固定）。レンダラーに同梱され、外部通信なし。
- 設定の保存：`localStorage` の `maginalia.editor.preferences.v1`（起動時に同期的に読み、最初の文書の前にエディタを作るため）。設定パネルの「エディタ」カテゴリに 2 項目（Settings Registry 経由でユーザー設定ファイルとも同期）。

## 要件

### EDT-01 WritingSurface 契約
- 受け入れ条件：開く→無編集→保存でバイト一致（BOM・CRLF・マーカーを保つ）。1 文字の編集の差分はその箇所だけ。引用挿入・同期ブロック挿入・特殊記法のコマンドは、WritingController の経路（stale protection つき）で動く。
- 関連コード：`features/cm6-editor/renderer/cm6-surface.ts`（`CodeMirrorMarkdownSurface`、`applyEdit`）、`features/cm6-editor/shared/offsets.ts`（`textToPos`、`posToText`）、`renderer/controller.ts`（`applyCommandEdit`、`insertQuoteRef`）
- テスト：`features/cm6-editor/shared/shared.test.ts`、`renderer/controller.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：1 文字の編集でファイルの差分がその箇所だけになること（保存の前後をバイトで比べる）。同期ブロックの挿入は専用のテストが無い（スモークは `playwright-core` が無く、この PC では未実行）。NOT VERIFIED：実際の書く画面で、開く→無編集→保存がバイト一致になること（BOM・CRLF・マーカー。ファイルを開いて保存し、前後をバイトで比べる）

### EDT-02 エンジンの切り替え（廃止、#72）
- Monaco の撤去で、設定 `maginalia.editor.engine` とコマンド `maginalia.editor.toggleEngine` はなくなった。
- 受け入れ条件：以前の版が保存した `engine` は無視する。ほかのエディタ設定は失わない。
- テスト：`shared/shared.test.ts`。

### EDT-03 ライブプレビュー
- 設定 `maginalia.editor.live-preview`、コマンド `maginalia.editor.toggleLivePreview`。
- 受け入れ条件：見出しの `#`、強調の `*`、コードの `` ` ``、リンクの `[` `](URL)` を隠して見た目を付ける。カーソル・選択が触れている要素だけ記号を見せる。引用ブロック・コードフェンスに行の見た目を付ける。オフで Markdown をそのまま見せる。ファイルは変えない。
- 関連コード：`features/cm6-editor/renderer/live-preview.ts`（`livePreview`）、`features/cm6-editor/manifest.ts`（`CM6_EDITOR_SETTINGS`、`CM6_EDITOR_COMMANDS`）、`features/cm6-editor/renderer/register.ts`（`registerCm6Editor`）
- テスト：`features/cm6-editor/renderer/live-preview.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：画面の見た目（見出しの大きさ、行の装飾の色など）は人の目で確かめる（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-04 MAGINALIA の記法の表示と編集単位
- 受け入れ条件：QuoteRef のマーカーは解決した引用文（「…」と出典）を出す 1 つの部品になり、1 回の Backspace で丸ごと消え、1 回の元に戻すで戻る。解決できないときは「〔引用：未解決〕」。同期ブロックのマーカーも 1 つの部品（「⧉ 同期ブロック：対象」）。特殊記法（SYN-07）を表示する。
- 引用の解決はプレビュー（PRV-01）・書き出しと同じ問い合わせ（マーカーの組が変わったときだけ、300ms 待って）。
- 関連コード：`features/cm6-editor/renderer/live-preview.ts`（`QuoteWidget`、`SyncedBlockWidget`、`findMaginaliaMarkers`）、`features/cm6-editor/renderer/quote-preview.ts`（`QuotePreviewResolver`）、`renderer/markdown-renderer.ts`（`createPreviewQuoteMap`）、`renderer/main.ts`（`resolvePreviewQuotes`）
- テスト：`features/cm6-editor/renderer/live-preview.test.ts`、`features/cm6-editor/renderer/quote-preview.test.ts`、`features/quote-insertion/quote-insertion.test.ts`、`test/editor-cm6-smoke.mjs`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：引用の解決が書き出しと同じ問い合わせであること（結線をコードで確認する）。行を占める同期ブロックのカードの表示名（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-05 括弧の自動補完と日本語 IME
- 受け入れ条件：ASCII の `(` `[` `{` `"` は閉じ括弧を補う。日本語の 「『（【〈《〔［｛“‘ は、IME の確定後に閉じ括弧を補う（変換中は何も変えない）。確定した文字列が開き括弧で始まり、閉じ括弧を含まないときに補う。補った閉じ括弧の直前で Enter を押すと、改行せずに閉じ括弧の後ろへ出る。空の組で Backspace を押すと両方消える。補った閉じ括弧を IME で打つと二重にならない。
- 実機: 未確認（Windows の Microsoft IME・Google 日本語入力での確認は 0.2.5 の関門。人手で行う）
- 関連コード：`features/cm6-editor/renderer/japanese-pairs-extension.ts`（`japanesePairs`、`autoClosers`）、`features/cm6-editor/shared/japanese-pairs.ts`（`decideCommitPair`、`JAPANESE_PAIRS`、`ASCII_PAIRS`）
- テスト：`features/cm6-editor/renderer/japanese-pairs-extension.test.ts`、`features/cm6-editor/shared/shared.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：Windows の Microsoft IME・Google 日本語入力での実機の操作（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-06 アウトラインの字下げ
- 設定 `maginalia.editor.outline-indent`、コマンド `maginalia.editor.toggleOutlineIndent`。
- 受け入れ条件：D-EDT-03 の規則で字下げして表示する。front matter とコードフェンスの中の `#` は見出しとみなさない。オフで字下げしない。ファイルは変えない。
- 関連コード：`features/cm6-editor/shared/outline-indent.ts`（`outlineDepths`）、`features/cm6-editor/renderer/outline-indent-extension.ts`（`outlineIndent`、`OUTLINE_INDENT_STEP_EM`）
- テスト：`features/cm6-editor/shared/shared.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：1 段 = 1.5em の画面上の幅（画面で測る）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-07 検索・置換と元に戻す
- 受け入れ条件：Ctrl+F・Ctrl+H（既存のコマンド）で CodeMirror の検索パネルが開く。元に戻す・やり直しは既存のコマンド（Ctrl+Z・Ctrl+Y／Ctrl+Shift+Z）で動く。キーの割り当て変更は従来どおり。
- 関連コード：`features/cm6-editor/renderer/search-panel.ts`（`createSearchPanel`）、`features/cm6-editor/renderer/cm6-surface.ts`（`findReplace`、`undo`、`redo`）、`renderer/keybinding-service.ts`（`DEFAULT_KEYBINDINGS`、`PLATFORM_DEFAULT_KEYBINDINGS`）
- テスト：`renderer/keybinding-service.test.ts`、`test/editor-cm6-smoke.mjs`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：やり直し（Ctrl+Y／Ctrl+Shift+Z）で画面の本文が戻ること（画面で操作する）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-12 Tab での字下げ（#72）
- 受け入れ条件：リストの行では Tab で 1 段深く、Shift+Tab で 1 段浅くする（幅は行頭の記号に合わせ、`- ` は 2、`1. ` は 3）。複数行を選ぶとまとめて字下げする。ほかの行では、カーソル位置に半角空白 2 つを入れる。IME の変換中の Tab には反応しない。Esc のあと 2 秒以内の Tab で字下げせずにフォーカスを移す（原稿に同期ブロックのカードがあれば、先にそこで止まる）。
- 関連コード：`features/cm6-editor/renderer/tab-indent.ts`（`indentWithTabKey`、`outdentWithTabKey`、`tabIndentKeymap`）
- テスト：`features/cm6-editor/renderer/tab-indent.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：Esc のあと 2 秒を過ぎた Tab は字下げに戻ること（画面で待って確かめる）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-08 独立モジュール
- 受け入れ条件：Electron・Node を読み込まない。shared は DOM・エディタに依存しない。`renderer/main.ts` の追加は登録の呼び出しだけ（＋キー処理でエディタ内と判定するセレクタに `.maginalia-cm6` を追加）。
- 関連コード：`features/cm6-editor/renderer/register.ts`（`createEditorSurface`、`registerCm6Editor`）、`features/cm6-editor/manifest.ts`（`CM6_EDITOR_FEATURE_ID`）
- テスト：`features/cm6-editor/boundary.test.ts`。NOT VERIFIED：`renderer/main.ts` の追加が登録の呼び出しだけであること（実際はほかにもある）

### EDT-09 エディタは CodeMirror だけ（0.2.6 で既定、#72 で一本化）
- 受け入れ条件：保存された設定にかかわらず CodeMirror で起動する。既存のスモーク（writing・quotation・h・shelf・settings）が通る。
- 関連コード：`features/cm6-editor/shared/editor-preferences.ts`（`restoreEditorPreferences`）、`features/cm6-editor/renderer/register.ts`（`createEditorSurface`）
- テスト：`features/cm6-editor/shared/shared.test.ts`、`test/editor-cm6-smoke.mjs`。NOT VERIFIED：既存のスモーク（writing・quotation・h・shelf・settings）が通ること（`playwright-core` のある PC で `npm run smoke:*`）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-10 ライブプレビューの箇条書き・区切り線・画像（0.2.6）
- 受け入れ条件：箇条書きの `-` `*` `+` を「•」（入れ子で ◦ ▪）に、区切り線 `---` を線に、画像 `![説明](パス)` を「🖼 説明」の札にする（Project を開いているときは、札ではなく画像そのものを描く。EDT-16）。カーソル・選択が触れると記号に戻る。番号付きの `1.` は数字のまま色だけ付ける。ファイルは変えない。画像そのものの表示はプレビューと書き出しのまま（外部通信なし）。
- 関連コード：`features/cm6-editor/renderer/live-preview.ts`（`BulletWidget`、`RuleWidget`、`buildMarkdown`）、`features/cm6-editor/renderer/image-preview.ts`（`ImageWidget`）
- テスト：`features/cm6-editor/renderer/live-preview.test.ts`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：番号の色と区切り線の見た目は人の目で確かめる（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-11 既定にする前の確認（0.2.6）
- 受け入れ条件：(a) Private Shelf で解決した引用が「引用文」（著者、『書名』、p.）で出る。(b) Ctrl+F で検索パネルが開き、Enter で次の一致を選び、Escape で閉じる。Ctrl+H で置換欄が出て、すべて置換は一致だけを変え、1 回の元に戻すで戻る。(c) 20 万字の原稿の末尾で 1 文字ずつ入力したとき、入力から描画までの中央値が 50ms 未満、p95 が 100ms 未満。
- 関連コード：`renderer/markdown-renderer.ts`（`createPreviewQuoteMap`）、`features/cm6-editor/renderer/search-panel.ts`（`createSearchPanel`）、`features/cm6-editor/renderer/live-preview.ts`（`livePreview`）
- テスト：`features/quote-insertion/quote-insertion.test.ts`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：入力の遅れは Windows の実機で測る（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-19 引用の字下げ（2026-12-21。2026-12-29 までは EDT-12 と重なっていた）
- 受け入れ条件：書く画面のライブプレビューで、`> ` の引用と、行を占めるブロック表示の引用（QuoteRef）は、本文より 2 字（2em）下げて表示する（書き出しの blockquote と同じ量）。見出しに合わせた字下げ（EDT-06）と重なるときは足し算になる（見出し字下げは CSS 変数 `--mg-outline-indent`、引用は `--mg-quote-indent`、行の左余白はその和）。縦線は字下げの内側に出す。`> ` 記号は、カーソル・選択が引用に触れていないときは隠す。行内の引用・文の途中の引用は字下げしない。ソースコードモードでは字下げしない。ファイルは変えない。
- 関連コード：`features/cm6-editor/renderer/live-preview.ts`（`quoteDisplay`、`buildMarkdown`、`quoteLine`）
- テスト：`features/cm6-editor/renderer/live-preview.test.ts`、`test/editor-cm6-render-smoke.mjs`。NOT VERIFIED：縦線が字下げの内側に出ること（人の目で確かめる）。ソースコードモードはライブプレビューのオフと同じ経路で、専用のテストは無い（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-13 ライブプレビューの表（2026-12-21）
- EDT-18 に置き換えた。残る約束：表の境界は書き出しと同じ `collectMarkdownTables`。ソースコードモードとライブプレビューのオフでは原文のまま。20 万字での入力遅延の約束（EDT-11）を守る（表の無い所の入力では全文を走査しない）。
- 関連コード：`features/cm6-editor/renderer/table-preview.ts`（`tablePreviewField`、`needsScan`）、`features/cm6-editor/renderer/table-layout.ts`（`findTables`）、`renderer/markdown-table-commands.ts`（`collectMarkdownTables`）
- テスト：`features/cm6-editor/renderer/table-scan.test.ts`、`features/cm6-editor/renderer/table-preview.test.ts`、`features/cm6-editor/renderer/live-preview.test.ts`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：スモークは `playwright-core` が無く、この PC では未実行

### EDT-14 画像の大きさ（2026-12-21）
- 記法：`![[画像|50%]]`（行の長さ＝本文の幅に対する割合、1〜100。縦書きでは行の長さ＝段の高さ）。Obsidian 互換の `![[画像|300]]`・`![[画像|300x200]]`（幅 px、96dpi。高さは読むが縦横比を保つ）。互換形式 `![説明|50%](パス)`。読めない値（`|abc`・`|0%`・`|150%`）は指定なし。`![[…]]` の `|` 以降はファイル名に含めない。解析は `features/image-size/shared/media-size.ts` 一か所（`markdown-inline` の `local-media.size`、DOCX の書き換えも同じ関数）。
- 受け入れ条件：プレビュー・印刷ビュー・PDF で、% は `inline-size: N%`（段落の行の長さに対する割合）、px は `width`。どの指定でも版面を超えない（横書きは max-width 100%・max-height 版面、縦書きは max-width 版面の幅も足す。縦横比が合わない分は object-fit: contain の余白）。DOCX は行の長さ×割合（px は /96 インチ）で、版面の幅と高さに収まる大きさを上限にする。指定の無い画像は今までどおり。
- 操作：コマンド「画像の大きさを変える…」（`maginalia.editor.setImageSize`、パレット・画像の右クリック `editor.media`、読み「がぞうのおおきさ」）。25%・50%・75%・100%・元の大きさ（指定を外す）・数値（1〜100%）。カーソル行の画像（複数あればカーソルに一番近いもの）の記法だけを書き換え、1 回の元に戻すで戻る。
- 書く画面：画像の札に大きさを出す（「🖼 図版.png（50%）」）。`![[…]]` も札にする。札をクリック（右クリックも）すると、カーソルが画像に移って記法が見え、右クリックのメニューが画像のものになる。
- 既知の制限：縦書きで横長の画像を大きくすると、版面の幅で止まり、上下に余白が出る。
- 関連コード：`features/image-size/shared/media-size.ts`（`parseMediaSize`、`withMediaSize`、`mediaReferenceAt`）、`features/image-size/renderer/register.ts`（`registerImageSize`）、`features/image-size/renderer/size-dialog.ts`（`openImageSizeDialog`）、`export-docx.ts`（`docxImageWidth`）
- テスト：`features/image-size/image-size.test.ts`、`test/editor-cm6-render-smoke.mjs`。NOT VERIFIED：数値（1〜100%）の入力欄の操作。Vivliostyle と Word での実寸（書き出して測る）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-15 この段落は字下げしない（2026-12-21、PO 依頼）
- 記法（PO 決定 2026-12-21：手で打つ記号）：段落の 1 行目の先頭に `<<`（直後の半角空白 1 つまで印に含む）。段落の頭（空行の直後の行）だけが印で、文中や続きの行の `<<`、`<<<` はふつうの文字。
- 受け入れ条件：書き出し設定「段落の字下げ」がオンでも、印のある段落だけは 1 行目を字下げしない（プレビュー・印刷ビュー・PDF は `p.body-paragraph.no-indent { text-indent: 0 }`、DOCX は Pandoc の段落スタイル「No Indent」を字下げ 0 にする）。印は印刷されない。コマンド「この段落は字下げしない（切り替え）」（`maginalia.authoring.toggleNoIndent`、パレット・右クリックのカーソル／選択メニュー、読み「じさげしない」）で、カーソルのある段落の `<<` を付け外しし、1 回の元に戻すで戻る。見出し・箇条書き・引用・表・コード・印だけの行では実行しない。書く画面では、カーソルが触れていない `<<` を「字下げなし」の小さな札にする（触れると記号が見える。ソースコードモードでは文字のまま）。
- 実装：`features/paragraph-indent/`。
- 既知の制限：他の Markdown アプリでは `<<` が文字として見える（PO 了承の上で手で打てる記号を選んだ）。
- 関連コード：`features/paragraph-indent/shared/no-indent.ts`（`toggleNoIndentAt`、`isBodyParagraphLine`、`stripNoIndent`）、`features/paragraph-indent/renderer/register.ts`（`registerParagraphIndent`）、`export-docx.ts`（`noIndentDocxParagraph`）
- テスト：`features/paragraph-indent/paragraph-indent.test.ts`、`features/cm6-editor/renderer/live-preview.test.ts`、`export-docx.test.ts`、`test/editor-cm6-render-smoke.mjs`。NOT VERIFIED：DOCX の「No Indent」が字下げ 0 になること（`export-docx.test.ts` のテストが今のコードで失敗する。食い違いの記録にある）。コマンドの付け外しが 1 回の元に戻すで戻ること（画面で操作する）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-16 画像のドラッグと揃え（2026-12-21、PO 依頼）
- 書く画面（Project を開いているとき）：画像の札ではなく画像そのものを、記法の大きさ（% は行の長さに対する割合、px は幅）で描く。右下の角（右揃えでは左下）をドラッグすると大きさが変わり、ドラッグ中は「N%」を出す。離すと記法の大きさを `|N%`（行の長さに対する整数 %、5〜100）に書き換える。1 回の元に戻すで戻る。中央揃えの画像は両側に広がるのでポインタの 2 倍で動く。画像をクリック（右クリックも）するとカーソルは画像の直後に移り、画像は見えたまま。記法はカーソルを記法の中に入れたときだけ見える。Project の外・ファイルが無い画像は従来の札（EDT-14）。
- 揃え（PO 決定 2026-12-21：本文に書かず、ヘッダーと同じく文書のプロパティとして持ち、組版のときに見る）：先頭のプロパティ（front matter）のキー `image-align`。文字列（`left`・`center`・`right`）は文書全体の既定。画像ごとの指定は mapping（`default:` と画像のパス）。指定が無ければ今までどおり（揃えない）。
- 操作：画像の右クリック `editor.media`（パレットからも）に「この画像を左に揃える」「この画像を中央に揃える」「この画像を右に揃える」「この画像の揃えを文書の設定に戻す」（`maginalia.editor.alignImage{Left,Center,Right,Default}`、読み「がぞうのそろえ」）。文書全体の既定はプロパティ欄の「画像の揃え（文書全体）」。どれも front matter だけを書き換え（ほかのキーとコメントは残す。無ければ作る）、1 回の元に戻すで戻る。既定と同じ値の画像ごとの指定は残さない。
- 受け入れ条件：画像だけの段落（画像と空白だけ）を揃える。プレビュー・印刷ビュー・PDF は `p.image-block.align-*`（`text-align: start / center / end`、字下げなし。縦書きでは左＝上、右＝下）。DOCX は Pandoc の段落スタイル「Image Left / Center / Right」を字下げ 0・`w:jc` にする。書く画面も同じ揃えで画像の行を描く。文中の画像は揃えない。
- 実装：`features/image-size/shared/image-align.ts`（読み書き）、`features/cm6-editor/renderer/image-preview.ts`（画像の描画とドラッグ）、`media-preview.ts`（Project の画像の取得、`resolveProjectAsset`。画像ごとに 1 回）。
- 既知の制限：書く画面では front matter が原文のまま見える（以前から）。同じ画像を 2 回置くと、画像ごとの揃えは両方に効く（パスで持つため）。
- 関連コード：`features/cm6-editor/renderer/image-preview.ts`（`ImageWidget`、`dragPercent`、`commitSize`）、`features/cm6-editor/renderer/media-preview.ts`（`MediaPreviewResolver`）、`features/image-size/shared/image-align.ts`（`readImageAlignment`、`imageAlignEdit`）、`export-docx.ts`（`imageAlignDocxParagraph`）
- テスト：`features/image-size/image-align.test.ts`、`export-docx.test.ts`、`test/image-drag-align-smoke.mjs`。NOT VERIFIED：DOCX の画像の段落が「Image Left / Center / Right」になること（`export-docx.test.ts` のテストが今のコードで失敗する。食い違いの記録にある）。px 指定の描画、右揃えの左下の角のドラッグ、中央揃えの 2 倍の動き、ファイルが無い画像の札（画面で操作する）（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-17 検索・置換の欄の見た目（2026-12-25、PO 依頼）
- 受け入れ条件：Ctrl+F・Ctrl+H で開く欄が日本語で、ボタンは natural の原稿ツールバーと同じ大きさ・線の絵。次へ・前へ・閉じる・3 つの探し方は絵で、マウスを載せると名前とキーが出る。原稿を書き換える「置換」「すべて置換」は文字のボタン。探す欄の右に「3 / 12」「12 件」「見つかりません」「書き方の誤り」（正規表現）、すべて置換のあとは「2 件を置換」と出る（1,000 件まで数える）。いま選んでいる一致は枠で囲む。原稿の幅が 600px 以下なら、ボタンが探す欄の下に回る。色はテーマの色だけを使う。
- 変えないもの：一致のしかた、置換の結果、キー、フォーカスの移り方（CodeMirror の関数をそのまま呼ぶ）。
- 欄は本体の部品なので、classic と「シンプル」でも同じ見た目になる。
- 実装：`renderer/search-panel.ts`、`renderer/search-count.ts`、`cm6-editor.css`。ボタンの大きさは exo が `--search-target` で決められる。
- 関連コード：`features/cm6-editor/renderer/search-panel.ts`（`createSearchPanel`、`searchPhrases`）、`features/cm6-editor/renderer/search-count.ts`（`countMatches`、`statusOf`）
- テスト：`features/cm6-editor/renderer/search-count.test.ts`、`test/editor-cm6-default-smoke.mjs`。NOT VERIFIED：ボタンの大きさと絵、マウスを載せたときの名前とキー、選んでいる一致の枠、幅 600px 以下の並び（人の目で確かめる）。Windows の実機と日本語入力（スモークは `playwright-core` が無く、この PC では未実行）

### EDT-18 表をそのまま編集する（2026-12-26、PO 依頼「Obsidian みたいな UX」）
- 受け入れ条件（表示）：書く画面のライブプレビューで、表はカーソルが中にあっても罫線のある表のまま。縦棒 `|`・区切りの行 `|---|`・余白は出ない。列の幅は中身に合わせ、長いマスは中で折り返す。書式の記号（`**` など）は、カーソルのあるマスだけで見える。手で `|---|` を打っている間は文字のままで、Enter を押すと 1 行目のマスに入る。
- 受け入れ条件（キー）：Tab・Shift+Tab で次・前のマス。最後のマスの Tab で行が増える。Enter で下のマス、最後の行なら行が増える（「」などの閉じかっこの前では、先にかっこを抜ける）。Shift+Enter でマスの中の改行（`<br>`）。矢印でマスの間と表の外へ移る（折り返したマスの中では先に行を移る）。Home・End はマスの端。表の直後の Backspace と直前の Delete は、1 回目で表全体を選び、2 回目で消す。文書の端にある表からも、矢印で外に出られる。
- 受け入れ条件（守り）：マスの中の入力・削除・貼り付け・コマンドは、そのマスの中だけを変える。打った `|` は文字（`\|`）になり、貼った改行は `<br>` になる。マスをまたぐ選択を消すとマスが空になり、表は残る。表全体を選んだときだけ表が消える。元に戻すは本文と同じ履歴。
- 受け入れ条件（マウス）：クリックでそのマスへ、ドラッグでマスの範囲、3 回クリックで表全体を選ぶ。表にマウスを載せると、行と列のつまみ（押すと選ぶ、ドラッグで移す。見出しの行は動かない）と、行・列を足す「＋」が出る。右クリックに、行・列を足す・消す、列の揃え、並べ替え、表を消す。移す・複製も含めて全部コマンドにある（`maginalia.table.*`）。並べ替えは数字を数として扱い、空のマスは最後。
- 受け入れ条件（クリップボード）：選んだマスのコピーは Markdown の表。表計算ソフトのマス（タブ区切り）や Markdown の表を表の中に貼ると、カーソルのマスから順に入り、足りない行・列は増える。
- 書き出し：マスの中の `<br>` は PDF・プレビュー・DOCX で改行になる。表の外の `<br>` とコードの中の `<br>` は今までどおり文字のまま。
- Obsidian と違う所：打つたびに Markdown の縦棒の位置をそろえる整形はしない（打った所だけが変わる）。行・列の操作をしたときは、その表を `| a | b |` の形に書き直す。
- 作り：マスの中に別のエディタを置かず、原稿の行をそのまま格子に並べる（`outerDecorations` と CSS grid）。日本語入力・取り消し・検索・引用・注・書式が本文と同じ道を通る。配置 `renderer/table-layout.ts`、表示 `table-preview.ts`、入力 `table-editing.ts`、つまみ `table-tools.ts`、変形 `renderer/markdown-table-commands.ts`。
- 制限：Windows の実機と実際の日本語入力ソフトは NOT VERIFIED（Linux で Chromium の変換の仕組みを通して確認）。列の幅は文字数から見積もる。画面読み上げには表の構造が伝わらない。
- 関連コード：`features/cm6-editor/renderer/table-layout.ts`（`findTables`、`selectedCells`）、`features/cm6-editor/renderer/table-preview.ts`（`tablePreview`）、`features/cm6-editor/renderer/table-editing.ts`（`tableEditing`、`pasteCells`、`textForCell`）、`features/cm6-editor/renderer/table-tools.ts`（`tableTools`）、`renderer/markdown-table-commands.ts`（`operateOnTable`、`serializeMarkdownTable`）
- テスト：`features/cm6-editor/renderer/table-preview.test.ts`、`renderer/markdown-table-commands.test.ts`、`export-pdf.test.ts`、`export-docx.test.ts`、`test/editor-table-smoke.mjs`、`test/editor-cm6-render-smoke.mjs`。NOT VERIFIED：書式の記号がカーソルのあるマスだけで見えること、表の直後の Backspace と直前の Delete の 2 段階（食い違いの記録にある）、見出しの行が動かないこと、Windows の実機と日本語入力ソフト（スモークは `playwright-core` が無く、この PC では未実行）。NOT VERIFIED：実際の書く画面での Tab・Enter・Shift+Enter・矢印・Home・End のキー、クリック・ドラッグ・3 回クリック、つまみと「＋」、右クリック、選んだマスのコピー

## 既知の制限
- Monaco にはあって CodeMirror の画面にまだ無い操作（#72 の撤去時に両方を動かして確認）：Alt+クリックの複数カーソル、Shift+Alt+ドラッグの矩形選択、検索の「選択範囲だけ」「大文字小文字を保って置換」。
- 縦書き編集（D-EDT-05）。
- 画像は Project を開いていれば画像そのものを描く（EDT-16）。Project の外では札（🖼 説明）。
- 旧来の Preview（Edit／Preview の切り替え）は残る。CodeMirror でも Preview に切り替えられる。
- macOS・Linux の実機：NOT VERIFIED（Linux のコンテナでの Electron スモークのみ）。
- 長文（20 万字）の入力遅延：Linux のコンテナで中央値 約 19ms・p95 約 32ms（EDT-11）。Windows 実機は NOT VERIFIED。
