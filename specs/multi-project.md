# 違う Project のファイルを同時に開く

- 機能の略称：MPJ（要件 ID の接頭辞）
- もと：PO「同時に異なるプロジェクトのファイルを開けない。開けるようにしてください」（Windows の実機ノート、C2、2026-12-25）
- 状態：**PO が案 1「見るだけで横に開く」を選んだ（2026-12-25）。** MPV-01〜06 を実装した（`features/reference-view/`）。Windows の実機は未確認。要件は §3、案 2 の要件は §6 に残す。§1 は実装前の調べ。
- 調べた版：PR #217 の先頭（`39f537c`）。行番号はこの版のもの。パスは、書いていなければ `apps/desktop/src/` から。
- 主な画面：natural。枠は core の原稿の場所（`.editor-area`）の中にあるので、classic と「シンプル」にも同じ枠が出る。
- 確かめ方：コードを読んだ。§1.2 の表だけは、main 側の部品を Electron なしで動かして確かめた。画面を通した確認はしていない。

## 1. 今の作り

### 1.1 なぜ開けないか

2 か所が、どちらも「Project は 1 つ」と決めている。

1. **画面側**：別の Project を開くと、開いているタブを全部保存して閉じ、新しい Project に入れ替える（`renderer/project-controller.ts` の `canSwitch` と `applyProject`、`renderer/controller.ts` の `clearDocuments`）。
2. **ファイルを扱う側（main）**：1 つの窓に Project を 1 つだけ覚え、次を開くと前のものを忘れる（`document-workspace.ts`（`openForOwner`）の `openForOwner`）。

画面側だけを直してタブを残すと、前の Project のタブは**保存はできるが、画像・リンク・書き出しの画像が失敗する**状態になる。両方を直す必要がある。

### 1.2 本文の保存は、すでに安全

文書を開いたときに、保存先のファイルを main が控える（`markdown-file-service.ts` の `MarkdownSession.filePath`）。画面は控えの番号しか送らないので、「今の Project」が何であっても保存先は変わらない。

| 試したこと | 結果 |
| --- | --- |
| A の `本文.md` を開き、次に B を開いてから、A の本文を保存する（B にも同じ名前の `本文.md` がある） | A に保存された。B は変わらない |
| そのあと、A のフォルダーを main に尋ねる | 断られる（`document-not-owned`）。画像・リンク・書き出しの画像はここで失敗する |
| 別の窓（別の持ち主）が同じ B を開く | 先に開いていた窓の B が使えなくなる（`document-not-owned`） |
| 開いている B を、登録前の検査（`validateProjectRoot`）に通す | 同じく、窓の B が使えなくなる |
| 同じファイルを 2 つの窓で開き、両方で保存する | 後の保存は「外で変わった」と止まる。上書きしない |
| Research Table から `projects/A/本文.md` を開き、そのあと A を開いて同じファイルを開く | Research Table の文書という印のまま変わらない |

4 行目は、案に関係なく今もある不具合の種。開いている Project を「Research Table に追加」で選んで途中でやめると起きると読めるが、画面では試していない。

### 1.3 「1 つの前提」がある所

「危なさ」は、タブだけを混ぜて、ほかを直さなかったときに起きること。

