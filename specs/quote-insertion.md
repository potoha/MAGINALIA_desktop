# 引用の挿入：文中の引用と、引用の一部（最低限の UI）

- 機能の略称：QIN（要件 ID の接頭辞）
- 追加バージョン：v0.2.7
- 計画：MAGINALIA_IDE `plan/31` の 0.2.7（#126。2026-12-07 PO 決定：UI は最低限にしてコマンドとして入れ、完成版は 0.2.8 = #160）。Issue #126（親 #123）。
- 実装ブランチ：`claude/project-thread-yczwtl`（0.2.6 の上に積む）
- 設計記録：`docs/decisions/0002-quotation-resolution-boundary.md` の「0.2.7 amendment: QuoteRef v2」

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-QIN-01 印の形式 | 段落の引用を丸ごと入れるときは従来の v1 の印のまま。文中の引用か一部の引用のときだけ v2 の印 `<!-- maginalia:quote-ref v2 {"quoteId":…,"mode":"normal","display":"inline","excerpt":{…}} -->`。古い版は v2 を読めないが「未解決」と出すだけで、誤った引用文は出さない | 2026-12-07（エージェント案、要確認） |
| D-QIN-02 一部の持ち方 | 引用文の UTF-16 の範囲（複数、重ならず、つながらない）と、（前略）（後略）の有無と、挿入したときの引用文の指紋（文字数と FNV-1a）。原稿には引用文を書き写さない。本棚の引用文が後で変わったら「引用元の文が変わった」として未解決にし、推測で範囲を当てはめない | 2026-12-07（エージェント案、要確認） |
| D-QIN-03 表記 | 範囲の間は「（中略）」、頭と末は「（前略）」「（後略）」（全角かっこ）。（前略）（後略）は最初・最後の範囲が引用文の端でないときに自動で付き、ダイアログで外せる | 2026-12-07（エージェント案、要確認） |
| D-QIN-04 文中の引用の見た目 | 本文の中で「引用文」（著者『書名』、p.）。書き出しも同じ 1 行。段落の引用は従来どおり引用ブロックと出典の段落 | 2026-12-07（エージェント案、要確認） |
| D-QIN-06 長さによる自動切り替え（0.2.9） | 「文中に」（`insertSelectedInline`）で、読者に見える引用文（中略などを含む）が 100 字（コードポイント）を超えるときは段落の引用として入れ、理由を短い通知で出す。一部の挿入のダイアログと「切り替え」は書き手の明示の選択なのでそのまま従う。100 字は仮の値（設定にするかは UI 刷新のとき） | 2026-12-07（エージェント案、要確認） |
| D-QIN-05 改変（〔ママ〕・傍点は引用者など） | 0.2.7 では扱わない。0.2.8（#160）の挿入 UI と合わせて設計する | 2026-12-07（範囲外） |

## 要件

### QIN-01 QuoteRef v2
- 受け入れ条件：v2 の印は `display`（`inline` のみ）と `excerpt` の少なくとも一方を持つ。v1 で表せる値を v2 で書いた印、知らない項目、壊れた範囲、`display: "block"` の明示は読まない（未解決のまま原稿は変えない）。印には引用文・書名・著者を入れない。`-->` を作る文字は逃がす。
- 関連コード：`packages/writing-core/src/index.ts`（`serializeQuoteRef`、`parseQuoteRef`、`needsV2`、`escapeQuoteRefJson`）
- テスト：`packages/writing-core/src/quote-ref-v2.test.ts`、`renderer/export-renderer.test.ts`

### QIN-02 一部の引用の文
- 受け入れ条件：範囲の文を「（中略）」でつなぎ、（前略）（後略）を付ける。重なる・つながる範囲は 1 つにまとめる（隠れた中略を作らない）。指紋が合わなければ、プレビュー・CodeMirror・書き出しのどれでも未解決（`excerpt-stale`）になり、書き出しは止まる。
- 関連コード：`packages/writing-core/src/index.ts`（`createQuoteExcerpt`、`quoteTextFor`、`quoteBasis`）、`shelf-resolution.ts`（`resolveShelfQuoteRefs`）、`reviewer-resolution.ts`（`createReviewerResolutionAdapter`）、`renderer/markdown-renderer.ts`（`createPreviewQuoteMap`）、`features/cm6-editor/renderer/live-preview.ts`（`QuoteWidget`）、`renderer/export-renderer.ts`（`renderResolvedMarkdown`）
- テスト：`packages/writing-core/src/quote-ref-v2.test.ts`、`features/quote-insertion/quote-insertion.test.ts`、`shelf-resolution.test.ts`、`reviewer-resolution.test.ts`、`features/cm6-editor/renderer/live-preview.test.ts`、`renderer/export-renderer.test.ts`、`test/quote-insertion-smoke.mjs`。NOT VERIFIED：実アプリでの表示（スモークは `playwright-core` が無く未実行）

