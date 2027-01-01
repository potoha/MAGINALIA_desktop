# 特殊記法（退避・メモ、注、ルビ、傍点、半角化）

- 機能の略称：SYN（要件 ID の接頭辞）
- 追加バージョン：v0.2.5
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.5 = CM6 差し替え版（opt-in）と特殊記法、#77・#72・#120）。Issue #120（親 #36）。
- 実装ブランチ：`claude/project-thread-96v1lx`（0.2.4 の `claude/project-thread-22kgcb` の上に積む）
- 挿入 UI（リボン相当・挿入コマンドの完成版）は 0.2.8（#160、2026-12-07 PO 決定）。0.2.5 は記法の解釈・表示・書き出しと、最小限のコマンドだけ。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| #120 の決定 1〜5 | issue #120 の「決定事項（2026-11-17）」のとおり（`%%`、`^[…]`、半角化、`(親)[ルビ]`、傍点は `*強調*`） | 2026-11-17 |
| D-SYN-01 文中 `%%` の開始条件 | #120 は「行頭または直前が空白」。日本語は語の間に空白が無く、`本文%%メモ%%` が使えないため、**直前が ASCII 英数字・`%`・`\` のときだけ開始しない**とした（空白・句読点・かな漢字の直後は開始する）。`100%%` や `abc%%` の誤爆は防げる | 2026-12-07（エージェント案、要確認） |
| D-SYN-02 段落頭の `%%…%%` | 段落頭の `%%` は、同じ段落に閉じ `%%` があれば文中メモ、無ければ段落の退避 | 2026-12-07（エージェント案、要確認） |
| D-SYN-03 傍点の出し分け | テンプレートがまだ無いため、**縦書きの PDF では `*強調*` を傍点（ゴマ）、横書きでは斜体**にした | 2026-12-07（エージェント案、要確認） |
| D-SYN-06 傍点の記法 | `《《文字》》`（カクヨムと同じ形）。横書きでも縦書きでも傍点。`*強調*` の出し分け（D-SYN-03）は変えない | 2026-12-24（PO 決定） |
| D-SYN-07 注番号の付け方 | `^[…]` と `[^id]` を合わせて、書き出しに出る順の通し番号。`[^id]` の id は番号ではなく目印（並べ替えても番号は振り直される） | 2026-12-24（エージェント案、要確認） |
| D-SYN-08 本文欄を自動で足す場面 | 注番号のコマンドと、文の途中で `[^1]` の `]` を手で打ったとき。貼り付け・カーソル移動・行頭のラベルでは足さない | 2026-12-24（エージェント案、要確認） |
| D-SYN-09 注の置き場所 | 文中の注は既定の場所へ自動で移す。既定は「注」セクションの自動作成。注の書式設定を足し、セクションごとにまとめる（見出しレベルを選択）も選べる | 2026-12-25（PO 決定） |
| D-SYN-10 注の置き場所の細部 | 下の SYN-12 のとおり（文書の最後を既定にする、参考文献の前、通し番号、「注1」の形、脚注・頭注は動かさない、原稿は変えない） | 2026-12-25（エージェント案、要確認） |
| D-SYN-04 頭注 | ページの上に組む（NTF-01、PO 2026-12-25）。以前は脚注として組んでいた。Word には頭注が無いので、DOCX では今も脚注になる | 2026-12-25 |
| D-SYN-05 モノルビの区切り数 | `|` の数が親文字の字数と合わないときは、区切りを外したグループルビにする | 2026-12-07 |

## 記法の解釈（`features/special-syntax/shared/special-syntax.ts`）