| 所 | 今の決まり | 危なさ |
| --- | --- | --- |
| 本文の保存・自動保存 | 文書ごと。保存先は開いたときに決まる（`renderer/autosave-coordinator.ts`） | なし |
| 文書の履歴・取り消し（#212） | ファイルの場所ごと。Project はフォルダーの印から探す（`features/document-history/main/document-home.ts`） | なし |
| 画像を入れる | 「今の Project」へ画像を写す（`renderer/main.ts`（`importImageFileIntoCurrentDocument`）） | **高い。A の原稿に入れた画像が B に入り、A では表示されない** |
| 新しい本文・名前の変更・ごみ箱 | 「今の Project」の一覧に対して動く（`renderer/main.ts`（`createExplorerFolderNamed`）〜`5306`）。確認の窓を待つ間に Project が変わることは考えていない | **高い。違う Project の一覧を書き換える** |
| 参考文献の直し・資料の取り込み | 「今の Project」の `.maginalia/` に書く | **高い。違う Project に書く** |
| 書き出しプリセット | 書き出しの設定はアプリに 1 つ。Project を開くたびに、その Project の既定を当てる（`features/export-presets/renderer/register.ts`（`registerExportPresets`）） | **高い。タブを替えるたびに、変えた設定が既定に戻る。プリセットの保存先も違いうる** |
| 書き出し・プレビュー・印刷ビュー | 画像と同期ブロックは「今の Project」から読む。書き出し本体の画像だけは文書の Project から読む（`renderer/main.ts`（`buildPreview`）、`export-ipc.ts`（`ExportService`）） | 高い。同じ名前の、別の画像や本文が入りうる |
| `[[リンク]]`・同期ブロック・抜粋 | 「今の Project」の中の名前で探す（`renderer/main.ts`（`projectSyncedSourceResolver`）〜） | 中。同じ名前の別の文書が開く |
| ファイル一覧 | 一覧・選択・名前の入力を 1 組だけ持つ | 中。前の Project の選択が残る |
| Project の中の検索・引用の使用箇所 | 「今の Project」だけ | 低い。結果を押す前に Project が変わると開けない |
| 本棚・引用 | 本棚はアプリに 1 つで、Project に付かない | なし。引用はどの Project の原稿にも入る。参考文献の直しだけは Project ごと |
| 本棚と Project をまとめて探す | 登録した Project を全部見る。別の Project の結果を開くと、今は入れ替わる | 低い |
| 文字数の合計 | 「今の Project」の合計 | 低い。何の合計か分からなくなる |
| 執筆の記録 | この PC で 1 つ | なし |
| 画面の配置（natural） | Project ごとに保存し、Project が変わると並べ直す（`exo/natural/src/layout/persistence.ts`） | 中。タブを替えるたびにパネルが動く |
| 次に開いたときの復元 | 最後の Project 1 つと、そのタブだけ（`workspace-state-ipc.ts`、`last-project.json`） | 低い。ほかの Project のタブが戻らない |
| タブの名前 | ファイル名だけ | **高い。`本文.md` が 2 つ並び、見分けられない** |
| 設定パネルの「Project の設定」 | 仕組みはあるが、使っている設定は今 0 件 | なし |
| 窓 | 本体の窓は 1 枚。main は、その 1 枚から来た指示だけを受ける（`main.ts`（`isLiveMainWindowSender`）〜、`isTrustedMainWindowEvent`） | 案 3 で全部にかかわる |

`renderer/main.ts` で「今の Project」を読む行は 64 ある。

## 2. 案

### 案 1　見るだけで開く

- 使う人から見ると：別の Project の文書を、横のパネルに**読むだけ**で出す。文字の選択とコピーはできる。書くには、今までどおり Project を切り替える。
- 仕組み：画面の Project は 1 つのまま。読むだけの文書は、窓とは別の持ち主として main が読む（「Project にコピー」と同じやり方、`workdesk-ipc.ts` の `copyOwner`）。
- 危ない所：保存の道が無いので、違う Project に書く事故は起きない。引用の印が付いた文を写すと印も付いてくるので、写し方を決める必要がある。
- 作業の大きさ：小（PR 1〜2 本）。
- 足りない所：両方を書き進めたいときには役に立たない。

### 案 2　同じ窓のタブに並べる（おすすめ）

