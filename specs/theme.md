# トークン基盤とテーマ

- 機能の略称：THM（要件 ID の接頭辞）
- 追加バージョン：v0.2.3
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.3 = トークン基盤、テーマ変更、テーマエディタ（同梱）、プリセット。「テーマ CSS で記述できることは、おおむね変更可能とする」。トークンは Figma MCP の `get_variable_defs` から tokens JSON に落とす、D-04 = B）。`plan/23` Phase E（テーマトークン経由の配色）。Issue #113、#56。
- デザイン：Figma `UAsUl5Yj1TuXJTPr4H1PwZ`（Page "Foundations"）。色 14、角丸 4、余白 6、文字 6 の Variables を 2026-12-05 に `get_variable_defs` で読んだ。テーマ画面の Figma 設計は無い（下の「未決事項」）。
- 土台：設定パネル v0.2.2（PR #155、ブランチ `feat/settings-panel-0.2.1`）の上に積む。テーマカテゴリは SET-13 のプレースホルダを置き換える。
- 実装ブランチ：`claude/project-thread-ukg19c`

## 設計

### 1. トークンの流れ
```
Figma Variables ──(get_variable_defs, エージェント)──▶ apps/desktop/design/tokens/core.tokens.json   （W3C Design Tokens 形式）
                                                    apps/desktop/design/tokens/roles.tokens.json  （役割色、下記）
        └──(npm run tokens:build, 依存なし・ネットワークなし)──▶ src/renderer/tokens.generated.css
                                                                src/features/theme/shared/tokens.generated.ts
```
- 中核の色（core）17 個：Figma の 14 色に、既存 CSS の値から `success`・`on-emphasis`・`shadow` を足した。寸法は px で持ち、生成時に rem（÷16）にする。`size/focus-ring` だけは px のまま（`04-design-points.md` §1 の単位規則）。
- 役割色（roles）71 個：0.2.2 の `style.css` と `settings-panel.css` に直書きされていた色 302 箇所を、用途ごとの名前に置き換えた。値は 0.2.2 の値そのまま。各役割色は「中核の色からの導き方」（`color-mix` の比率）を持つ。
- 初回セットアップ画面（`body.first-run-mode` の範囲）とブランドの蛍光色は置き換えていない（テーマの対象外）。

### 2. テーマの適用
- 既定の「紙」テーマは何も上書きしない。生成 CSS の `:root` が 0.2.2 の値なので、見た目は 0.2.2 と同じ。
- それ以外のテーマは、中核の色を `<style id="maginalia-theme-tokens">` に書き、`<html data-theme-derive="roles">` を立てる。役割色は中核の色から導かれる。
- テーマの追加 CSS は `<style id="maginalia-theme-css">` に入れる（アプリの CSS より後ろ）。
- `color-scheme` をテーマの明暗に合わせる（スクロールバーなどのネイティブ部品）。
- エディタ（CodeMirror）は色トークンを CSS で直接読むので、テーマ側の専用の処理はない（Monaco 用の橋渡しは #72 で撤去）。
- 次回起動時のちらつきを抑えるため、適用したテーマを localStorage にキャッシュし、テーマファイルを読む前に塗る（正本はファイル）。

### 3. 保存
- `userData/themes/themes.json`：`{version:1, activeThemeId, themes:[{id, name, scheme, colors, css}]}`。UTF-8、絶対パスを含まない。書き込みは一時ファイル → rename。
- 壊れたファイルは `themes.json.corrupt-<時刻>` に退避して既定で起動し、通知する。新しい版が書いたファイル（version > 1）は上書きしない（読み取り専用で起動）。
- 共有用のファイル `*.maginalia-theme.json`：`{format:"maginalia-theme", version:1, theme:{name, scheme, colors, css}}`。id もパスも含まない。

### 4. モジュール境界
```
apps/desktop/src/features/theme/
  manifest.ts      コマンド
  shared/          tokens.generated.ts, theme-schema.ts, builtin-themes.ts, contrast.ts, theme-css.ts, ipc-contract.ts, preload-api.ts
  main/            theme-main.ts（ストア、ファイルダイアログ、IPC 登録。送信元を検証し、検証関数が無ければ全要求を拒否）
  renderer/        theme-engine.ts, theme-service.ts, theme-category.ts（設定パネルのカテゴリ）, register.ts, theme.css
```
- 既存ファイルへの変更：`renderer/main.ts` は `registerTheme(...)` の呼び出し 1 行と、`registerSettingsPanel` への `extraCategories` 1 行（と import 1 行）。`src/main.ts` は `registerThemeMain(...)` 1 行（と import）。`src/preload-api.ts` は公開 1 行と型 1 行。`style.css` は色の置き換え（値は不変）と生成 CSS の `@import`。
- 設定パネル側の変更：`registerSettingsPanel` に `extraCategories`（他モジュールのカテゴリを受け取る）と `openCategory()` を追加。id が `theme` のカテゴリがあれば SET-13 のプレースホルダを出さない。

## 要件

