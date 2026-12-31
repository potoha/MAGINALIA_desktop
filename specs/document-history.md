# 文書の前の状態（Document History）

- 機能の略称：DHI（要件 ID の接頭辞）
- 追加：2026-12-25（PO 依頼「ローカルの履歴保持機能を実装してください」）
- 計画：Issue #74（枝を失わない、閉じても残る取り消し・やり直し）と、Issue #64 の層 2（約 3 分ごとの自動の記録）。どちらも Git を使わない。保持量 約 200 MB と「履歴ツリーのパネルは置かない」は PO 決定（2026-12-18）。GitHub への接続・認証・送信は含まない
- 状態：Linux の Electron スモークで確認。Windows 実機は未確認

## 決定事項

上の PO 決定のほかは、すべてエージェント案（2026-12-25）で、PO の確認待ち。

| 項目 | 決定 |
| --- | --- |
| D-DHI-01 置き場所 | この PC のアプリの保存領域（`<userData>/document-history/`）に、gzip で縮めた普通のファイルとして置く。Project には何も書かない（`.git` を作らない。同期フォルダや書き出しにも入らない）。ほかの PC には移らない |
| D-DHI-02 対象 | アプリで開いて保存した Markdown すべて。Project に入っていないファイルも含む。画像や設定は対象外 |
| D-DHI-03 残すとき | 保存のたびに、**これから置きかえられる状態**を見て、次のどれかなら残す。①まだ何も残っていない ②最後に残してから約 3 分たった ③その状態で 3 分以上置かれていた（前回の終わりの状態）④1 回の保存で続けて 200 字以上が消える。ほかに、ほかのアプリがファイルを変えていたとき、戻す直前、アプリの終了時 |
| D-DHI-04 まとめ方 | 1 日以内は全部。30 日までは 1 時間ごとに最後の 1 つ（「大きく消す前」などの印の付いたものは全部）。それより前は 1 日ごとに最後の 1 つ |
| D-DHI-05 上限 | 全文書の合計で 200 MB（縮めた後の大きさ、#74 の目安）。超えたら古いものから消す。各文書の新しい 10 個は後回しにし、最後の 1 個は消さない。決まりは画面に書く |
| D-DHI-06 画面 | 「この文書の前の状態を見る…」の 1 機能だけ。時刻の一覧、その時点の本文（今の文書に無い行に色）、「この状態に戻す」。履歴ツリーは 2026-12-26 の依頼で別に置いた（DHI-11）。差分の詳しい表示・手動の記録・名前付け・間隔の設定は置かない |
| D-DHI-07 #162 との関係 | 自動の記録はこの機能だけにする（PO 決定 2026-12-27）。#162 からは GitHub へのバックアップだけを入れる |

| D-DHI-08 取り消しの手順 | 文書ごとに 2,000 手順まで（エディタの既定は 100）。書いている間は 20 秒ごと、タブを離れるとき、アプリの終了時に書き出す。30 日書いていない文書の手順は消す（前の状態は残る）。#74 の「最大 5 セッション」「20 作業で枝を整理」は使わず、手順の数と日数だけで決める |
| D-DHI-09 枝 | 取り消してから別のことを書くと、やり直しの手順はエディタから消える。その枝の**先端の本文**を「取り消して書き直す前」として一覧に残す。枝の途中の 1 手順ずつは残さない（#74 の「古い枝は最新のみ保持」を、はじめから当てはめた形）。20 字未満の枝は打ち間違いの直しとみなして残さない |

### 履歴ツリー（PO 依頼 2026-12-26。D-DHI-06 の「ツリーは置かない」はここで取り消し）

PO の依頼は「ツリーの見た目で、左右ペインに配置できるタブ。分岐は▼で折りたたまれる」。下の決め方はエージェント案で、PO の確認待ち。

| 項目 | 決定 |
| --- | --- |
| D-DHI-10 1 手 | エディタの取り消し 1 回分を 1 手とする。各手は前の手からの差分だけを持つ。取り消し・やり直しはツリーの中の移動で、手は増えない |
| D-DHI-11 並べ方 | 新しい手が上。今の状態につながる流れをまっすぐ並べ、ほかの分岐は「▶ 別の分岐（n 手）」にたたむ。一度に 200 行まで |
| D-DHI-12 押したとき | 原稿がその状態になる（1 回の編集なので Ctrl+Z で戻る）。ツリーは、その手へ移るだけで手は増えない |
| D-DHI-13 残す量 | 文書ごとに 3,000 手・差分 400 万字まで。超えたら古い分岐の端から消し、次に流れのはじめを消す。ツリー全体は 200 MB の半分まで |