- 使う人から見ると：Project を開いても、前の Project のタブが残る。**タブを押すと、ファイル一覧・検索・文字数・書き出しが、その文書の Project に切り替わる。** 2 つ以上の Project が開いているときは、タブに Project の名前が付く。
- 仕組み：main が 1 つの窓に複数の Project を覚える。画面では「今の Project」を、いつも「今書いている文書の Project」と同じにする。64 か所の読み取りの多くは、そのまま正しくなる。
- 危ない所：切り替わる途中の作業（画像の取り込み、確認の窓、書き出し）。始めたときの Project を最後まで持たせ、main でも文書と Project の組を確かめて、違えば断る（MPJ-04・05）。
- 作業の大きさ：中（PR 3 本、§6）。
- 足りない所：原稿の欄は 1 つなので、2 つの原稿を左右に並べて見ることはできない。

### 案 3　Project ごとに窓を分ける

- 使う人から見ると：もう 1 枚アプリの窓が開き、別の Project が入る。左右に並べて両方書ける。
- 仕組み：本体の窓を 2 枚以上にする。natural の別ウィンドウ（NWN）は本体の一部を外に出すもので、この用には使えない。
- 危ない所：窓ごとに Project が分かれるので、違う Project に書く事故は起きにくい。代わりに、窓どうしで 1 つのものを取り合う。復元の記録・最後の Project・設定・レビュワーの画面・メニュー・終了時の保存を、どれも窓 2 枚用に作り直す。同じ Project を 2 枚で開くと、先の窓が使えなくなる（§1.2）。
- メモリ：画面 1 枚分が丸ごと増える。増える量は測っていない。今でも 1 枚で約 346 MB（Linux、2026-12-24 の測定）で、目標の 500 MB まで余裕が少ない。
- 作業の大きさ：大（PR 5 本以上の見込み）。

### 比べる

| | 案 1 見るだけ | 案 2 タブ | 案 3 窓 |
| --- | --- | --- | --- |
| 別の Project を見ながら書く | できる | タブを行き来する | できる |
| 両方を書き進める | できない | できる | できる |
| 違う Project に書く事故 | 起きない | 切り替えの途中に注意。二重に防ぐ | 起きにくい |
| 8 GB の PC での重さ | ほぼ変わらない | 開いた文書の分だけ | 窓 1 枚分増える（未測定） |
| 作業の大きさ | 小 | 中 | 大 |

### エージェントのおすすめは案 2 だった（PO は案 1 を選んだ）

「開けるようにしてください」にそのまま応え、新しい操作を覚えなくてよく、8 GB の PC でも重くなりにくい。main が複数の Project を覚えるようにする最初の段（§6 の S1、§4 の V1）は、案 1 と案 3 にも役立つので、あとで足しても無駄にならない。左右に並べたくなったら、案 1 の「見るだけ」のパネルを足す。

### 採らなかった形

- **画面の Project は固定し、タブだけ混ぜる。** パネルは動かないが、64 か所を「文書の Project」と「画面の Project」に 1 つずつ分ける必要がある。1 つ間違えると違う Project に書く。使う人にも、一覧と原稿が別の Project に見えて分かりにくい。
- **ファイル一覧に、すべての Project を並べる（VS Code の形）。** 新しい文書がどこにできるかを毎回考えることになる。

## 3. 要件（案 1、見るだけで横に開く）

「見るだけで横に開く」は PO 決定。下の表の決まりは、すべてエージェント案。

| 項目 | 決まり |
| --- | --- |
| D-MPV-01 画面の Project | 今までどおり 1 つ。見ている文書の Project は、保存・画像・書き出し・検索・文字数のどれにも使わない |
| D-MPV-02 見られるもの | Research Table に登録した、今開いているもの以外の Project の Markdown |
| D-MPV-03 枠 | 1 つ。別の文書を選ぶと入れ替わる。原稿の右に出し、原稿の場所の幅が 640px より狭いときは下に出す。アプリを開き直すと閉じている |
| D-MPV-04 中身 | 保存されている内容。開いたときと「読み直す」を押したときに読む |
| D-MPV-05 写すとき | 文字だけが写る。引用の印は付かない（引用は本棚から入れる）。写したものに出典は付かないことを、枠に書く |
| D-MPV-06 書きたくなったら | 「この Project に切り替える」を置く。今までの切り替え（保存してからタブを閉じる）と同じ動き |

