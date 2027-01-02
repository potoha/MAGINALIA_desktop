# Commands

## Command layer rules

1. **One path.** A button, menu entry, context menu, key and palette entry for the same action all dispatch the same command ID through the Command Registry. View code never calls IPC for a user action by itself; the command handler does.
2. **Commands that need a target** work in two ways: with arguments (the view passes the IDs) and without (they use the current selection, or open a picker when nothing is selected). So the palette alone is enough.
3. **Enablement** comes from context keys set by the view (below). A disabled command gives its reason in Japanese. Debug commands leave the palette when the debug setting is off.
4. **Each command has** a manifest entry, a Japanese name in `packages/toolkit/src/words.ts`, a reading in `apps/desktop/src/renderer/command-readings.ts` (so romaji finds it), a row in `specs/commands.md` with its requirement, and its place in both access maps (`exo/classic` and `exo/natural` `scripts/build-access-map.mjs`).
5. **Not commands**: typing in a field, dragging the splitter, panning the photo, hover, scroll.
6. **Tests**: `spec-command-coverage.test.ts` and `command-surface-dispatch.test.ts` cover the new IDs. A feature test clicks every control marked `data-command` in the view and expects exactly that command; a control without `data-command` must be on a short allow-list of rule 5 items. The smoke runs the main path from the palette only.

Context keys: `reviewVisible`, `reviewHasQuote`, `reviewPageBusy`, `reviewQueueWaiting`, `reviewQueueRunning`, `debugFeatures`.

| ID | Title |
|---|---|
| `maginalia.shelf.openReviewer` (kept) | 引用の確認を開く |
| `maginalia.shelf.closeReviewer` (kept) | 原稿に戻る |
| `maginalia.review.import` | スマホの引用を取り込む… |
| `maginalia.review.recognizeAll` | まとめて文字を読み取る |
| `maginalia.review.pauseRecognition` | 文字の読み取りを止める |
| `maginalia.review.toggleAutoRecognize` | 取り込んだら自動で文字を読み取る（オン・オフ） |
| `maginalia.review.openItem` | 確認する引用を選ぶ… |
| `maginalia.review.focusText` | 引用本文の欄へ移る |
| `maginalia.review.lookupTitle` | 書名を調べる |
| `maginalia.review.approveAndNext` | 本棚に入れて次へ |
| `maginalia.review.next` / `.previous` | 次の引用 / 前の引用 |
| `maginalia.review.recognizeAgain` | もう一度読み取る |
| `maginalia.review.rotateLeft` / `.rotateRight` | 写真を左へ回す / 右へ回す |
| `maginalia.review.setVertical` / `.setHorizontal` / `.setAutoDirection` | 縦書きとして読む / 横書きとして読む / 向きを自動で決める |
| `maginalia.review.zoomIn` / `.zoomOut` / `.zoomFit` | 写真を大きく / 小さく / 全体を見る |
| `maginalia.review.combine` / `.uncombine` | 引用をつなげる… / つなげた引用を分ける |
| `maginalia.review.editSource` | 出典の情報を補う… |
| `maginalia.review.trash` / `.openTrash` / `.restore` / `.purge` | ごみ箱に入れる / 引用のごみ箱を見る / ごみ箱から戻す… / 完全に消す…（確かめてから） |
| `maginalia.debug.toggle` | デバッグ機能を表示する（オン・オフ） |
| `maginalia.debug.ocrDetails` / `.editRegions` / `.importLegacyZip` | only while the debug setting is on |

Commands that act on a quotation are disabled outside the review view.
