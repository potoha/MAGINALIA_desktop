# UI を「exo（エクソ）」として本体から分ける設計（案）

- 状態：設計案（コードの移動はまだしない）。2026-12-08 作成。
- 依頼（PO 2026-12-08）：機能はすべてコマンドパレットの命令として出し、UI は Linux のように着せ替えられるようにする。標準の UI は今後作る Photoshop 形式。書き方とマニフェストを公開し、AI にマニフェストを渡せばどんな UI でも作れるようにしたい。「UI は Linux の名称を踏襲して別のフォルダに入れる」「desktop ではなく、MOD と区別できる名前に」。
- 名前は **exo（エクソ）**、フォルダは `exo/`（PO 決定 2026-12-08：決定カードで shell・outer・exo から exo を選択）。内側の中身（コア）に対する「外側」という意味。
- 範囲外：見た目の作り込み、Figma（0.3.0 の刷新で別に行う）。

## 0. ひとことで（非エンジニア向け）

MAGINALIA を「中身」と「顔」に分けます。中身は文章を開く・保存する・引用を差し込む・書き出すといった **機能（コマンド）** の集まりで、顔は画面の並べ方やボタンです。顔のことを、内側の中身に対する外側という意味で **exo（エクソ）** と呼び（Linux でいう「シェル」の層）、`exo/` という別のフォルダに入れます。

- **MOD** は「機能を足す」もの（例：孫引き、詩歌）。
- **エクソ** は「顔を取り替える」もの（例：今の画面、Photoshop 形式、原稿だけの画面）。

どのエクソも、中身に触れる方法は公開した同じ約束（**エクソ・プロトコル**）だけです。標準のエクソも特別扱いしません。だから約束の説明書（手引き）とマニフェストを AI に渡せば、AI が新しいエクソを書けます。どのエクソを使っていても、コマンドパレットは必ず開けるので、機能が使えなくなることはありません。

## 1. 今の構成と、中身と顔の境目

`apps/desktop/src` を調べた結果（PR #170 の時点）：

| 場所 | 量 | 中身か顔か |
| --- | --- | --- |
| `src/*.ts`（main プロセス：ファイル・Git・書架・書き出し・OCR・MOD ホスト） | 多数 | 中身（画面を持たない） |
| `packages/*-core`・`format` | 4 つ | 中身 |
| `src/renderer/` の DOM を触らないモジュール（`command-registry`・`command-context`・`keybinding-service`・`settings-registry`・`context-menu-registry`・`document-sessions` の大半・`autosave-coordinator`・各 `*-controller`・`markdown-*-commands`・`export-renderer` など） | 約 60 ファイル | 中身（もう画面から離れている） |
| `features/*/shared`・`features/*/main` | 17 機能 | 中身 |
| `src/renderer/main.ts` | 5,284 行。DOM に触れる箇所 414。画面の HTML を一度に書き、ボタンとコマンドを結ぶ | **顔**（一部に中身の組み立てが混ざる） |
| `src/renderer/style.css`・`tokens.generated.css` | 3,055 行 | 顔 |
| `command-palette.ts`・`context-menu-surface.ts`・`utility-bar.ts`・`collector-wizard-panel.ts` | 4 ファイル | 顔（ただしパレットは「どのエクソでも出せる部品」にする） |
| `markdown-renderer.ts`（プレビュー）・`monaco-surface.ts`・`features/cm6-editor` | — | 部品（エディタとプレビューはエクソが借りて置く） |
| `features/*/renderer/register.ts` | 17 機能 | コマンドの登録（中身）と、ダイアログ（顔、15 個）が同じファイルに同居 |

わかったこと：

1. 中身はすでにほとんど画面から離れている。コマンドは `CommandRegistry` に約 170 個あり、状態は `command-context.ts` の `COMMAND_CONTEXT_KEYS`（文字列か真偽値だけ）で表されている。差し込み位置も `context-menu` の場所（`editor.selection`・`editor.caret` など）と `utility-bar` のグループで宣言されている。
2. 顔は `main.ts` の 1 か所に集中している。ここを「中身の組み立て」と「画面」に割るのが一番大きな作業。
3. 各機能のダイアログ（数字表記の確認、引用の一部挿入など）は機能ごとに自分で DOM を作っている。エクソを替えても同じ見た目で出るのは困るので、段階的に「ダイアログの中身を宣言し、描くのはエクソ」に移す。
4. 今の MOD（PR #168）は utility process で動き、画面に触れない。エクソは画面そのものなので、**MOD とは動く場所が違う**。この違いが名前を分ける理由にもなる。

## 2. 層の名前（Linux との対応）