### MPV-01 マウスで選んで開く
- 受け入れ条件：「別の Project の文書を見る…」（コマンド・メニュー・natural の「ファイル」パネル）で、Project、文書の順に選ぶと、原稿の横に出る。原稿のタブ・カーソル・取り消しの手順は変わらない。「本棚と Project をまとめて探す」で見つけた別の Project の文書からも「見るだけで開く」を選べる。
- 関連コード：`features/reference-view/manifest.ts`（`REFERENCE_VIEW_COMMANDS`）；`features/reference-view/renderer/picker.ts`（`openReferencePicker`）；`features/reference-view/renderer/register.ts`（`registerReferenceView`）
- テスト：`features/library-index/library-index.test.ts`（まとめて探すの結果から「見るだけで開く」）；`test/reference-view-smoke.mjs`（今回は未実行）。NOT VERIFIED：メニューと natural の「ファイル」パネルからの選択、取り消しの手順が変わらないこと（アプリで操作する）

### MPV-02 見るだけだと分かる
- 受け入れ条件：枠の上に、Project の名前・文書の名前・「見るだけ」がいつも出る。文字を打っても、貼っても、落としても、何も変わらない。打ったときは、書けないことと切り替え方を 1 行で出す。
- 関連コード：`features/reference-view/renderer/view.ts`（`createReferenceFrame`）；`features/reference-view/shared/words.ts`（`NOT_EDITABLE`、`isWritingKey`）
- テスト：`features/reference-view/reference-view.test.ts`（打つ操作と読む操作の区別）；`test/reference-view-smoke.mjs`（今回は未実行）。NOT VERIFIED：枠の見出しがいつも出ること（smoke を実行する）

### MPV-03 正しい Project から読む
- 受け入れ条件：画像・同期ブロック・`[[リンク]]` は、見ている文書の Project から読む。今の Project に同じ名前のものがあっても混ざらない。リンクを押すと、同じ枠で見るだけで開く。
- 関連コード：`features/reference-view/main/reference-view-main.ts`（`ReferenceViewService`）
- テスト：`features/reference-view/reference-view.test.ts`；`test/reference-view-smoke.mjs`（今回は未実行）

### MPV-04 書く道が無い
- 受け入れ条件：見ている文書には、保存に使う控え（`MarkdownSession`）を作らない。main の窓口は一覧と読み取りだけ。見ている間に全部の機能を使っても、その Project のフォルダーは 1 バイトも変わらない。画面にパスは渡さない。
- 関連コード：`features/reference-view/main/reference-view-main.ts`（`ReferenceViewService`、`registerReferenceViewMain`）；`features/reference-view/shared/ipc-contract.ts`（`REFERENCE_VIEW_CHANNELS`）
- テスト：`features/reference-view/reference-view.test.ts`；`test/reference-view-smoke.mjs`（今回は未実行）

### MPV-05 今の Project を壊さない
- 受け入れ条件：見ている Project に切り替えても、見ている文書を閉じても、両方が正しく動く。main が Project を持ち主ごとに覚えるようにし、§1.2 の 3・4 行目も起きなくする。
- 関連コード：`document-workspace.ts`（`DocumentWorkspaceService`）；`features/reference-view/main/reference-view-main.ts`（`registerReferenceViewMain`）
- テスト：`features/reference-view/reference-view.test.ts`；`test/reference-view-smoke.mjs`（今回は未実行）

