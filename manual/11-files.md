# ファイルの置き場所とアンインストール

この章では、MAGINALIA がデータを置く場所の一覧、自分でコピーして残しておくもの、アンインストールの手順を説明します。

## 保存場所の表

既定の設定で使ったときの保存場所は次のとおりです。初回セットアップで別のフォルダーを選んだ場合は、選んだ場所が正になります。

| データ | 既定の場所 | 中身 |
| --- | --- | --- |
| Research Table | `ドキュメント\MAGINALIA\Workdesk` | 机自体のファイル、既定の `projects\` フォルダー |
| Project | `ドキュメント\MAGINALIA\Workdesk\projects\<Project 名>` | 原稿（`.md`）、画像など（`assets\`）、プリセット・参考文献・取り込んだ資料（`.maginalia\`） |
| 本棚（Private Shelf） | `ドキュメント\MAGINALIA\Private Shelf` | 書誌（`books\`）、引用（`annotations\`）、原本や表紙（`sources\`、`covers\` など） |
| 練習用の写真 | `ダウンロード\MAGINALIA_チュートリアル_宮沢賢治.jpg` | 初回セットアップ時に置かれる練習用の画像 |
| アプリの設定・履歴・取り込み確認データ | `%APPDATA%` 配下の MAGINALIA のデータフォルダー | 設定（`settings\`）、テーマ（`themes\`）、前の状態（`document-history\`）、取り込み・確認データ（`reviewer\`）、MOD（`mods\`）、索引の控え（`library-index\`）など |
| 文字認識（NDLOCR-Lite） | `%LOCALAPPDATA%\MAGINALIA-components` | インストーラーで選んだときに入る部品。アンインストールすると消えます |
| Collector 連携の記録 | `%LOCALAPPDATA%\MAGINALIA` | 連携の状態や調整用の記録 |

アプリの設定や履歴が入るフォルダーの場所は、「ファイル」→「MOD」→「MOD のフォルダーを開く」で開いた `mods` フォルダーの 1 つ上の階層で確認できます。

## 手で写しておくもの

アプリの更新、アンインストール、PC の買い替えの前には、次のフォルダーを外付けドライブや別のクラウドなどへ手でコピーしておいてください。

- **Research Table フォルダー**（別の場所に置いている Project がある場合は、その Project フォルダーもすべて）
- **各 Project フォルダー**（特に、GitHub バックアップに送られない `assets\` と `.maginalia\knowledge\`）
- **Private Shelf フォルダー**（特に、GitHub バックアップに送られない `sources\` や `covers\` などの画像・PDF の原本）

「前の状態」（`document-history\`）と「執筆の記録」は、この PC の中だけに置かれる控えです。別の PC へ移しても自動では引き継がれません。

## アンインストールする

1. 念のため、上の「手で写しておくもの」を別の場所へコピーします。
2. Windows の「設定」→「アプリ」→「インストールされているアプリ」を開きます。
3. 「MAGINALIA」（後ろに版の番号が付きます）を選び、アンインストールを実行します。
4. デスクトップにショートカットを作っていた場合は、アンインストール後も残ります。不要なら自分でごみ箱へ移します。

Research Table、Project、本棚（Private Shelf）、アプリの設定は、アンインストールしても消えない設計です。
