# 執筆の記録（Writing Stats）

- 機能の略称：STA（要件 ID の接頭辞）
- 追加バージョン：v0.2.14
- 計画：Issue #76（文字数・作った原稿・書き出しの記録、カレンダーの濃淡、称号）。plan/31 の版の表には 0.2.9 以降の行が無い（0.2.8 の次は 0.3.0 のシェル刷新）。0.2.9〜0.2.14 は PO 方針「機能を先にそろえ、すべてパレットから実行できればよい」に沿って、コーディネーター指示で issue から選んだ仮の版番号。版の割り当ては PO 確認待ち。
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。UI/UX は機能が出揃ってから刷新する。
- 実装ブランチ：`claude/project-thread-lzbn5w`（PR #165）
- 2026-12-24 の拡張（PO「Claude のダッシュボードと Steam の実績を参考にもっとリッチに」）：STA-06〜STA-10。ブランチ `claude/project-thread-wr27s4`

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-STA-01 数え方 | 「書いた字数」は人が入力した量（貼り付けを含む）、「消した字数」は人が消した量。字は書記素（絵文字や結合文字は 1 字）で、改行は数えない。元に戻す・やり直す・アプリが挿入したもの（引用の挿入など）は数えない。日本語の変換は確定した文字だけを 1 回数える | 2026-12-07（エージェント案、要確認） |
| D-STA-02 保存先 | この PC のアプリの保存領域（localStorage、`maginalia.writingStats.v1`）。Project にも Shelf にも原稿にも書かない。バックアップの対象外 | 2026-12-07（エージェント案、要確認） |
| D-STA-03 対象のエディタ | CodeMirror で数える（Monaco は #72 で撤去） | 2026-12-07（エージェント案、要確認） |
| D-STA-04 濃淡の段階 | 1 日の書いた字数：なし／400 字未満／1,200 字未満／3,000 字未満／それ以上 | 2026-12-07（エージェント案、要確認） |
| D-STA-05 既定 | 記録はオン、称号は表示。どちらもパレットで切り替える | 2026-12-07（エージェント案、要確認） |
| D-STA-06 称号の日付 | 称号と得た日は、日ごとの記録から毎回計算する（別に保存しない）。前からの記録にも本当の日付が付く。記録を消すと称号もはじめからになる | 2026-12-24（エージェント案、要確認） |
| D-STA-07 貼り付け | 「書いた字数」には今までどおり含め、貼り付けた字数と大きさ（UTF-8、1 kB＝1,000 バイト）を別にも数える。1 日の称号と時間帯は、貼り付けを除いて数える。外からのドロップも貼り付けとして数える | 2026-12-24（#76 の追加要望） |
| D-STA-08 知らせ | 称号を得たとき、右下に 6 秒だけ出す。キーボードの入力先は奪わない。4 個以上同時なら 1 枚にまとめる。既定はオンで、止められる | 2026-12-24（エージェント案、要確認） |
| D-STA-09 出さないもの | 目標、催促、ほかの人との比較（Steam の取得率にあたるもの）、途切れたことの表示、有名作品との字数比べ（確かな字数の出典が無いため。原稿用紙の枚数だけ出す） | 2026-12-24（#76 の方針に沿う） |

## 要件

| 要件ID | 概要 |
| --- | --- |
| STA-01 | 日ごとの記録（ローカルの日付）：書いた字数・消した字数・作った Markdown の数・書き出した回数。CodeMirror の人の編集だけを数える（`cm6-surface.ts` の `onUserEdit`、エディタの切り替えをまたいで続く）。作った Markdown は Project の新規作成が成功したとき、書き出しは書き出しが成功したときに数える |
| STA-02 | 「執筆の記録を見る」（`maginalia.writingStats.open`）：今日・7 日間・30 日間・記録を始めてからの合計、続けて書いた日数、53 週のカレンダーの濃淡（D-STA-04）、称号と条件 |
| STA-03 | 称号 10 種（字数 4・原稿 2・書き出し 2・連続 2）。「執筆の記録の称号を表示・非表示」（`maginalia.writingStats.toggleTitles`） |
| STA-04 | 「執筆の記録をオン・オフ」（`maginalia.writingStats.toggle`）：オフの間は何も記録しない。「執筆の記録を消す…」（`maginalia.writingStats.clear`）は確認のうえ全部消す。保存は 2 秒ごとにまとめて書き、壊れた記録は別の鍵に退避してから新しく始める |
| STA-05 | 独立モジュール `features/writing-stats`（manifest・shared は純粋）。アプリ本体への追加は登録 1 行と、新規作成・書き出しの成功を知らせる 2 か所の包み。原稿には一切書かない |
| STA-06 | 記録の画面を 4 つのタブに分ける。概要（7 日間・30 日間・全期間の数字 8 枚と 53 週のカレンダー）、グラフ（日ごと／月ごと／3 年を超えたら年ごとの字数、時間帯ごとの字数）、表（今日・7 日間・30 日間・全体と、記録のある新しい日から 31 日分）、称号。オン・オフ・消去のボタンも画面の下にある |
| STA-07 | 貼り付けた字数・大きさ、時間帯ごとの字数を日ごとに記録する（D-STA-07）。記録の版は 1 のままで、前の版のアプリも読める（足した数字は無視され、その版で書くと消える） |
| STA-08 | 称号を 30 種にする（STA-03 の 10 種の id・名前・条件はそのまま）。銅・銀・金、条件、進み具合、得た日を出す。5 種は「かくれた称号」で、「条件を見る」で先に見られる。「称号を見る」（`maginalia.writingStats.openTitles`） |
| STA-09 | 称号を得たときの知らせ（D-STA-08）。「称号を得たときの知らせをオン・オフ」（`maginalia.writingStats.toggleNotices`）。称号を非表示にしている間は出さない |
| STA-10 | 得た称号を 1 つ選んで掲げる。記録の画面の上と、exo の「執筆の記録」パネルに出る |