### THM-01 トークンを 1 コマンドで再生成できる
- 受け入れ条件：`npm run tokens:build`（apps/desktop）で、tokens JSON から CSS 変数と TS の一覧が生成される。生成物がずれていると `npm run tokens:check` と単体テストが失敗する。生成はネットワークも外部パッケージも使わない。中核の色は Figma の Foundations の値と一致する。
- 関連コード：`scripts/build-tokens.mjs`（`generateTokens`、`readTokenSources`、`TOKEN_OUTPUTS`）、`design/tokens/core.tokens.json`、`design/tokens/roles.tokens.json`、`renderer/tokens.generated.css`、`features/theme/shared/tokens.generated.ts`
- テスト：`features/theme/shared/tokens.test.ts`
- 状態：検証済み

### THM-02 既定テーマ（紙）の見た目は 0.2.2 と変わらない
- 受け入れ条件：直書きの色をトークンに置き換えても、既定の「紙」テーマでは、すべての色の値が 0.2.2 と同じ。
- 関連コード：`renderer/style.css`、`features/settings-panel/renderer/settings-panel.css`、`features/theme/renderer/theme-engine.ts`（`createThemeEngine`）
- テスト：`features/theme/shared/tokens.test.ts`、`features/theme/renderer/theme-engine.test.ts`。NOT VERIFIED：紙テーマの色が 0.2.2 とすべて同じであること（版を並べてスクリーンショットを比べる。過去の確認は備考）
- 状態：検証済み
- 備考：置き換え後の CSS のトークンを紙テーマの値に戻すと、置き換え前の CSS と文字列として一致することを確認した（作業時のスクリプト、2026-12-05）。Electron（Linux、Xvfb）で、ベース `0adc299` と本ブランチのメイン画面のスクリーンショットがピクセル単位で一致し、設定タブの差はナビの「テーマ」項目だけだった。Windows 実機は未確認。

### THM-03 テーマの切り替えがすぐに反映され、再起動後も保持される
- 受け入れ条件：テーマを選ぶと、再起動なしで画面全体（ワークベンチ、設定パネル、コマンドパレット、Collector ウィザード、エディタ）に反映される。選んだテーマは再起動後も適用される。
- 関連コード：`features/theme/renderer/theme-service.ts`（`createThemeService`）、`features/theme/renderer/theme-engine.ts`（`createThemeEngine`）、`features/theme/main/theme-main.ts`（`createThemeStore`、`registerThemeMain`）
- テスト：`features/theme/renderer/theme-service.test.ts`、`features/theme/renderer/theme-engine.test.ts`、`features/theme/main/theme-main.test.ts`。NOT VERIFIED：画面全体への反映と、再起動後の適用（アプリで切り替えて再起動する）
- 状態：検証済み
- 備考：Electron（Linux、Xvfb）で、夜テーマへの切り替え、自作テーマの保存、再起動後の保持を確認した。Windows 実機は未確認。

### THM-04 同梱のプリセット
- 受け入れ条件：「紙（既定）」「古書」「夜」（暗い）「墨（高コントラスト）」の 4 つを同梱する。どれも THM-07 のコントラストの組み合わせをすべて満たす。
- 関連コード：`features/theme/shared/builtin-themes.ts`（`BUILTIN_THEMES`）、`features/theme/shared/contrast.ts`（`checkContrast`）
- テスト：`features/theme/shared/theme-schema.test.ts`、`features/theme/shared/natural-contrast.test.ts`
- 状態：検証済み
- 備考：役割色は中核の色から機械的に導くため、紙以外のテーマで一部の部品の色合いが意図と違う可能性がある（実機での目視が必要）。

### THM-05 設定パネルのテーマカテゴリ
- 受け入れ条件：設定パネルの左のカテゴリに「テーマ」が選択可能な状態で表示される（SET-13 のプレースホルダは出ない）。プリセットはラジオグループで、クリック・矢印キーで選ぶとすぐ適用される。
- 関連コード：`features/theme/renderer/theme-category.ts`（`createThemeCategory`）、`features/settings-panel/renderer/panel/view-model.ts`（`THEME_CATEGORY_PROVIDER_ID`）、`features/settings-panel/renderer/register.ts`（`extraCategories`）
- テスト：`features/theme/renderer/theme-service.test.ts`、`features/theme/renderer/theme-engine.test.ts`。NOT VERIFIED：ラジオグループのクリックと矢印キー、SET-13 のプレースホルダが出ないこと（DOM の単体テストは無い。アプリで操作する）
- 状態：検証済み
- 備考：Electron（Linux、Xvfb）でクリックによる選択を確認した。矢印キー、スクリーンリーダーの読み上げは未確認。

### THM-06 テーマの追加 CSS
- 受け入れ条件：テーマに任意の CSS を書け、アプリの CSS の後ろに適用される（トークンや任意のセレクタを上書きできる）。`@import`、`data:` 以外の `url()`、CSS のエスケープ（`\72` など）、`data:` 以外を含む `image-set()` は無効化され、その旨が通知される。64 KiB を超える部分は切り捨てる。
- 関連コード：`features/theme/shared/theme-css.ts`（`sanitizeThemeCss`）、`features/theme/renderer/theme-engine.ts`（`createThemeEngine`）
- テスト：`features/theme/shared/theme-schema.test.ts`、`features/theme/renderer/theme-engine.test.ts`
- 状態：検証済み
- 備考：エスケープを一律に無効化するため、`content: "\2014"` のような正当な書き方も効かなくなる（制限）。

