# 本棚から探して入れる・Project の中を探す

- 機能の略称：SLF
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：選んだ文を本棚に加えるのと誤りを直すのは SHC、文中への挿入と一部の挿入は QIN、本棚と Project をまとめて探すのは LIX、登録先の変更は REV-36・REV-37。

## 要件

### SLF-01 本棚を探す
- 受け入れ条件：引用文・著者・題名・URL などから探し、選んだ欄だけにもしぼれる。大文字と小文字、全角と半角を区別しない。語が空なら一覧を出す。どちらも 100 件まで。見つからないことは失敗としてあつかわない。目印の壊れた本棚は、読める分を出したうえで知らせる。
- 関連コード：`library-service.ts`、`renderer/shelf-controller.ts`、`renderer/shelf-search-view.ts`
- テスト：`library-search.test.ts`、`renderer/shelf-controller.test.ts`、`renderer/shelf-search-view.test.ts`

### SLF-02 選んだ引用を入れる
- 受け入れ条件：選んだ引用を、カーソルの所に引用の印として入れる。印に入るのは引用の ID だけで、引用文は書き込まない。文書を開いていないときは何もしない。選んだあとで原稿が変わっていたら入れず、理由を出す。
- 関連コード：`renderer/shelf-controller.ts`（`insertResult`）、`renderer/library-controller.ts`（`insertReference`）
- テスト：`renderer/shelf-controller.test.ts`、`renderer/library-controller.test.ts`

### SLF-03 本棚を読み直す
- 受け入れ条件：読み直したあと、前より増えた数、または変わりが無いことを知らせる。検索の語があるときや前の数が分からないときは、増減を言わず件数だけを出す。失敗したら内部の事情を出さずに知らせる。
- 関連コード：`renderer/shelf-refresh-feedback.ts`（`runShelfRefresh`、`shelfRefreshSuccessMessage`）
- テスト：`renderer/shelf-refresh-feedback.test.ts`

### SLF-04 Project の中を探す
- 受け入れ条件：開いている Project の、保存されている Markdown の中を探す。記号も文字どおりに探す。大文字と小文字は区別しないが、全角と半角は区別する。語は 500 字まで、結果は 100 件までで、全部の件数も出す。結果の一部を原稿に入れる操作（classic）は、原稿が変わっていたら入れない。
- 関連コード：`project-service.ts`、`renderer/unified-search.ts`、`renderer/search-commands.ts`
- テスト：`project-service.test.ts`、`project-search-ipc.test.ts`、`renderer/unified-search.test.ts`、`renderer/command-coverage.test.ts`

### SLF-05 注と引用を読み直す
- 受け入れ条件：原稿の引用を本棚から読み直し、画面の引用文と文献の一覧を今の内容にする。原稿は変えない。参考文献の直し（BIB-02）も当たる。
- 関連コード：`renderer/core-commands.ts`（`refreshReferences`）、`renderer/main.ts`（`requestQuoteResolve`）
- テスト：`renderer/library-controller.test.ts`、`renderer/core-commands.test.ts`

## 要確認
- 全角と半角の扱いが揃っていない。本棚（SLF-01）は区別せず、Project の中（SLF-04）は区別する。揃えるかは未決定。
