# Commands

The command layer rules 1 to 6 of [004](../../004-integrated-review/contracts/commands.md) apply here unchanged.

Context keys: `libraryVisible`, `wordGalleryVisible`, `wordGalleryHasWord`, `wordGalleryCanUndo`.

| ID | Title |
|---|---|
| `maginalia.library.showQuotes` | 引用の一覧を見る |
| `maginalia.wordGallery.open` | 言葉のギャラリーを開く |
| `maginalia.wordGallery.showOwn` / `.showQuotes` / `.showBoth` | 自分の文章の言葉を見る / 引用の言葉を見る / 両方の言葉を見る |
| `maginalia.wordGallery.arrangeByTime` / `.arrangeByLinks` | 言葉を時間の順に並べる / 言葉をつながりで並べる |
| `maginalia.wordGallery.lucky` | おまかせで 1 つ見る |
| `maginalia.wordGallery.openWord` | 言葉のくわしい内容を見る |
| `maginalia.wordGallery.openSource` | 言葉のもとを開く |
| `maginalia.wordGallery.chooseWord` / `.resetWord` | 見せる言葉を選ぶ… / 見せる言葉を自動に戻す |
| `maginalia.wordGallery.undo` | 言葉の選び直しを取り消す |
| `maginalia.wordGallery.showList` | 言葉を一覧で読む |
| `maginalia.wordGallery.toggleDrift` | 言葉の漂う動きをオン・オフ |
| `maginalia.wordGallery.clearSeen` | 見た言葉の記録を消す… |

The writing record keeps its present IDs (`maginalia.writingStats.open`, `.openTitles`, `.toggle`, `.toggleTitles`, `.toggleNotices`, `.clear`). Only where `open` and `openTitles` lead changes. Do not add a second command that opens the same section.

Keys inside the gallery: arrows pan, Tab enters the words, arrows then move to the nearest word in that direction, Enter opens the detail, Escape closes it. The slider uses the standard range keys.
