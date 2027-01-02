# Commands

The command layer rules 1 to 6 of [004](../../004-integrated-review/contracts/commands.md) apply here unchanged.

Context keys: `libraryVisible`, `libraryHasSelection`, `libraryHasDetail`, `libraryTagsWritable`, `libraryCanUndoTags`, `editorHasTarget` (an open manuscript with a remembered caret).

| ID | Title |
|---|---|
| `maginalia.library.open` | ライブラリを開く |
| `maginalia.library.showCards` / `.showTable` / `.showBooks` | カードで見る / 表で見る / 本ごとに見る |
| `maginalia.library.sort` | 並び順を変える… |
| `maginalia.library.search` | ライブラリを探す |
| `maginalia.library.openQuote` | 引用のくわしい内容を見る |
| `maginalia.library.toggleSelection` | 引用を選ぶ・選択を外す |
| `maginalia.library.filter` | 絞り込む…（タグ・種類・本・Project・出版年・入れた日を選ぶ） |
| `maginalia.library.showUntagged` / `.showUnused` / `.showWithMemo` | タグなしを見る / まだ使っていない引用を見る / メモありを見る |
| `maginalia.library.toggleTagMode` | タグの絞り込みを「全部」と「どれか」で切り替える |
| `maginalia.library.clearFilters` | 絞り込みを外す |
| `maginalia.library.applyFilter` | 残した絞り込みを使う… |
| `maginalia.library.saveFilter` / `.manageFilters` | 絞り込みを残す… / 残した絞り込みを整理… |
| `maginalia.library.selectAll` / `.clearSelection` | すべて選ぶ / 選択をやめる |
| `maginalia.library.addTag` / `.removeTag` | 選んだ引用にタグを付ける… / タグを外す… |
| `maginalia.library.manageTags` | タグを整理… |
| `maginalia.library.renameTag` / `.mergeTags` / `.deleteTag` | タグの名前を変える… / タグを一つにまとめる… / タグを消す… |
| `maginalia.library.undo` | タグの操作を取り消す |
| `maginalia.library.insert` | 選んだ引用を原稿に入れる |
| `maginalia.library.correct` | 引用の誤りを直す… |
| `maginalia.library.copy` | 出典付きでコピー |
| `maginalia.library.openSource` | 元の写真やページを開く |
| `maginalia.library.openUse` | 使った原稿を開く… |

Keys inside the view: arrows move, Space selects, Enter opens the detail, Ctrl+A selects all shown, Ctrl+Z undoes a tag operation only when the focus is in the library and not in a text field.