## 要件

| 要件ID | 概要 |
| --- | --- |
| DHI-01 | D-DHI-03 のとおり残す。新しい内容を書き込む前に残す。同じ内容を続けて残さない。時刻は、その状態が保存された時刻 |
| DHI-02 | 残せないとき（ディスクの空きが無いなど）も原稿の保存は続ける。返事が 2 秒無ければ待たない。残せなかったことは一覧の画面に出す |
| DHI-03 | 「この文書の前の状態を見る…」（`maginalia.documentHistory.open`）。natural では「ファイル」メニューと「保存した版」パネル、ほかの画面では機能の一覧から届く |
| DHI-04 | 戻す前に今の状態を保存して残す。どちらかができなければ戻さない。戻すのは 1 回の編集なので取り消し（Ctrl+Z）で元に戻り、アプリを閉じたあとも「前の状態に戻す前」から元に戻せる |
| DHI-05 | D-DHI-04・05 のとおり整理する。起動して最初に残したときと、その後 1 時間ごと。原稿の保存は整理を待たない |
| DHI-06 | アプリの中でファイルやフォルダの名前・場所を変えると、履歴も付いていく。アプリの外で Project のフォルダごと動かしたときは、Project の ID と中での場所で見つけ直す。Project を複製したときは、複製のほうは新しく始まる |
| DHI-07 | 描画側に渡るのは、時刻・字数・理由・本文だけ。パスは渡さない。描画側ができるのは、枝の先端を足すことと、開いている文書の取り消しの手順を置きかえることだけで、残した状態を書きかえたり消したりはできない |
| DHI-08 | 取り消し・やり直しは文書ごと。タブを切り替えても、アプリを閉じて開き直しても続けられる（以前は、タブを切り替えるだけで消えていた）。ほかの文書の手順が混ざらない |
| DHI-09 | 手順を残したあとでファイルが変わっていたとき（ほかのアプリ、急な終了）は、画面の本文はファイルのとおりにし、その差を 1 手順として足す。手順が読めないときは、手順なしで開く |
| DHI-10 | 取り消してから書き直しても、前の枝の先端に「前の状態」の一覧から戻れる（D-DHI-09） |
| DHI-11 | natural のパネル「履歴ツリー」に、編集中の文書の手を分岐つきで並べ、▼で分岐を開閉し、押した状態へ移れる（D-DHI-10〜12）。左右と下のペイン、浮き窓に置ける |
| DHI-12 | ツリーはアプリを閉じても残り、外で変わった分は 1 手として足す。名前の変更に付いていく（D-DHI-13） |

## 限界

- アプリの外でファイルの名前だけを変えると、履歴は付いていかない（前の名前のまま残る）。
- 消した文書の履歴も上限まで残る。画面からは消せない。残したくないときは `document-history` フォルダを消す。
- UTF-8 でないファイルは想定していない（原稿の保存と同じ）。

## 確認

- 単体：`apps/desktop/src/features/document-history/*.test.ts`
- 実 Electron：`apps/desktop/test/document-history-smoke.mjs`、`apps/desktop/test/history-tree-smoke.mjs`

## 対応

