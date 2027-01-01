# 表記の自動補完（citation-notation）

- 機能の略称：CNT（要件 ID の接頭辞）
- 追加バージョン：v0.2.16
- 計画：Issue #123 §4「ID 参照による表記補完」（解決層は #121）。MAGINALIA_IDE `plan/31` は #123 の残りを 0.3 以降としていたが、2026-12-08 の PO 指示「自動補完だけやって」で前倒し（孫引き・詩歌は MOD で対応するため延期）。
- 実装ブランチ：`claude/project-thread-beuaf5`（PR #167 で dev0.2.x にマージ、10a1903）。D-CNT-06 の変更は同じブランチ名で dev0.2.x から作り直した。
- 実機：2026-12-08 PO の Windows 実機ノート（ビルド 10a1903）で自動 18 項目と手確認 h1〜h4 PASS（h5 設定の見やすさは未判定、コメントが D-CNT-06）。D-CNT-06 の変更後の実機は未確認。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-CNT-01 既定の表記 | 著者年方式（#123 の例「著者名(YYYY)」に合わせる） | 2026-12-08（PO 実機ノートで承認） |
| D-CNT-02 完全な形 | 著者『題』出版社、年、p.N（参考文献の一覧と同じ並び。無い項目は飛ばす）。0.2.15 までの「著者『題』、p.N」に出版社と年が加わる | 2026-12-08（PO 実機ノートで承認） |
| D-CNT-03 「同上」の範囲 | （前掲方式のみ、D-CNT-06）直前の引用が同じ出典のときだけ。見出し（# 〜 ######）をまたいだら「同上」にせず短い形に戻す | 2026-12-08（PO 実機ノートで承認） |
| D-CNT-04 同じ著者・同じ年 | 著者年方式で、短い形が同じになる別の出典を 2020a・2020b と出てきた順に分ける | 2026-12-08（PO 実機ノートで承認） |
| D-CNT-06 著者年方式と「同上」 | 著者年方式では「同上」を使わず、続けて同じ出典を引いても「（著者 2020、p.N）」で示す。「同上」は前掲方式だけ（PO 2026-12-08 の実機ノートのコメント「同上ではなく 山田(2015)p13 のように」。括弧の付け方はエージェントが既存の短い形にそろえた） | 2026-12-10 |
| D-CNT-05 範囲外 | 孫引き（所引）・詩歌の行構造（PO 2026-12-08：MOD で対応、延期）。脚注方式・番号方式（注番号を振る）、CSL などの書式エンジン、Preview での短縮表示 | 2026-12-08 |

## 要件

### CNT-01 書き出しのたびに表記を決め直す
- 受け入れ条件：原稿の QuoteRef（ID）は変えず、書き出し（Markdown・PDF・Word）のときに、同期ブロックを展開し退避を除いた本文を先頭から読み、引用ごとに出典の表記を決める。原稿・本棚・参考文献の一覧は変えない。
- 関連コード：`renderer/export-controller.ts`（`ExportController`）、`renderer/export-renderer.ts`（`renderResolvedMarkdown`、`citationOccurrenceOf`）、`features/special-syntax/shared/special-syntax.ts`（`stripRetreatForExport`）、`features/citation-notation/shared/notation.ts`（`planCitationNotations`）
- テスト：`features/citation-notation/citation-notation.test.ts`、`renderer/export-controller.test.ts`、`test/citation-notation-smoke.mjs`（`npm run smoke:citation-notation`）、`test/export-smoke.mjs`。NOT VERIFIED：本棚のファイルが書き出しで変わらないこと（書き出しの前後で本棚のフォルダを比べる）。実アプリでの PDF と Word の書き出し（`citation-notation-smoke` は Markdown の書き出しだけを確かめる。`citation-notation-smoke` と `export-smoke` は 2027-01-01 に PASS）

