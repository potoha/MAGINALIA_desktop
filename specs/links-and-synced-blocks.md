# リンクと同期ブロック

- 機能の略称：LNK
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：リンクを書き入れるのは BED-05、文書の一部を写して入れるのは PEX。

## 要件

### LNK-01 リンクを開く
- 受け入れ条件：カーソルの所のリンク、無ければその行の最初のリンクを開く。プレビューで押したときも同じ道を通る。文書へのリンクは Project の中だけを探し、見つからないときは今の原稿のままで理由を出す。外部へのリンクは、名前やパスワードを含まない http・https だけを、ふだんのブラウザーで開く。開く直前に本体の側でも確かめる。
- 関連コード：`renderer/link-commands.ts`（`registerLinkCommands`、`internalLinkTargetAtOffset`、`externalLinkUrlAtOffset`、`isOpenableExternalUrl`）、`renderer/preview-links.ts`（`resolvePreviewInternalLinks`）、`project-link-ipc.ts`（`validateOpenExternalUrl`、`createProjectLinkHandlers`）
- テスト：`renderer/command-coverage.test.ts`、`renderer/preview-links.test.ts`、`project-link-ipc.test.ts`

### LNK-02 同期ブロックを入れる
- 受け入れ条件：同じ Project の Markdown を選ぶと、1 行の印 `<!-- maginalia:synced-block v1 {"target":"…"} -->` が入る。中身は写さないので、元を直すと反映される。自分自身や、たどると自分に戻る文書は入れられない。コードの囲みの中や形の崩れた印は、ただの文字としてあつかう。
- 関連コード：`renderer/synced-block.ts`（`insertSyncedBlockMarker`、`scanSyncedBlockMarkers`、`wouldIntroduceSyncedBlockCycle`）
- テスト：`renderer/synced-block.test.ts`、`synced-block-ipc.test.ts`

### LNK-03 同期ブロックの中身
- 受け入れ条件：元の文書のプロパティと最初の見出し 1 は出さず、ほかはそのまま出す。同期ブロックの中の同期ブロックも出す（深さ 32、合計 256 まで）。読めない元や上限を超えたものは、画面では理由を出し、書き出しは止める（OUT-02）。
- 関連コード：`renderer/synced-block.ts`（`resolveProjectComposition`、`linearizeProjectComposition`）、`renderer/main.ts`（`composeSyncedMarkdown`）
- テスト：`renderer/synced-block.test.ts`、`renderer/synced-block-export.test.ts`

### LNK-04 元の文書を開く
- 受け入れ条件：同期ブロックの上で実行すると、元の文書をふつうのタブで開き、そこで直せる。
- 関連コード：`renderer/main.ts`（`openSyncedBlockSource`）
- テスト：`features/cm6-editor/renderer/synced-preview.test.ts`、`renderer/project-controller.test.ts`。NOT VERIFIED：カードのボタンから `openSyncedBlockSource` を経て `maginalia.syncedBlock.openSource` がタブを開くまでの結線と、プレビューの「元の文書を開く」ボタン（`renderer/main.ts` は単体で読み込めず、画面の DOM が要る。実機で同期ブロックの「元の文書を開く」を押し、元の文書がタブで開いて直せることを見る）