| ID | 関連コード | テスト |
| --- | --- | --- |
| DHI-01 | `features/document-history/shared/policy.ts`（`reasonToKeep`）、`features/document-history/main/document-history.ts`（`beforeSave`、`replacedOutside`、`keepBeforeRestore`、`flush`）、`features/document-history/main/history-store.ts`（`keep`） | `features/document-history/document-history.test.ts` |
| DHI-02 | `features/document-history/main/document-history.ts`（`SAVE_WAIT_MS`、`bounded`、`failing`）、`features/document-history/renderer/history-dialog.ts`（`openHistoryDialog`） | `features/document-history/document-history.test.ts`。NOT VERIFIED：一覧の画面に警告の文が出ること（実機で、履歴の保存を失敗させて一覧を開く） |
| DHI-03 | `features/document-history/manifest.ts`（`DOCUMENT_HISTORY_COMMAND_ID`）、`features/document-history/renderer/register.ts`（`registerDocumentHistory`）、`renderer/exo-ui-state.ts`（`panelContent`） | `renderer/exo-natural-access-map.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：natural 以外の画面の機能の一覧から開くこと（ほかの画面に替えて一覧から選ぶ） |
| DHI-04 | `features/document-history/renderer/register.ts`（`registerDocumentHistory`）、`features/document-history/main/document-history.ts`（`keepBeforeRestore`） | `features/document-history/register.test.ts`、`features/document-history/document-history.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：戻したあと取り消し（Ctrl+Z）で実際に元に戻ること、閉じたあとも戻せること（実行していないスモークだけが確かめる。`playwright-core` が無い） |
| DHI-05 | `features/document-history/shared/policy.ts`（`statesToThin`、`statesOverLimit`、`TOTAL_LIMIT_BYTES`）、`features/document-history/main/history-store.ts`（`sweep`、`SWEEP_INTERVAL_MS`）、`features/document-history/renderer/history-dialog.ts`（`openHistoryDialog`） | `features/document-history/document-history.test.ts` |
| DHI-06 | `features/document-history/main/history-store.ts`（`moved`、`adoptMoved`）、`features/document-history/main/document-home.ts`（`findDocumentHome`）、`main.ts`（`documentHistory`） | `features/document-history/document-history.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：アプリの中の名前の変更が `main.ts` の結線を通って履歴に届くこと（実行していないスモークだけが確かめる。`playwright-core` が無い） |
| DHI-07 | `features/document-history/shared/ipc-contract.ts`（`DocumentHistoryEntry`）、`features/document-history/shared/preload-api.ts`（`createDocumentHistoryPreloadApi`）、`features/document-history/main/document-history-main.ts`（`createDocumentHistoryHandlers`） | `features/document-history/document-history.test.ts`。NOT VERIFIED：描画側ができることが要件の 2 つだけであることは満たしていない（実装はほかの操作もできる。findings に記載） |
| DHI-08 | `features/document-history/renderer/undo-keeper.ts`（`createUndoKeeper`）、`features/cm6-editor/renderer/cm6-surface.ts`（`takeUndo`、`restoreUndo`） | `features/document-history/undo-keeper.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：実際のエディタでの `takeUndo`・`restoreUndo`（単体テストは偽のエディタ。実行していないスモークだけが確かめる） |
| DHI-09 | `features/cm6-editor/renderer/cm6-surface.ts`（`restoreUndo`）、`features/document-history/shared/undo-snapshot.ts`（`parseUndo`） | `features/document-history/undo-keeper.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：外で変わった分が 1 手順になること（`test/document-history-smoke.mjs` だけが確かめる。2026-12-31 は playwright-core が無く未実行） |
| DHI-10 | `features/document-history/renderer/undo-keeper.ts`（`recordBranch`、`BRANCH_CHARACTERS`）、`features/cm6-editor/renderer/cm6-surface.ts`（`noticeBranch`） | `features/document-history/undo-keeper.test.ts`、`test/document-history-smoke.mjs`。NOT VERIFIED：実際のエディタが分岐を知らせること（実行していないスモークだけが確かめる） |
| DHI-11 | `features/document-history/renderer/tree-keeper.ts`（`createTreeKeeper`）、`features/document-history/shared/history-rows.ts`（`treeRows`）、`renderer/exo-ui-state.ts`（`panelContent`） | `features/document-history/history-tree.test.ts`、`test/history-tree-smoke.mjs`。NOT VERIFIED：左右と下のペイン・浮き窓への配置（natural で「履歴ツリー」を各ペインと浮き窓に動かす） |
| DHI-12 | `features/document-history/shared/history-tree.ts`（`serializeTree`、`parseTree`、`pruneTree`）、`features/document-history/renderer/tree-keeper.ts`（`joinedWith`）、`features/document-history/main/history-store.ts`（`moved`、`sweep`） | `features/document-history/history-tree.test.ts`、`features/document-history/document-history.test.ts`、`test/history-tree-smoke.mjs` |