### MPV-06 無くなったとき
- 受け入れ条件：ファイルや Project が見つからないとき、大きすぎるときは、枠の中に理由と次にできることを出す。原稿には影響しない。
- 関連コード：`features/reference-view/shared/words.ts`（`failureWords`）；`features/reference-view/renderer/view.ts`（`createReferenceFrame`）
- テスト：`features/reference-view/reference-view.test.ts`（読めない理由と文言）；`test/reference-view-smoke.mjs`（今回は未実行）。NOT VERIFIED：枠に理由が出て原稿に影響しないこと（smoke を実行する）

## 4. 作った順番（案 1）

| 段 | 中身 | 要件 |
| --- | --- | --- |
| V1 土台 | `DocumentWorkspaceService` が Project を持ち主ごとに覚える。一覧と読み取りだけの main の窓口。見た目は変わらない | MPV-04・05 |
| V2 画面 | 見るだけの枠（core が原稿の場所の中に描く。画面の形の決まり＝exo protocol は変えない）、選ぶ窓、探した結果からの入口 | MPV-01〜03・06 |

### 確認

1〜5 は `test/reference-view-smoke.mjs`（本物の Electron、中身と更新時刻の両方を比べる）、6 は `features/reference-view/reference-view.test.ts` で確かめる。

今の Project A と、見る Project B に、**同じ名前で中身の違う** `本文.md`・`assets/図.png`・同期ブロックの元を置く。

1. B の `本文.md` を見ながら A の `本文.md` に書き、自動保存を待つ。A だけが変わる。B は、始める前と全ファイルが一致する。
2. A の原稿に画像を落とす。A に入り、B には何も増えない。
3. 枠の画像・同期ブロック・リンクが、B のものになる。
4. 枠で打つ・貼る・落とす・Ctrl+S・Ctrl+Z。B は変わらない。
5. B を見たまま B に切り替え、書いて保存し、A に戻る。どちらも正しく保存される。
6. main に、窓の持ち主として B への書き込み（画像・名前の変更・ごみ箱）を直接送る。断られる。

## 5. PO の決定

- 2026-12-25：案 1「見るだけで横に開く」。

## 6. 参考：案 2 の要件（今は作らない）

下の決まりは、すべてエージェント案。

| 項目 | 決まり |
| --- | --- |
| D-MPJ-01 今の Project | いつも、今書いている文書の Project。文書を開いていない Project を開いたときは、原稿の欄を空にして、タブは残す |
| D-MPJ-02 文書の Project | いちばん近い親の Project（フォルダーの印で決める）。Research Table のファイルは「Research Table」。開いたときに決め、タブを閉じるまで変えない |
| D-MPJ-03 画面の配置 | タブを替えてもパネルは動かさない。最初に開いた Project の配置を使い続け、その Project のタブが無くなって別の Project に移ったときに替える |
| D-MPJ-04 書き出しの設定 | Project ごとに覚える。既定のプリセットは、その Project を開いたときに 1 回だけ当て、タブを替えて戻ったら、離れたときの設定に戻す |
| D-MPJ-05 まぜない | リンク・同期ブロック・抜粋は、同じ Project の中だけ（今と同じ）。別の Project の文書を原稿へ落としたら、理由を出して何もしない |

### MPJ-01 前のタブが残る
- 受け入れ条件：A の文書を開いたまま B を開くと、A のタブが残り、保存していない文字も取り消しの手順も残る。Research Table に戻っても、まとめて探す結果から別の Project を開いても同じ。

### MPJ-02 タブに合わせて切り替わる
- 受け入れ条件：タブを替えると、ファイル一覧・Project の検索・文字数の合計・参考文献・書き出しの設定・上の道しるべが、その文書の Project になる。開いたフォルダーは Project ごとに残る。前の Project の選択・名前の入力・検索の結果は残らない。パネルの並びは変わらない。

### MPJ-03 どの Project か分かる
- 受け入れ条件：2 つ以上の Project の文書が開いているときだけ、タブに Project の名前が付く。色だけで区別しない。ごみ箱・名前の変更・書き出しの確認と知らせにも、Project の名前が出る。1 つだけのときは、今と同じ見た目。

