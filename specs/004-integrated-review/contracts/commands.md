# Commands

Every command needs: a Japanese title, a reading in `command-readings.ts`, a row in `specs/commands.md`, and rebuilt access maps (`exo/classic` and `exo/natural` `scripts/build-access-map.mjs`).

| ID | Title |
|---|---|
| `maginalia.shelf.openReviewer` (kept) | 引用の確認を開く |
| `maginalia.shelf.closeReviewer` (kept) | 原稿に戻る |
| `maginalia.review.import` | スマホの引用を取り込む… |
| `maginalia.review.recognizeAll` | まとめて文字を読み取る |
| `maginalia.review.pauseRecognition` | 文字の読み取りを止める |
| `maginalia.review.toggleAutoRecognize` | 取り込んだら自動で文字を読み取る（オン・オフ） |
| `maginalia.review.approveAndNext` | 本棚に入れて次へ |
| `maginalia.review.next` / `.previous` | 次の引用 / 前の引用 |
| `maginalia.review.recognizeAgain` | もう一度読み取る |
| `maginalia.review.rotateLeft` / `.rotateRight` | 写真を左へ回す / 右へ回す |
| `maginalia.review.setVertical` / `.setHorizontal` / `.setAutoDirection` | 縦書きとして読む / 横書きとして読む / 向きを自動で決める |
| `maginalia.review.zoomIn` / `.zoomOut` / `.zoomFit` | 写真を大きく / 小さく / 全体を見る |
| `maginalia.review.combine` / `.uncombine` | 引用をつなげる… / つなげた引用を分ける |
| `maginalia.review.editSource` | 出典の情報を補う… |
| `maginalia.review.trash` / `.openTrash` | ごみ箱に入れる / 引用のごみ箱を見る |
| `maginalia.debug.toggle` | デバッグ機能を表示する（オン・オフ） |
| `maginalia.debug.ocrDetails` / `.editRegions` / `.importLegacyZip` | only while the debug setting is on |

Commands that act on a quotation are disabled outside the review view.