共通：front matter、コードフェンス、コードスパン、HTML コメント（QuoteRef・同期ブロックのマーカー）、Markdown のリンク・画像・内部リンク `[[…]]`、自動リンク、URL の中は解釈しない。`\` の直後の記号は解釈しない。位置は UTF-16。

| 入力 | 結果 |
| --- | --- |
| 段落の 1 行目が `%%本文…`（閉じ `%%` なし） | 段落全体を退避（retreat-paragraph） |
| `%%メモ%% 本文`（段落頭、閉じあり） | 文中メモ |
| `本文 %%メモ%% 続き` / `本文%%メモ%%続き` / `。%%メモ%%` | 文中メモ |
| `本文 %%閉じない` | 段落の終わりまでメモ（空行で止まる） |
| `100%% と書く` / `abc%%def%%` / `\%%…%%` | 解釈しない |
| `` `%%code%%` `` / コードフェンス / `[%%](…)` / `https://…/%%` / front matter | 解釈しない |
| `^[注]` / `^["頭注]` / `^[_脚注]` | 注（既定 / 頭注 / 脚注） |
| `^[""引用]` / `^[__…]` | 先頭記号を 1 つの文字として扱う（既定の配置） |
| `^[注の中に[角括弧]がある]` | 入れ子の角括弧を数える |
| `^[閉じない⏎⏎次` / `^[]` | 注にしない |
| `(漢字)[かんじ]` | グループルビ |
| `(漢字)[かん|じ]` | モノルビ（一字ずつ） |
| `説明（注記）` / `(補足) [別]` / `(a)[b](url)` / `(a)[b][ref]` / `( )[空]` | ルビにしない |
| `^[(漢字)[かんじ]の注]` | 注の中のルビも解釈する |

## 要件

### SYN-01 記法の解釈
- 受け入れ条件：上の表の入力が表の結果になる。通常の Markdown ファイルを変えない（解釈は表示と書き出しだけ）。
- 関連コード：`features/special-syntax/shared/special-syntax.ts`（`parseSpecialSyntax`）
- テスト：`features/special-syntax/shared/special-syntax.test.ts`。NOT VERIFIED：表の `^[__…]` の行（テストが無い）、解釈が原稿ファイルを書き換えないこと（原稿を開いて保存し、比べる）
- 実機: 未確認（解釈そのものは OS に依存しない）

### SYN-02 退避・メモは書き出しに出ない
- 受け入れ条件：Markdown・PDF・DOCX のどの書き出しにも、退避した段落と文中メモが出ない。退避した段落の後の空行は 1 つにまとめる。退避・メモの中の引用は解決も数えもしない（書き出しの前、引用の解決より先に取り除く）。
- 関連コード：`features/special-syntax/shared/special-syntax.ts`（`stripRetreatForExport`）、`renderer/export-controller.ts`（`stripRetreatForExport`。合成した原稿に適用してから引用を解決する）、`features/export-preview/shared/build-preview.ts`（`stripRetreatForExport`）
- テスト：`features/special-syntax/shared/special-syntax.test.ts`、`renderer/export-controller.test.ts`。NOT VERIFIED：実物の PDF・DOCX ファイルに退避とメモが出ないこと（書き出して目で見る。以前の Electron の PDF 試走では確認）
- 備考：引用の「初出判定（完全形／短縮形）」の処理はまだ無いため、#120 の「初出判定から除外」は該当処理なし。初出判定を作るときは、この順序（退避を先に除く）で満たされる。

