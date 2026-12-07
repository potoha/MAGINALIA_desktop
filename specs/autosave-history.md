# 細かい履歴（ローカルの自動チェックポイント）

- 機能の略称：AUTOSAVE（要件 ID の接頭辞 AH）
- 追加：#64 層2（2026-11-15 の二層構成の設計メモ）。PO 決定 2026-12-07：Workdesk・書架のバックアップの次に実装、UI は最低限でコマンドパレットから使えればよい。
- 状態：**下書き**。コンテナの実 Electron で確認済み、Windows 実機は未確認。

## 実装方針
- 保存した作業ツリーを、約3分ごとにローカル専用の ref `refs/maginalia/autosave` にコミットする（`createAutosaveCheckpoint`、`apps/desktop/src/repository-local-history.ts`）。親は直前のチェックポイント、無ければ `main`。
- `main`・インデックス・ファイルは動かさない。書くのは Git のオブジェクトとこの ref だけ。スナップショット・Sync と同じキューと `.git/maginalia-operation.lock` の下で行う。
- Sync は `refs/heads/main` だけを送るため、細かい履歴は送られない（refspec 固定）。History の検査（`assertGitState`）は `refs/remotes/origin/main` と `refs/maginalia/autosave` だけを追加で許容する。
- 契機：保存のたびに印を付け、印があれば最初の保存から約3分後に1回記録する。別のプロジェクトで保存が始まったとき、終了時（before-quit）にも記録する。手動は「細かい履歴に今すぐ記録」。
- 対象は、ローカル History（.git）を持つプロジェクトだけ。履歴の無いフォルダは何もしない（.git を勝手に作らない）。
- UI：コマンドパレットの「細かい履歴を見る」（一覧、時刻、「この時点を書き出す」）と「細かい履歴に今すぐ記録」。書き出しは空のフォルダに普通のファイルとして書く（.git なし、上書き・削除なし）。

## 要件
### AH-01 変更があるときだけ、ローカル専用の ref に記録する
- テスト：`apps/desktop/src/repository-autosave.test.ts`（「records only when something changed…」）
- 状態：実装済み
### AH-02 main・インデックス・ファイルを動かさない。通常の History と共存する
- テスト：同上（main とインデックスの不変、記録後に `createHistorySnapshot`・`listLocalHistory` が動く）
- 状態：実装済み
### AH-03 除外（.gitignore、Workdesk の子プロジェクト）を守る
- テスト：同上（「never captures ignored or excluded files」）
- 状態：実装済み
### AH-04 バックアップ先に送らない
- テスト：`apps/desktop/src/sync/sync-orchestrator.test.ts`（「autosave checkpoints (#64 layer 2) stay on this computer…」）、実 Electron の probe
- 状態：実装済み
### AH-05 約3分ごと・プロジェクト切替時・終了時に記録し、手動でも記録できる
- テスト：`apps/desktop/src/features/autosave-history/main/autosave-history-main.test.ts`
- 状態：実装済み（間隔は定数 3 分。設定での変更は未実装）
### AH-06 一覧と、その時点の書き出し（空のフォルダだけ）
- テスト：`repository-autosave.test.ts`（「exports one checkpoint…」）、`autosave-history-main.test.ts`、実 Electron の probe
- 状態：実装済み

## 要確認
1. 履歴の無いプロジェクト（初回のチュートリアルなど）では記録しない。自動で .git を作って始めるかは PO 判断。
2. 間隔の設定（設定パネル）は未実装。
3. 間引き・上限は無い（#64：プロジェクトの存続中は保持）。大きくなったときの扱いは後で決める。
4. 再起動前後の境界の表示、送るコミットを作るときに区間を束ねる処理（#64 の案）は未実装。
5. 次の版：履歴ツリーの枝から新しいプロジェクトを作る・差分を見る（別 issue）。
