# 本棚から探して入れる・Project の中を探す

- 機能の略称：SLF
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：選んだ文を本棚に加えるのと誤りを直すのは SHC、文中への挿入と一部の挿入は QIN、本棚と Project をまとめて探すのは LIX、登録先の変更は REV-36・REV-37。

## 要件

### SLF-01 本棚を探す
- 受け入れ条件：引用文・著者・題名・URL などから探し、選んだ欄だけにもしぼれる。大文字と小文字、全角と半角を区別しない。語が空なら一覧を出す。どちらも 100 件まで。見つからないことは失敗としてあつかわない。目印の壊れた本棚は、読める分を出したうえで知らせる。
- 関連コード：`library-service.ts`（`searchForOwner`、`MAX_LIBRARY_SEARCH_RESULTS`）、`renderer/shelf-controller.ts`（`ShelfController`）、`renderer/shelf-search-view.ts`（`filterCanonicalShelfResults`）
- テスト：`library-search.test.ts`、`shelf-ipc.test.ts`、`renderer/shelf-controller.test.ts`、`renderer/shelf-search-view.test.ts`。NOT VERIFIED：画面の欄の選択で一覧がしぼれること、目印の壊れた本棚の知らせが画面に出ること（実アプリで欄のチェックを外して確かめ、`.magi` を 2 つ食い違わせた本棚を開く）

### SLF-02 選んだ引用を入れる
- 受け入れ条件：選んだ引用を、カーソルの所に引用の印として入れる。印に入るのは引用の ID だけで、引用文は書き込まない。文書を開いていないときは何もしない。入れる先は「挿入」を押した時点の原稿とカーソル（選んでから押すまでに直した分は、直した原稿に入れる）。「挿入」を押したあと、入れるまでの間に原稿が変わっていたら入れず、理由を出す。
- 関連コード：`renderer/shelf-controller.ts`（`insertResult`）、`renderer/library-controller.ts`（`insertReference`）
- テスト：`renderer/shelf-controller.test.ts`、`renderer/library-controller.test.ts`、`renderer/controller.test.ts`。NOT VERIFIED：入れない理由が画面に出ること（実アプリで確かめる）

### SLF-03 本棚を読み直す
- 受け入れ条件：読み直したあと、前より増えた数、または変わりが無いことを知らせる。検索の語があるときや前の数が分からないときは、増減を言わず件数だけを出す。失敗したら内部の事情を出さずに知らせる。
- 関連コード：`renderer/shelf-refresh-feedback.ts`（`runShelfRefresh`、`shelfRefreshSuccessMessage`）
- テスト：`renderer/shelf-refresh-feedback.test.ts`。NOT VERIFIED：知らせが画面に出ること（実アプリで「本棚を更新」を実行して確かめる）

### SLF-04 Project の中を探す
- 受け入れ条件：開いている Project の、保存されている Markdown の中を探す。記号も文字どおりに探す。大文字と小文字は区別しないが、全角と半角は区別する。語は 500 字まで、結果は 100 件までで、全部の件数も出す。結果の一部を原稿に入れる操作（classic）は、原稿が変わっていたら入れない。
- 関連コード：`project-service.ts`（`searchMarkdownForOwner`）、`renderer/unified-search.ts`（`ProjectSearchController`、`insertProjectSearchSelection`）、`renderer/search-commands.ts`（`registerSearchCommands`）
- テスト：`project-service.test.ts`、`project-search-ipc.test.ts`、`renderer/unified-search.test.ts`、`renderer/command-coverage.test.ts`。NOT VERIFIED：全部の件数が画面に出ること、classic の画面で結果を開いたあとに原稿を直すと挿入が断られること（実アプリで 101 件以上の Project を探し、結果を開いて原稿を直してから挿入する）

### SLF-05 注と引用を読み直す
- 受け入れ条件：原稿の引用を本棚から読み直し、画面の引用文と文献の一覧を今の内容にする。生成する参考文献の一覧（目印の間。目印が無ければ末尾に足す）を除き、原稿は変えない。参考文献の直し（BIB-02）も当たる。
- 関連コード：`renderer/core-commands.ts`（`refreshReferences`）、`renderer/main.ts`（`requestQuoteResolve`）、`renderer/references-controller.ts`（`refresh`）
- テスト：`renderer/core-commands.test.ts`、`renderer/references-controller.test.ts`、`features/bibliography/bibliography.test.ts`。NOT VERIFIED：画面の引用文が本棚の今の内容になること、BIB-02 の直しが実アプリで当たること（本棚の引用文を直してから「注と引用を読み直す」を実行して見る）

## 要確認
- 全角と半角の扱いが揃っていない。本棚（SLF-01）は区別せず、Project の中（SLF-04）は区別する。揃えるかは未決定。