| Linux | MAGINALIA での名前 | 中身 | 今のファイル |
| --- | --- | --- | --- |
| カーネル（kernel） | **kernel** | ファイル・Git・書架・書き出し・OCR・MOD ホスト。画面を持たない | `src/*.ts`（main）、`packages/*-core` |
| ユーザーランド（userland：coreutils などのコマンド群） | **userland** | コマンド・状態・設定・文書の管理。画面を持たない | `src/renderer/` の DOM なし部分、`features/*/shared`、各 `register.ts` のコマンド登録部分 |
| ツールキット（GTK・Qt） | **toolkit** | どのエクソも借りられる部品：エディタ、プレビュー、ダイアログ、コマンドパレット、通知 | `cm6-editor`・`markdown-renderer`・`command-palette` ほか |
| シェル（GNOME Shell・KDE Plasma。古くは「カーネルを包む殻」） | **exo** | 画面の並べ方・ボタン・パネル・ショートカットの見せ方。取り替えられる | 今は `main.ts`＋`style.css` |
| Wayland プロトコル／D-Bus | **エクソ・プロトコル**（exo protocol） | エクソが中身に触れる唯一の約束。版番号つき | 新設 |
| テーマ（GTK テーマ） | **theme** | 色と文字の大きさ。どのエクソにも効く | `features/theme`（今のまま） |
| 復旧モード／TTY | **rescue エクソ** | エクソが壊れたときに出る最小の画面（パレット＋エディタ） | 新設 |
| パッケージ（apt で入れるもの） | **MOD** | 機能を足す。画面には触れず、宣言だけを渡す | `mods/`、PR #168 |

名前の決め方（PO 2026-12-08）：

- Linux でこの層に当たるのは「シェル」（GNOME Shell など）。ただし MAGINALIA では、内側（コア）に対する「外側」がひと目でわかり、機能を足す MOD とも、アプリ名の desktop とも紛れない名前として **exo** を選んだ。
- 比べた候補：shell（Linux の用語そのもの）、outer（内と外の対比が素直だが、何の外側かが伝わりにくい）、exo（短い。採用）、window manager・compositor（受け持つ範囲が狭い・伝わりにくい）、desktop（アプリ名と紛らわしいので不可）。
- 注意：Linux の周りには exokernel（カーネルの設計の一種）や Xfce の部品 libexo という似た名前がある。手引き（§6）の冒頭で「MAGINALIA の exo は UI の層のこと」と一言断る。

## 3. フォルダ構成の案（目標の形）

```
apps/desktop/              Electron の入れ物と組み立て（init に相当）
  src/kernel/              今の src/*.ts（main プロセス）          ← 移すのは後でよい
  src/userland/            今の renderer の DOM なし部分            ← 移すのは後でよい
packages/
  format, *-core           kernel 側のライブラリ（今のまま）
  exo-protocol/            公開する約束：型（.d.ts）、マニフェストの JSON Schema、版番号
  toolkit/                 エディタ・プレビュー・ダイアログ・パレット・通知の部品
exo/                       ★ UI はここ
  classic/                 今の画面をそのまま移したもの（移行の足場。役目を終えたら消せる）
  standard/                今後の Photoshop 形式（標準。名前は後で決める）
  rescue/                  非常用（パレット＋エディタだけ）
mods/                      機能 MOD の見本（今のまま）
docs/exo-sdk/              AI に渡す手引き（§6）
```

- `exo/` の中の各エクソは、`packages/exo-protocol` と `packages/toolkit` 以外を import しない。これを**境界テスト**で守る（`features/mod-manager/boundary.test.ts` と同じやり方）。標準エクソも例外にしない。
- 使うエクソは一度に 1 つ。切り替えたら画面を読み直す（Linux でログイン時にデスクトップを選ぶのと同じ）。
- 本体に同梱するのは `classic`・`standard`・`rescue`。利用者が入れたエクソは MOD と同じく `userData/` の下に置く（§7）。

## 4. エクソが触れる口（エクソ・プロトコル）

エクソは `activate(exo, root)` を持つ 1 つの JavaScript で、`root`（画面全体の要素）と `exo`（約束の窓口）を受け取ります。窓口は次の 5 つだけです。

### 4.1 コマンド（commands）

- `list()`・`search(文字)`・`execute(id, 引数)`・`onDidChange(…)`・`keybindingFor(id)`
- 中身は今の `CommandDescriptor`（id・title・description・category・keywords・when・visibility）をそのまま出す。
- **機能はすべてコマンドとして出す**のが約束の前提。エクソが独自に機能を実装することはない（ボタンはコマンドを呼ぶだけ）。
- 今ある `command-coverage.test.ts` を広げ、「画面のボタンにしか無い操作」が無いことを確かめる。

### 4.2 状態（state）