### SYN-03 注とルビの PDF 組版
- 受け入れ条件：脚注・頭注（と、置き場所が「ページの下」のときの注）の場所は `specs/page-notes.md`（NTF）。ルビは `<ruby>`（モノルビは一字ずつ `<rt>`）。注・ルビの前後の強調は崩れない。ルビ・注の本文はエスケープする。
- 関連コード：`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`features/export-pdf/shared/note-bands.ts`（`renderBandNotes`）
- テスト：`features/special-syntax/export.test.ts`、`test/special-syntax-pdf.cjs`（PDF を作って目で見る。今回は未実行）。NOT VERIFIED：横書き・縦書きの PDF に脚注とルビが出る見た目（Windows の書体で PDF を作って目で見る）

### SYN-04 DOCX
- 受け入れ条件：脚注・頭注（と、置き場所が「ページの下」のときの注）は Pandoc のインライン脚注 `^[…]`（配置の記号を除く）、ルビは `親（るび）`。
- 関連コード：`features/special-syntax/shared/special-syntax.ts`（`prepareSpecialSyntaxForPandoc`）、`export-docx.ts`（`writeDocxWithPandoc`）
- テスト：`features/special-syntax/shared/special-syntax.test.ts`、`export-docx.test.ts`（Pandoc がある PC だけ実行）。NOT VERIFIED：実物の DOCX でルビが `親（るび）` になること（DOCX を書き出して Word で開く）

### SYN-05 退避・メモの切り替えコマンド
- 画面での名前：「コメント」（ボタン）、「コメントにする・外す」（パレット）。PO 2026-12-25。
- コマンド ID：`maginalia.authoring.toggleRetreat`。既定キー Ctrl+Shift+5（キーの値は `%` なので内部表記は `Mod+Shift+%`、US・JIS 配列とも Shift+5 が `%`）。エディタのコンテキストメニュー（カーソル・選択範囲）とコマンドパレットからも同じコマンド。
- 受け入れ条件：カーソルだけ、または行全体の選択では、触れた段落ごとに段落頭の `%%` を付け外しする。1 行の中の範囲選択では `%%…%%` を付け外しする。1 回の元に戻すで戻る。WritingController の `applyCommandEdit` を通る。
- 関連コード：`features/special-syntax/shared/special-syntax.ts`（`toggleRetreat`）、`features/special-syntax/renderer/register.ts`（`registerSpecialSyntax`）、`features/special-syntax/manifest.ts`（`SPECIAL_SYNTAX_MENU`）、`renderer/keybinding-service.ts`（`DEFAULT_KEYBINDINGS`）
- テスト：`features/special-syntax/shared/special-syntax.test.ts`、`features/cm6-editor/boundary.test.ts`、`test/editor-cm6-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：右クリックからの実行、1 回の元に戻すで戻ること、Windows の JIS キーボードでの Ctrl+Shift+5（実機で操作する）
- 実機: 未確認（Windows の JIS キーボードでの Ctrl+Shift+5）

### SYN-06 半角化コマンド
- コマンド ID：`maginalia.authoring.toHalfWidth`（既定キーなし。選択範囲があるときだけ有効）。コンテキストメニュー（選択範囲）とパレット。
- 受け入れ条件：U+FF01〜FF5E を半角にし、`「」` を `[]` にする。`。` `、` 全角スペース、置き換え先の無い文字は変えない。1 回の元に戻すで戻る。
- 関連コード：`features/text-format/shared/toolbox.ts`（`toHalfWidthSelection`）、`features/special-syntax/shared/special-syntax.ts`（`toHalfWidth`）、`features/special-syntax/renderer/register.ts`（`planSpecialSyntaxEdit`）
- テスト：`features/special-syntax/shared/special-syntax.test.ts`、`features/special-syntax/register.test.ts`、`test/editor-cm6-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：1 回の元に戻すで戻ること、右クリックからの実行（実機で操作する）

### SYN-07 エディタでの表示
- CodeMirror のライブプレビューで、退避した段落を薄く、メモを淡い背景で、注の本文に点線、注の頭を「注／頭注／脚注」の小さな印、ルビをルビとして表示する。カーソルを置いた記法は元の記号に戻る。仕様は `specs/cm6-editor.md`（EDT-04）。
- 関連コード：`features/cm6-editor/renderer/live-preview.ts`（`buildSpecial`、`RubyWidget`、`NoteCallWidget`）
- テスト：`test/editor-cm6-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：メモの背景と注の本文の点線の見た目、カーソルを置いたルビ・退避・メモが元の記号に戻ること（アプリで目で見る）