### THM-07 テーマエディタ
- 受け入れ条件：テーマカテゴリで、現在のテーマを元に、テーマ名、明暗、中核の色 17 個（カラーピッカーと #rrggbb の入力）、追加 CSS を編集できる。編集はその場で画面全体にプレビューされ、保存するまで残らない。「編集を破棄」で元に戻る。読みやすさ（コントラスト比）の一覧が、基準（文字 4.5:1、UI 部品 3:1）を下回る組み合わせを示す。「新しいテーマとして保存」で自作のテーマとして保存して適用し、自作のテーマは「上書き保存」と「削除」（その場で確認）ができる。同梱のテーマは上書き・削除できない。
- 関連コード：`features/theme/renderer/theme-category.ts`（`createThemeCategory`、`suggestedNewName`、`draftsEqual`）、`features/theme/renderer/theme-service.ts`（`createThemeService`）、`features/theme/shared/contrast.ts`（`checkContrast`、`CONTRAST_PAIRS`）
- テスト：`features/theme/renderer/theme-service.test.ts`、`features/theme/shared/theme-schema.test.ts`。NOT VERIFIED：テーマエディタの画面（入力、破棄、その場の削除確認。アプリで操作する）
- 状態：検証済み
- 備考：Electron（Linux、Xvfb）で、色の変更のプレビューと「新しいテーマとして保存」を確認した。

### THM-08 保存ファイルの扱い
- 受け入れ条件：テーマの設定は `userData/themes/themes.json` に保存され、絶対パスを含まない。壊れたファイルは退避して既定で起動し、通知する。読めないテーマだけを除いて読み込み、通知する。新しい版のファイルは上書きしない。保存の失敗は通知し、画面のテーマは維持する。
- 関連コード：`features/theme/main/theme-main.ts`（`createThemeStore`）、`features/theme/shared/theme-schema.ts`（`parseThemesFile`、`validateThemesFile`）
- テスト：`features/theme/main/theme-main.test.ts`、`features/theme/shared/theme-schema.test.ts`、`features/theme/renderer/theme-service.test.ts`
- 状態：検証済み

### THM-09 テーマの書き出しと読み込み
- 受け入れ条件：テーマを `*.maginalia-theme.json` に書き出せる。読み込むと自作のテーマとして追加され、適用される。パスはレンダラーに渡らない。ファイル名はテーマ名から main 側で作る。4 MiB を超えるファイル、フォルダ、別形式のファイル、新しい版のファイルは読み込まない。
- 関連コード：`features/theme/main/theme-main.ts`（`createThemeFileHandlers`）、`features/theme/renderer/theme-service.ts`（`createThemeService`）
- テスト：`features/theme/main/theme-main.test.ts`、`features/theme/renderer/theme-service.test.ts`。NOT VERIFIED：OS のファイルダイアログ（実機で書き出して読み込む）
- 状態：検証済み
- 備考：OS のファイルダイアログは実機未確認。

### THM-10 コマンドと独立モジュール
- 受け入れ条件：テーマの操作はすべてコマンド ID を持ち、コマンドパレットから実行できる（`maginalia.theme.open`、`maginalia.theme.next`、`maginalia.theme.use-paper` / `use-old-book` / `use-night` / `use-ink`、`maginalia.theme.export`、`maginalia.theme.import`）。機能は `features/theme/` に閉じ、既存ファイルへの追加は登録の呼び出しだけ（上の「モジュール境界」）。
- 関連コード：`features/theme/manifest.ts`（`THEME_COMMANDS`）、`features/theme/renderer/register.ts`（`registerTheme`）
- テスト：`features/theme/boundary.test.ts`、`preload-api.test.ts`。NOT VERIFIED：各コマンドがパレットから実行できること（アプリで実行する）
- 状態：検証済み
- 備考：自作テーマごとのコマンドは作っていない（`maginalia.theme.next` とテーマカテゴリで選ぶ）。

## 実機確認（2026-12-07）
Product Owner が Windows 実機で `docs/handoff/0.2.3-theme-human-notes.ipynb` を実行し、ビルド `c948abe` で全項目 PASS（自動 T1〜T5・Z1・Z2、人間 h1〜h5）。隔離した userData で起動し、本物のプロファイルに変化は無かった。

## 決定事項（Product Owner、2026-12-07）
1. 暗いテーマ（D-06）：「夜」を 0.2.3 に同梱する（keep）。
2. テーマ画面の Figma 設計：実装を基準に後で Figma に起こす（later）。
3. 文字（本文・UI のフォント、文字サイズ）：テーマには入れず、D-05 の決定後に #56 で扱う（later）。

## 残る制限
1. 初回セットアップ画面は紙テーマ固定のまま。
2. Reviewer（別の WebContentsView）はテーマに追従しない。