### MPJ-04 始めた Project で終わる
- 受け入れ条件：画像の取り込み、新しい本文、名前の変更、ごみ箱、参考文献の直し、資料の取り込み、書き出し、ページ数の計測は、始めたときの文書と Project を最後まで使う。途中でタブを替えても、結果は始めた Project に入る。続けられないときは、何も書かずに知らせる。

### MPJ-05 main でも確かめる
- 受け入れ条件：文書に付く書き込み（画像、書き出し）では、main が文書の控えと Project の組を確かめ、違えば書かずに断る。画面にパスは渡さない。タブも画面も使っていない Project は、main が忘れる。

### MPJ-06 ほかの処理に消されない
- 受け入れ条件：登録前の検査や「Project にコピー」が同じ Project を開いても、窓で開いている Project はそのまま使える（§1.2 の 4 行目）。

### MPJ-07 開き直しても戻る
- 受け入れ条件：アプリを開き直すと、すべての Project のタブが同じ順番で戻る。見つからない Project は飛ばし、名前を 1 回だけ知らせる。前の版の記録も読める。Project の場所は main だけが覚える。

### MPJ-08 閉じる
- 受け入れ条件：「この Project のタブをすべて閉じる」がコマンド・メニュー・マウスで届く。保存できない文書があれば、閉じる前に止まる。

### 作る順番（案 2）

どの段も、それだけで入れても今の動きを壊さない形にする。

| 段 | 中身 | 要件 |
| --- | --- | --- |
| S1 土台 | main が、持ち主ごとに複数の Project を覚える。控えと Project の組の確認。§1.2 の 4 行目の修正。見た目は変わらない | MPJ-05・06 |
| S2 タブ | 文書ごとの Project、切り替え、始めた Project で終わる仕組み、タブの名前、配置と書き出しの設定。**4 つがそろうまで、画面には出さない** | MPJ-01〜04 |
| S3 続き | 開き直したときの復元、まとめて閉じる | MPJ-07・08 |

S2 を小さく分けて途中で出すと、タブは混ざるのに画像が別の Project に入る版ができる。だから分けない。

### 事故を防ぐ確認（案 2）

A と B に、**同じ名前で中身の違う** `本文.md`・`assets/図.png`・同期ブロックの元を置き、次を自動で確かめる。

1. A を書き、すぐ B のタブへ移り、自動保存を待つ。A だけが変わり、B は 1 バイトも変わらない。
2. A の原稿に画像を落とした直後に B へ移る。画像は A に入り、B のフォルダーに何も増えない。
3. A のごみ箱の確認を出したまま B へ移って「ごみ箱へ移す」。A のファイルだけが移る。
4. A と B を交互に PDF に書き出す。画像・同期ブロック・書き出しの設定が、それぞれのもの。
5. A の書き出しの設定を変え、B へ行って戻る。変えた設定が残っている。
6. A のファイルをほかのアプリで変えてから A に戻って保存する。上書きせずに知らせる。
7. main に、A の文書と B の Project の組を直接送る。断られ、何も書かれない。

Windows の実機では、日本語入力の途中でタブを替えたとき、OneDrive の中の Project、8 GB の PC での重さを見る。

## 要確認

- （案 2 だけ）「保存した版」（Project の Git の履歴）も、窓に 1 つだけ開く作り（`repository-service.ts` の `owners`）。
- MOD が「今の Project」に頼っているかは調べていない。
- Research Table で名前の変更などをした直後の文書の一覧には、`projects/` の中のファイルも入ると読める（`project-service.ts` の `refreshFilesForOwner` には、開くときにある除外が無い）。同じファイルが 2 つの Project に見える元なので、V1 で直した（`main.ts` の `explorerRefreshedFiles`。画面を通した確認はしていない）。
- 製品の計画書（MAGINALIA_IDE の `plan/`）との突き合わせはしていない。GitHub の同リポジトリが空で、読めなかった。