## 確認

- 2026-12-24 の拡張：単体テスト `writing-stats.test.ts` と実 Electron スモーク 18/18 PASS（Linux）。natural の到達スモーク 22、ドックのスモーク 46 も PASS。Windows 実機は未確認（`docs/handoff/writing-stats-rich-human-notes.ipynb`）。

- 自動テスト：`src/features/writing-stats/writing-stats.test.ts`（16 件：字の数え方、日付、記録の往復と壊れた値、集計、連続日数、濃淡、称号、保存のまとめ書きと退避、オン・オフ）と cm6 の人の編集の判定。features・renderer の単体テスト 1526 件 PASS。
- 実 Electron スモーク `test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`）11/11 PASS（Linux、2026-12-07）：入力 5 字・Backspace 1 字（IME の変換は確定分だけ 1 回）、元に戻すは数えない、書き出しを数える、表示、オフの間は記録しない、再起動後も残る、消す、原稿は変わらない。
- Windows 実機と日本語 IME の実機：未確認（handoff-0.2.14 の実機ノート）。

## 既知の制限

- 記録はこの PC だけ。ほかの PC との合算や書き出しは無い。
- 「書いた字数」は入力した量なので、原稿に残っている字数とは違う（画面にも書いてある）。

## 対応
| ID | 関連コード | テスト |
| --- | --- | --- |
| STA-01 | `features/writing-stats/shared/stats.ts`（`recordEdit`、`countCharacters`、`localDay`、`recordCreated`、`recordExported`）；`features/cm6-editor/renderer/cm6-surface.ts`（`onUserEdit`）；`renderer/main.ts`（`fileCreated`、`exported`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：新規作成の成功を数えること（人の編集だけを数えることは smoke で PASS） |
| STA-02 | `features/writing-stats/manifest.ts`（`WRITING_STATS_COMMANDS`）；`features/writing-stats/renderer/stats-dialog.ts`（`openWritingStatsDialog`）；`features/writing-stats/shared/stats.ts`（`summarize`、`streak`、`longestStreak`、`heatLevel`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS） |
| STA-03 | `features/writing-stats/shared/achievements.ts`（`ACHIEVEMENTS`、`recordPanelRows`）；`features/writing-stats/manifest.ts`（`WRITING_STATS_COMMANDS`） | `features/writing-stats/writing-stats.test.ts` |
| STA-04 | `features/writing-stats/renderer/stats-store.ts`（`createWritingStatsStore`、`WRITING_STATS_KEY`）；`features/writing-stats/renderer/stats-dialog.ts`（`confirmClear`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：2 秒ごとに書くこと（消す前の確認は smoke で PASS） |
| STA-05 | `features/writing-stats/renderer/register.ts`（`registerWritingStats`）；`renderer/main.ts`（`registerWritingStats`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：モジュールの境界と追加の数（境界のテストが無い。`renderer/main.ts` を読む）（原稿に書かないことは smoke で PASS） |
| STA-06 | `features/writing-stats/renderer/stats-dialog.ts`（`openWritingStatsDialog`、`axisTop`）；`features/writing-stats/shared/stats.ts`（`buckets`、`hourTotals`） | `features/writing-stats/writing-stats.test.ts`（棒の区切り）；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：4 つのタブの中身と表の 31 日分（アプリで開いて見る） |
| STA-07 | `features/writing-stats/shared/stats.ts`（`recordEdit`、`byHand`、`hourTotals`、`parseWritingStats`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：外からのドロップを貼り付けに数えること（アプリで操作する） |
| STA-08 | `features/writing-stats/shared/achievements.ts`（`ACHIEVEMENTS`、`evaluateAchievements`）；`features/writing-stats/manifest.ts`（`WRITING_STATS_COMMANDS`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：称号が 30 種、かくれた称号が 5 種であること（数を調べるテストは無い。称号の画面を開いて数える） |
| STA-09 | `features/writing-stats/renderer/title-notice.ts`（`createTitleNotices`）；`features/writing-stats/renderer/stats-store.ts`（`createWritingStatsStore`） | `features/writing-stats/writing-stats.test.ts`（確定の知らせは 1 回）；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：右下の 6 秒の知らせ、4 個以上のまとめ、非表示の間は出さないこと（アプリで称号を得て確かめる） |
| STA-10 | `features/writing-stats/shared/achievements.ts`（`displayedTitle`、`recordPanelRows`） | `features/writing-stats/writing-stats.test.ts`；`test/writing-stats-smoke.mjs`（`npm run smoke:writing-stats`。2027-01-01 PASS）。NOT VERIFIED：exo の「執筆の記録」パネルの表示（アプリで開いて見る） |