### CNT-02 初出は完全な形、2 回目からは短い形（著者年方式）
- 受け入れ条件：ある出典が最初に出たときは D-CNT-02 の完全な形。2 回目以降は「（著者 2020、p.N）」。著者が 2 人以上なら「一人目ほか」。年が無ければ「（著者『題』、p.N）」、著者が無ければ「『題』」。D-CNT-04 の a・b。
- 関連コード：`features/citation-notation/shared/notation.ts`（`planCitationNotations`、`fullCitation`、`shortAuthorDate`、`yearLabels`）
- テスト：`features/citation-notation/citation-notation.test.ts`、`test/citation-notation-smoke.mjs`。NOT VERIFIED：実アプリでの PDF と Word の書き出し（Markdown の書き出しは 2027-01-01 の smoke で PASS）

### CNT-03 前掲方式
- 受け入れ条件：2 回目以降を「（著者、前掲書、p.N）」にする。著者が無ければ「（『題』、前掲、p.N）」。
- 関連コード：`features/citation-notation/shared/notation.ts`（`shortIbid`、`planCitationNotations`）
- テスト：`features/citation-notation/citation-notation.test.ts`、`test/citation-notation-smoke.mjs`。NOT VERIFIED：実アプリでの PDF と Word の書き出し（Markdown の書き出しは 2027-01-01 の smoke で PASS）

### CNT-04 同上（前掲方式）
- 受け入れ条件：前掲方式で、直前の引用と同じ出典なら「（同上、p.N）」、ページも同じなら「（同上）」。D-CNT-03 のとおり見出しをまたいだら使わない。コードブロックの中の「#」は見出しとみなさない。著者年方式では「同上」を使わず短い形にする（D-CNT-06）。
- 関連コード：`features/citation-notation/shared/notation.ts`（`planCitationNotations`、`headingBetween`）、`renderer/export-renderer.ts`（`markdownHeadingOffsets`）
- テスト：`features/citation-notation/citation-notation.test.ts`、`test/citation-notation-smoke.mjs`。NOT VERIFIED：実アプリでの PDF と Word の書き出し（Markdown の書き出しは 2027-01-01 の smoke で PASS）

### CNT-05 並べ替えに追従する
- 受け入れ条件：章（見出し）や段落を並べ替えて書き出すと、並べ替えた後の順で初出・短い形・同上が付け直される。
- 関連コード：`features/citation-notation/shared/notation.ts`（`planCitationNotations`）、`renderer/export-renderer.ts`（`replaceResolvedQuoteMarkers`）
- テスト：`features/citation-notation/citation-notation.test.ts`（章を入れ替えた本文で確認）、`test/citation-notation-smoke.mjs`。NOT VERIFIED：実アプリで並べ替えてからの PDF と Word の書き出し（Markdown の書き出しは 2027-01-01 の smoke で PASS）

### CNT-06 設定
- 受け入れ条件：設定パネルの「書き出し」に「引用の出典の表記」（著者年方式・前掲方式・毎回完全な形）。設定 ID `maginalia.export.citation-notation`。書き出しプリセットにも保存される。0.2.15 以前に保存した設定はそのまま読め、既定（D-CNT-01）になる。知らない値は拒む。
- 関連コード：`renderer/export-settings-registration.ts`（`EXPORT_SETTING_IDS`、`registerExportPresentationSettings`）、`export-presentation-settings.ts`（`createExportPresentationSettings`、`isExportPresentationSettings`）、`features/export-presets/renderer/export-settings-port.ts`（`createRegistryExportSettingsPort`）、`features/settings-panel/renderer/panel/view-model.ts`（`VALUE_LABELS`）
- テスト：`features/citation-notation/citation-notation.test.ts`、`renderer/export-settings-registration.test.ts`、`features/export-presets/renderer/export-presets-service.test.ts`、`export-presentation-settings.test.ts`、`test/citation-notation-smoke.mjs`。NOT VERIFIED：設定パネルの画面の見え方（目で確かめる）（smoke は 2027-01-01 に PASS）