### SYN-08 エディタで注の番号を見せる（#174）
- 受け入れ条件：`^[…]` は「注1」「頭注1」「脚注2」、`[^id]` は「注N」と出る。番号は文書の頭からの通しで、注・頭注・脚注をそれぞれ 1 から数える（置き場所が「ページの下」のときは、注と脚注で 1 つの通し）。PDF・印刷ビューの注番号と一致する。退避・メモの中と、本文のない `[^id]` は数えない。本文側のラベル `[^id]:` にも同じ番号を出す。本文が空なら「本文がまだありません」と出す。カーソルを置くと元の記号に戻る。
- 既知の制限：同期ブロックの中の注は数えない（組み込んで書き出すと番号がずれる）。`[^id]:` の本文の中に書いた `^[…]` には番号を出さない。
- 関連コード：`features/special-syntax/shared/numbered-notes.ts`（`numberNotes`）、`features/cm6-editor/renderer/live-preview.ts`（`buildNumberedNotes`）
- テスト：`features/special-syntax/shared/numbered-notes.test.ts`、`features/cm6-editor/renderer/live-preview.test.ts`、`test/notes-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：PDF・印刷ビューの注番号との一致（印刷ビューと並べて見る）

### SYN-09 注番号と本文欄（#174）
- コマンド ID：`maginalia.authoring.insertNumberedNote`（パレット、右クリック）。カーソル（選択の後ろ）に `[^N]` を入れ、次の見出しの手前（無ければ文書の終わり）に `[^N]: ` を作り、そこへカーソルを移す。N は今ある番号の次。1 回の元に戻すで両方戻る。コードや別の注の本文の中では何もせず理由を出す。
- 手で `[^1]` と打ったときは、`]` を打った時点で本文欄だけを足し、カーソルは動かさない。元に戻す 1 回で本文欄だけが消える。すでに本文があれば足さない。CodeMirror だけ。
- 書き出し前のチェックは、本文が空の注を警告する。
- 関連コード：`features/insertion-ui/renderer/register.ts`（`planNumberedNote`）、`features/special-syntax/shared/numbered-notes.ts`（`planNumberedNote`、`planTypedNoteBody`）、`features/cm6-editor/renderer/numbered-note-typing.ts`（`numberedNoteTyping`）、`features/preflight/shared/preflight.ts`（`parseNumberedNotes`）
- テスト：`features/special-syntax/shared/numbered-notes.test.ts`、`features/preflight/preflight.test.ts`、`test/notes-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：右クリックからの実行（アプリで操作する）

### SYN-10 `[^id]` の書き出し（#174）
- 受け入れ条件：PDF・プレビュー・印刷ビュー・DOCX で、本文のある `[^id]` は `^[…]` と同じ注になる（以前は PDF などに記号のまま出ていた）。引用の解決より先に参照の位置へ移すので、注の中の引用も読む順に数える。Markdown の書き出しは書いたまま残す。
- 記号のまま残すもの：本文の無い番号、角括弧の対応が崩れた本文、表の中の参照で本文に `|` があるもの、使われない本文。複数行・複数段落の本文は 1 行につなぐ。
- 関連コード：`features/special-syntax/shared/numbered-notes.ts`（`inlineNumberedNotes`）、`renderer/export-controller.ts`（`inlineNumberedNotes`）、`features/export-preview/shared/build-preview.ts`（`inlineNumberedNotes`）
- テスト：`features/special-syntax/shared/numbered-notes.test.ts`、`test/notes-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：DOCX で `[^id]` が注になること、注の中の引用が読む順に数えられること、Markdown の書き出しが書いたまま残ること（3 つの形式で書き出して比べる）

### SYN-11 傍点（#174）
- コマンド ID：`maginalia.authoring.toggleBouten`（選択があるとき。パレット、選択中の右クリック）。選んだ文字を `《《…》》` で囲み、もう一度で外す。一行の中だけ、中に《 》は書けない。
- 受け入れ条件：エディタ・プレビュー・PDF で傍点になる（横書きは黒丸、縦書きはゴマ）。DOCX は文字スタイル「Bouten」（Word の傍点「・」）。
- 関連コード：`features/special-syntax/shared/special-syntax.ts`（`toggleBouten`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`export-docx.ts`（`writeDocxWithPandoc`）、`features/special-syntax/renderer/register.ts`（`registerSpecialSyntax`）
- テスト：`features/special-syntax/shared/numbered-notes.test.ts`、`features/special-syntax/export.test.ts`、`export-docx.test.ts`（Pandoc がある PC だけ実行）、`features/cm6-editor/renderer/live-preview.test.ts`、`test/notes-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：エディタ・PDF・Word の傍点の見た目（目で見る）

