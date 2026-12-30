# @maginalia/toolkit

どの exo も借りられる部品。設計: `docs/design/ui-exo-layers.md` §2。`packages/exo-protocol` 以外を import しない。

- `functions.ts`: 機能の置き場所の表（メニュー名と組）。natural のメニューと「機能の一覧」、simple の「すべての機能」はここから作る。新しい命令は自動で並ぶ。
- `words.ts`: core が英語で名付けている命令と保存状態の、日本語の言い換え。
- `messages.ts`: 書き出しの結果など、core が英語で返す知らせの言い換え。
- `run.ts`: 命令を実行し、できなかったときに理由を伝える。

`exo/natural` にあったものを、2 つ目の exo（simple）を作るときに移した。