- **文脈キー**：今の `COMMAND_CONTEXT_KEYS`（文書がある・選択がある・表の中にいる…）を `get`・`onDidChange` で読む。パスや内部オブジェクトは出さない（今の方針のまま）。
- **一覧の状態**：エクソが描くのに要るもの。開いている文書のタブ（題・未保存か・どれが前か）、Project のファイルの木、Workdesk、書架の検索結果、状態表示の文、通知、進み具合。どれも「読むだけ」の形で出し、変えるときは必ずコマンドを呼ぶ。

### 4.3 差し込み位置（slots）

機能や MOD が「ここに出したい」と宣言したものを、エクソが自分の並べ方で描く場所です。今ある宣言を名前だけ整えて使います。

| slot | 今の宣言 | 標準エクソ（Photoshop 形式）での置き場所の例 |
| --- | --- | --- |
| `panel`（脇のパネル） | `WorkbenchView`・MOD の `view`（main / secondary） | 右のドック |
| `toolbar`（道具のボタン） | `utility-bar` のグループ | 上のオプションバー・左の道具帳 |
| `context-menu.<場所>` | `editor.selection`・`editor.caret`・`editor.quote-ref` など | 右クリック |
| `status`（状態表示） | 文字数・保存状態など | 下の帯 |
| `center`（中央） | エディタ・プレビュー・Reviewer | 中央のキャンバス |
| `dialog`（問いかけ） | 各機能のダイアログ、MOD の `ui.pick / input / notify` | エクソが決める（浮き窓・脇のパネル） |

エクソは宣言を描かなければならない（描かない slot はパレットから使える、が最低線）。

### 4.4 部品（toolkit）

- `mountEditor(要素)`・`mountPreview(要素)`・`mountServiceView("reviewer", 要素)`：エディタとプレビューは中身と強く結びついているので、エクソは「置き場所を渡す」だけにする。
- `openPalette()`：どのエクソでも同じコマンドパレットが出る。エクソが独自のパレットを持ってもよいが、標準のものも必ず呼べる。
- `showDialog(宣言)`：確認・選択・入力・一件ずつの確認（数字表記の確認のような）などの型を決め、機能はダイアログの中身を宣言し、描き方はエクソが選べるようにする。

### 4.5 エクソ自身の保存とテーマ

- `storage`：パネルの幅や開閉など、エクソの好みを保存する場所（エクソごと）。今の `maginalia.workbench.layout.v1` はここへ移る。
- `theme`：テーマの色を CSS 変数で受け取る。テーマはエクソをまたいで効く。

### キーボード

ショートカットは userland の `keybinding-service` が受け持つ（どのエクソでも同じキーで同じコマンド）。エクソは「入力欄の中ではショートカットを止める」などの合図だけを返す。

## 5. マニフェストの方針

MOD と同じファイル名 `maginalia.mod.json` に `kind` を足し、管理（導入・有効/無効・削除）を MOD 管理と共通にする案を推薦します。一覧では「機能 MOD」と「エクソ」を分けて見せます。

```json
{
  "id": "dev.example.darkroom",
  "name": "暗室",
  "version": "0.1.0",
  "kind": "exo",
  "exoProtocol": "^1.0",
  "main": "index.js",
  "style": "exo.css",
  "description": "原稿を中央に置き、道具は左、パネルは右に並べるエクソ。",
  "slots": ["panel", "toolbar", "context-menu", "status", "dialog"]
}
```

- **版番号**：エクソ・プロトコルは `1.0` のような「大.小」。足すだけの変更は小を上げ、壊す変更は大を上げる。エクソは `^1.0` のように受け入れる範囲を書く。合わないエクソは起動せず、rescue エクソで立ち上がる。機能 MOD の `apiVersion` とは別に数える。
- **権限**：エクソは画面そのものなので、原稿をすべて読め、すべてのコマンドを呼べる（ここは機能 MOD と違う）。導入時に「このエクソは原稿をすべて読み、すべての操作を行えます」と警告する。エクソが中身に触れる方法はプロトコルだけで、ファイルやネットを直接触る口は渡さない（§8）。
- `slots`：描ける差し込み位置の宣言。描けない slot の機能はパレットへ回すと案内する。
- `kind` を省いたものは今までどおり機能 MOD（PR #168 のマニフェストはそのまま有効）。

## 6. AI に渡す手引き（docs/exo-sdk/）

AI に「このフォルダを読んで、こういうエクソを作って」と頼めば済む形にします。

| ファイル | 中身 | 作り方 |
| --- | --- | --- |
| `README.md` | 考え方（中身と顔、エクソと MOD の違い）、守ること、最小のエクソの作り方 | 手書き |
| `exo-protocol.d.ts` | §4 の型 | `packages/exo-protocol` から生成 |
| `manifest.schema.json` | §5 のスキーマ | 同上 |
| `commands.json` | 全コマンドの id・題・説明・分類・when | **CommandRegistry から自動生成**（機能が増えると手引きも自動で増える） |
| `context-keys.md`・`slots.md` | 状態と差し込み位置の一覧と意味 | 一部自動生成 |
| `examples/minimal/` | パレットとエディタだけの 50 行ほどのエクソ | 手書き（rescue エクソと同じもの） |
| `PROMPT.md` | AI への頼み方の雛形（「○○のような画面を、プロトコルだけを使って」） | 手書き |