### QIN-03 文中に挿入と、文中／段落の切り替え
- 受け入れ条件：コマンド `maginalia.quote.insertSelectedInline`（本棚の行の「文中に」）は、カーソルの位置に段落を分けずに印を入れる。`maginalia.quote.toggleDisplay`（パレットと引用の右クリック）は、段落にするときは印の前後を空行で区切り、文中にするときは印だけを書き換える。どちらも 1 回の元に戻すで戻る。
- 関連コード：`features/quote-insertion/renderer/register.ts`（`registerQuoteInsertion`）、`features/quote-insertion/shared/plan.ts`（`planToggleDisplay`、`planReplaceQuoteRef`）、`features/quote-insertion/manifest.ts`（`QUOTE_INSERTION_COMMANDS`、`QUOTE_INSERTION_MENU`）、`packages/writing-core/src/index.ts`（`insertQuoteRef`）
- テスト：`packages/writing-core/src/quote-ref-v2.test.ts`、`features/quote-insertion/quote-insertion.test.ts`、`features/quote-insertion/quote-insertion-commands.test.ts`、`test/quote-insertion-smoke.mjs`。NOT VERIFIED：実アプリでの元に戻す 1 回と右クリックメニュー（スモークは `playwright-core` が無く未実行。`smoke:quote-insertion` で確かめる）

### QIN-04 文中の引用の表示と書き出し
- 受け入れ条件：Preview は段落の中に「…」（出典）を出す（縦書きでも本文と一緒に流れる）。CodeMirror の部品は文中の見た目（点線の下線）。書き出しは「…」（出典）を 1 行で。
- 関連コード：`renderer/markdown-renderer.ts`（`createPreviewQuoteMap`）、`renderer/export-renderer.ts`（`renderResolvedQuote`）、`features/cm6-editor/renderer/live-preview.ts`（`quoteDisplay`、`QuoteWidget`）、`features/cm6-editor/renderer/cm6-editor.css`
- テスト：`features/quote-insertion/quote-insertion.test.ts`、`features/cm6-editor/renderer/live-preview.test.ts`、`renderer/export-renderer.test.ts`、`test/quote-insertion-smoke.mjs`。NOT VERIFIED：縦書きの Preview で本文と一緒に流れること（目で確かめる）と、実アプリでの表示（スモークは未実行）

### QIN-05 一部を挿入（最低限のダイアログ）
- 受け入れ条件：コマンド `maginalia.quote.insertSelectedPart`（本棚の行の「一部…」）が小さなダイアログを開く。引用文は読み取り専用の欄に出し、マウスか Shift＋矢印で選んで「選んだ範囲を加える」。範囲はいくつでも加えられ、一覧から外せる。（前略）（後略）のチェック、段落／文中の選択、挿入される文の見本を出す。Ctrl+Enter で挿入、Escape・キャンセルでは何も入れない。閉じたらエディタにフォーカスを戻す。
- 関連コード：`features/quote-insertion/renderer/part-dialog.ts`（`openPartDialog`）、`features/quote-insertion/renderer/register.ts`（`registerQuoteInsertion`）
- テスト：`features/quote-insertion/quote-insertion-commands.test.ts`、`test/quote-insertion-smoke.mjs`。NOT VERIFIED：日本語 IME とキーボードだけでの操作、マウスと Shift＋矢印での選択（Windows 実機で確認）

### QIN-06 独立モジュール
- 受け入れ条件：`features/quote-insertion/`。Electron・Node を読み込まない。shared は DOM・エディタに依存しない。`renderer/main.ts` は登録の呼び出し 1 つと、本棚の行のボタン 2 つ（同じコマンドを呼ぶだけ）。挿入は ShelfController → WritingController（captured target、stale protection、元に戻す 1 回）を通る。
- 関連コード：`features/quote-insertion/renderer/register.ts`（`registerQuoteInsertion`）、`renderer/main.ts`（`registerQuoteInsertion`）、`renderer/shelf-controller.ts`（`insertResult`）、`renderer/controller.ts`（`insertQuoteRef`）
- テスト：`features/quote-insertion/quote-insertion.test.ts`、`features/quote-insertion/quote-insertion-commands.test.ts`、`renderer/shelf-controller.test.ts`。NOT VERIFIED：実アプリでの元に戻す 1 回（`smoke:quote-insertion` で確かめる）。NOT VERIFIED：`renderer/main.ts` の追加が登録の呼び出し 1 つとボタン 2 つだけであることは満たしていない（findings に記載）

