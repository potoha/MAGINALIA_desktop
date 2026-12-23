# サブPC の Claude Code に渡す prompt（PR 191：仮の classic exo）

下の枠の中を、そのままサブPC の Claude Code に貼る。

```text
PR 191（https://github.com/potoha/MAGINALIA_desktop/pull/191、ブランチ feat/exo-classic-access）を、同梱の Jupyter ノートでテストしてください。コードの修正はしません。

## 手順
1. 作業用の空きフォルダで、リポジトリ https://github.com/potoha/MAGINALIA_ALPHA.git の feat/exo-classic-access を取得する（git clone --branch feat/exo-classic-access。autocrlf は -c core.autocrlf=false を付ける）。
2. 前提を確認する: git / node / npm / python / jupyter（無ければ pip install jupyter nbconvert。それ以外を勝手に入れない）。足りないものがあれば、入れる前に私に聞く。
3. docs/handoff/exo-classic-pr191-human-notes.ipynb を、上のセルから順に最後まで実行する（jupyter nbconvert --to notebook --execute --inplace か、Jupyter でセルを順に実行）。人が見る項目（answers セル）は空のままでよい。途中のセルが失敗したら、止まって内容を私に報告する。直さない。
4. 実行が終わったら、結果 JSON（ノートと同じフォルダ。名前は exo-classic-pr191-result.json）を読み、項目ごとの PASS / FAIL / NOT VERIFIED を表で報告する。
   - 既知の失敗は shelf-native-mutex.test.ts（native addon 未ビルド）の 1 件だけのはず。それ以外の失敗は FAIL として原因の見当を書く。
5. アプリ起動のセル（M1）で、隔離プロファイルのアプリが起動したら、私に「画面を見てください」と伝えて待つ。私は次の 7 項目を見て、answers に PASS / FAIL / NOT VERIFIED を書く:
   h1 Menu 末尾に「機能一覧」がある／h2 「表示 → 機能一覧」で開き、フォーカスが移る／h3 各グループのボタンで設定・Collector・ナレッジ・MOD 管理・書き出しが開く／h4 文書なしで無効のボタンが灰色／h5 文書を開いた状態でコマンドパレット件数と機能一覧の有効ボタン数が一致／h6 MOD を入れると一覧に増える／h7 既存画面が変わっていない。
   私が answers を埋めて「できた」と言ったら、answers セル以降（結果保存と後始末）を実行する。
6. 最後に、結果 JSON の内容、失敗した項目、気づいた点を日本語で短く報告する。後始末セルが作った一時フォルダ以外は削除しない。

## 守ること
- ノートが自分で作る一時フォルダ以外は、ファイルを削除しない。本物のユーザーデータには触れない。
- リポジトリのコードを編集・コミット・push しない。
- 判断に迷ったら、実行せずに私に聞く。
```