生成物はリリースごとに作り直し、`commands.json` の差分で「この版で増えた機能」がわかるようにする。

## 7. 既存の MOD 基盤（PR #168）との関係

| | 機能 MOD（PR #168） | エクソ（この設計） |
| --- | --- | --- |
| 役割 | 機能を足す | 顔を取り替える |
| 動く場所 | utility process（画面に触れない） | 画面（renderer） |
| 本体に渡すもの | 宣言（command・context-menu・utility-bar・view・transform） | 画面そのもの |
| 本体から受け取るもの | `api.editor`・`ui`・`storage`・`registerTransform`（権限つき） | エクソ・プロトコル（§4） |
| 同時に使える数 | いくつでも | 1 つ |
| 置き場所 | `userData/mods/<id>/` | `userData/exo/<id>/`（同梱は `exo/`） |
| 管理 | MOD 管理（導入・有効/無効・ごみ箱へ削除・導入時の警告） | 同じ仕組みを使う。「有効」は「使うエクソを選ぶ」になる |

- 機能 MOD が出す command・context-menu・utility-bar・view は、エクソの slot にそのまま流れる。だから**機能 MOD はどのエクソでも動く**。
- 整形フック（`export.quote`・`export.document`）は kernel／userland の話で、エクソとは無関係。
- MOD の `ui.pick / input / notify` は §4.4 の `showDialog` で描く。エクソが描き方を決める。
- 使っているエクソは `userData/mods-state.json` に `activeExo` として記録する案。

## 8. 安全について

- 同梱のエクソは信頼する。
- 利用者が入れたエクソ（AI に書かせたものを含む）は、画面を持つ以上、原稿を読める。そこで：
  1. 導入時の警告（§5）。
  2. エクソには preload の生の窓口（`window.maginalia`）を見せず、プロトコルの窓口だけを渡す。そのために、最初の段階では userland が窓口を受け取ってからエクソを読み込み、エクソのコードが import できるのはプロトコルと toolkit だけにする（境界テストと読み込み時の確認）。
  3. もっと強く分ける方法（エクソを別の枠（iframe）に入れ、メッセージだけでやり取りする）は、配布されたエクソを他人から入れる場面が増えたら検討する。エディタの入力が枠をまたぐため作り直しが大きい。
- エクソの起動に失敗した・版が合わない・起動中に Ctrl+Shift+Alt+R を押した、のいずれかで rescue エクソに落ちる。rescue からはエクソの切り替えと MOD 管理ができる。

## 9. 移行の段取り（コードの移動は承認後）

1. `packages/exo-protocol` に型だけを作る（中身は今のクラスをそのまま包む）。境界テストを用意する。
2. `main.ts` を「中身の組み立て（userland）」と「画面（`exo/classic`）」に割る。見た目は変えない。ここが一番大きく、実機確認が要る。
3. `command-palette`・エディタ・プレビュー・ダイアログの土台を `packages/toolkit` へ移す。
4. `exo/rescue` を作り、切り替えの仕組み（`activeExo`）と失敗時の落ち先を入れる。
5. 各機能のダイアログを宣言型に移す（15 個。1 つずつでよい）。
6. `docs/exo-sdk/` を生成する仕組みを作り、AI に最小のエクソを書かせて動くか確かめる。
7. ここまでできたら、Figma の刷新で `exo/standard`（Photoshop 形式）を作る。

`src/kernel/`・`src/userland/` へのファイルの引っ越しは、名前を揃えるだけなので急がない（差分が大きく、ほかの PR とぶつかるため）。

## 10. 決めてほしいこと

| # | 内容 | 推薦 |
| --- | --- | --- |
| D-EXO-01 | UI の層とフォルダの名前 | **決定**：`exo`／`exo/`（PO 2026-12-08） |
| D-EXO-02 | マニフェスト | MOD と同じ `maginalia.mod.json` に `"kind": "exo"` を足し、管理を共通にする |
| D-EXO-03 | 人が入れたエクソの安全 | 最初は「導入時の警告＋プロトコルの窓口だけを渡す」。枠（iframe）で分けるのは配布が増えたら |
| D-EXO-04 | 今の画面の扱い | `exo/classic` としてそのまま移し、Photoshop 形式ができるまでの標準にする |
| D-EXO-05 | 標準エクソの名前 | 未定（GNOME や KDE のように名前を付けるか、`standard` のままか） |