### QIN-07 長さによる文中→段落の自動切り替え（0.2.9）
- 受け入れ条件：D-QIN-06 のとおり。長い引用を「文中に」で入れると v1 の段落の印が空行で区切られて入り、`role="status"` の通知に字数と上限が出る。その後「切り替え」で文中にすることはできる。書き出し前のチェックは、解決できた文中の引用が上限を超えると「確認」として出す（PRE-07）。
- 関連コード：`features/quote-insertion/shared/plan.ts`（`isTooLongForInline`、`displayedQuoteLength`、`INLINE_QUOTE_LIMIT`）、`features/quote-insertion/renderer/register.ts`（`showQuoteInsertionNotice`）、`features/preflight/shared/preflight.ts`（`collectPreflightIssues`）
- テスト：`features/quote-insertion/quote-insertion.test.ts`、`features/quote-insertion/quote-insertion-commands.test.ts`、`features/preflight/preflight.test.ts`、`test/quote-length-smoke.mjs`（6/6）。NOT VERIFIED：実アプリでの通知と書き出し前のチェック（今回はスモーク未実行）

### QIN-08 原稿の引用から一部を切り出す（0.2.14 追加、PO 依頼 2026-12-07「長い引用から任意の部分を切り出す機能」）
- 受け入れ条件：コマンド `maginalia.quote.excerptAtCursor`「この引用から一部を切り出す…」（パレット、引用の右クリック。`editor.hasQuoteRef` のとき）。カーソルのある引用の印から、Preview・書き出しと同じ解決で本棚の引用文の全文を読み、QIN-05 のダイアログ（見出し「引用から一部を切り出す」、ボタン「切り出す」「全文に戻す」）を開く。前に切り出した範囲・（前略）（後略）・段落／文中はそのまま入った状態で開く。本棚の引用文が変わって範囲が使えないときは、その旨を出して空から選ばせる（推測で当てはめない、D-QIN-02）。「切り出す」で印をその場で v2 の一部の印に、「全文に戻す」で段落なら v1 の印に書き換える。元に戻す 1 回で戻る。ダイアログを開いている間に原稿が変わったら書き換えない。Escape・キャンセルは何も変えない。本棚の引用文は変えず、原稿に引用文を書き写さない。
- 関連コード：`features/quote-insertion/renderer/register.ts`（`registerQuoteInsertion`）、`features/quote-insertion/renderer/part-dialog.ts`（`openPartDialog`）、`features/quote-insertion/shared/plan.ts`（`findQuoteRefAt`、`planReplaceQuoteRef`、`excerptedQuoteRef`、`initialRanges`）、`renderer/main.ts`（`resolveQuote`）
- テスト：`features/quote-insertion/quote-insertion.test.ts`、`features/quote-insertion/quote-insertion-commands.test.ts`、`test/quote-excerpt-smoke.mjs`（12/12）。NOT VERIFIED：実アプリでの元に戻す 1 回と、本棚からの全文の読み込み（今回はスモーク未実行）

## 既知の制限
- D042・plan/24 §7（構造化引用の挿入で Project-local の Quote/Citation オブジェクトを作る・再利用する）は、0.2.7 以前からの挿入経路と同じく未実装。一部の情報を将来そのオブジェクトに移すかは ADR で決める（plan/24 §15）。正本（plan/24・ADR 0014・D035/D036/D042/D062）に v2 の印と衝突する記述は無い（2026-12-07 確認）。
- 改変（D-QIN-05）、孫引き、詩歌、ID 参照の表記補完など #123 の他の項目は範囲外（長さによる切り替えは 0.2.9 の QIN-07）。
- 部分挿入・切り出しの元は本棚の引用だけ。切り出した部分を本棚の新しい引用として保存すること（元の引用とのつながり付き）はデータの形が変わるため ADR が要り、扱わない。Project の Markdown を元にする部分挿入（#71）は扱わない。
- 挿入 UI の完成版（リボン相当・コンテキストメニュー・パレットの整理、Figma 設計）は 0.2.8（#160）。今の UI は本棚の行のボタン 2 つとパレットのコマンドだけ。
- 実機（Windows、日本語 IME）は NOT VERIFIED。