### SYN-12 注の書式設定と、自動の「注」セクション（PO 2026-12-25）
- 設定（「注の書式設定」。2026-12-25 に「書き出し」から分けた）：`maginalia.export.note-placement`「注の置き場所」＝ 文書の最後にまとめる（既定）／セクションごとにまとめる／ページの下（脚注、以前の出方）。`maginalia.export.note-section-level`「まとめる見出しレベル」＝ 見出し1〜6ごと（既定は 2）。書き出しプリセットにも入る。古いプリセットには既定値を補う。
- 対象：`^[…]` と、本文のある `[^id]`。`^[_…]` と `^["…]` は場所を指定した注なので動かさない。
- 受け入れ条件：
  - PDF・プレビュー・印刷ビュー・DOCX で、本文には上付きの「注1」が残り、注の文は「注」の見出しの下に番号順に並ぶ。番号は、セクションごとでも通し。原稿と Markdown の書き出しは変えない。注が無ければ見出しも作らない。
  - 見出しの場所：参考文献（引用文献・文献一覧・References など）の見出しがあればその前、無ければ最後。
  - 見出しのレベル：文書の最後のときは参考文献と同じ。無ければ節と同じ（ほかの見出しより大きい最初の 1 つだけの見出しは題とみなす）。セクションごとのときは選んだレベルの 1 つ下。
  - セクションごとのとき、選んだレベルか、それより大きな見出しで区切る。
  - 「注」「註」「注釈」「Notes」などの見出しを自分で書いてあれば（「6. 注」「第四節　注」も可）、新しく作らず、その節の終わりに足す。
  - 表・リスト・引用・見出しの中の注と、注の中の注も集める。
- 関連コード：`features/special-syntax/shared/note-section.ts`（`collectNotes`、`fillNoteCalls`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`export-docx.ts`（`writeDocxWithPandoc`）、`export-presentation-settings.ts`（`notePlacement`、`noteSectionLevel`）
- テスト：`features/special-syntax/shared/note-section.test.ts`、`export-docx.test.ts`（Pandoc がある PC だけ実行）、`export-presentation-settings.test.ts`、`test/notes-smoke.mjs`（2027-01-01 PASS）、`test/special-syntax-pdf.cjs`（目視。今回は未実行）。NOT VERIFIED：書き出しプリセットに 2 項目が入って戻ること、Markdown の書き出しと原稿が変わらないこと（プリセットを保存・適用し、書き出して比べる）
- 既知の制限：DOCX の「注1」と一覧は Word の脚注機能ではなくただの文字（文字スタイル「Note Call」）なので、Word で注を足しても番号は振り直されない。番号から注の文へのリンクは付けない（付けると PDF の中に、書き出したパソコンの一時フォルダの場所が残るため）。

SYN-08〜12 の状態：実装済み。Windows 実機は NOT VERIFIED。

## 既知の制限・未決事項
- 補注は #120 どおり専用記号なし。
- 傍線 `++…++`、縦中横の自動化、長い注の独立ファイル化は #120 の「案」のまま（未実装）。
- IME オンで `[` が「になる問題（#120 未決）。0.2.5 では半角化コマンドが受け皿。0.2.8（#160）の挿入コマンドで手当てを検討する。
- 半角化の対象の細部（行頭の全角スペース、`，．`、『』、〜）は #120 の未決のまま（現在はどれも変えない）。
- Obsidian など他のエディタでの見え方：NOT VERIFIED（実機で確認する）。
- 旧来の Preview（Edit／Preview の Preview 側）は特殊記法を描かない（記号のまま）。0.2.6 で Live Preview を既定にするかの判断と合わせて扱う。
