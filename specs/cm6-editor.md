# CodeMirror エディタ（opt-in）とライブプレビュー

- 機能の略称：EDT（要件 ID の接頭辞）
- 追加バージョン：v0.2.5
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.5 = CM6 差し替え版（opt-in）と特殊記法。関門：日本語 IME、引用挿入のプレビュー、#120 の特殊記法、オートペア。不合格なら別のエディタを検討。D-01 = A、D-09 = (a)）。Issue #77（spike の候補 C）、#72。
- 0.2.6 で Live Preview を既定にするかを判断する（実機の IME 検収は人手）。
- 追加の要望（Product Owner、2026-12-07 11:08 JST）：Python の記法や数学の論文のような、アウトラインの階層に合わせた自動字下げ（オン・オフできる）。
- 実装ブランチ：`claude/project-thread-96v1lx`

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-EDT-01 既定のエディタ | 0.2.5 は Monaco のまま。CodeMirror は設定・パレットで選ぶ試験版 | 2026-12-07（plan/31 の opt-in） |
| D-EDT-02 切り替えの反映 | 再起動なしですぐ切り替える。文書と選択範囲は引き継ぎ、元に戻す履歴は新しいエディタで空から始まる | 2026-12-07（エージェント案、要確認） |
| D-EDT-03 アウトライン字下げの規則と既定 | 見出し（レベル n）は n−1 段、その下の本文は n 段。1 段 = 1.5em。表示だけでファイルは変えない。CodeMirror では既定でオン | 2026-12-07（エージェント案、要確認） |
| D-EDT-04 ライブプレビューの既定 | CodeMirror ではオン。オフにすると Markdown をそのまま見せる（Raw） | 2026-12-07 |
| D-EDT-05 縦書き | CodeMirror の縦書き編集は 0.2.5 では扱わない（横書きのみ）。縦書きの見た目は従来の Preview と書き出しで確かめる | 2026-12-07（既知の制限） |

## 設計
- `features/cm6-editor/`（独立モジュール。`renderer/main.ts` には `createEditorSurface(...)` と `registerCm6Editor(...)` の 2 か所だけ）。
- `SwitchableWritingSurface`：WritingController が持つ唯一の WritingSurface。中身を Monaco と CodeMirror で入れ替える。
- `CodeMirrorMarkdownSurface`：WritingSurface の実装。位置はファイルの文字列（実際の改行コード、BOM は Monaco と同じくメタデータ扱い）の UTF-16。CodeMirror の内部（改行 1 文字）との対応は `shared/offsets.ts`。`applyEdit` 1 回 = 元に戻す 1 回。
- 依存：`@codemirror/state` `view` `commands` `language` `lang-markdown` `autocomplete` `search`、`@lezer/markdown`（いずれも MIT、版は固定）。レンダラーに同梱され、外部通信なし。
- 設定の保存：`localStorage` の `maginalia.editor.preferences.v1`（起動時に同期的に読み、最初の文書の前にエディタを作るため）。設定パネルの「エディタ」カテゴリに 3 項目（Settings Registry 経由でユーザー設定ファイルとも同期）。

## 要件

### EDT-01 WritingSurface 契約
- 受け入れ条件：開く→無編集→保存でバイト一致（BOM・CRLF・マーカーを保つ）。1 文字の編集の差分はその箇所だけ。引用挿入・同期ブロック挿入・特殊記法のコマンドは、Monaco と同じ WritingController の経路（stale protection つき）で動く。
- テスト：`shared/shared.test.ts`（位置の対応）、Electron スモーク `test/editor-cm6-smoke.mjs`（バイト一致）。

### EDT-02 エンジンの切り替え
- 設定 `maginalia.editor.engine`（`monaco` / `codemirror`）とコマンド `maginalia.editor.toggleEngine`。
- 受け入れ条件：切り替えても文書と選択範囲が残り、未保存の変更も失わない。戻しても同じ。
- テスト：`renderer/switchable-surface.test.ts`、Electron スモーク。

### EDT-03 ライブプレビュー
- 設定 `maginalia.editor.live-preview`、コマンド `maginalia.editor.toggleLivePreview`。
- 受け入れ条件：見出しの `#`、強調の `*`、コードの `` ` ``、リンクの `[` `](URL)` を隠して見た目を付ける。カーソル・選択が触れている要素だけ記号を見せる。引用ブロック・コードフェンスに行の見た目を付ける。オフで Markdown をそのまま見せる。ファイルは変えない。
- テスト：Electron スモーク。

### EDT-04 MAGINALIA の記法の表示と編集単位
- 受け入れ条件：QuoteRef のマーカーは解決した引用文（「…」と出典）を出す 1 つの部品になり、1 回の Backspace で丸ごと消え、1 回の元に戻すで戻る。解決できないときは「〔引用：未解決〕」。同期ブロックのマーカーも 1 つの部品（「⧉ 同期ブロック：対象」）。特殊記法（SYN-07）を表示する。
- 引用の解決は従来の Preview と同じ Reviewer への問い合わせ（マーカーの組が変わったときだけ、300ms 待って）。
- テスト：`renderer/quote-preview.test.ts`、Electron スモーク（Reviewer なしの状態で、部品・削除・元に戻す）。解決済みの引用文の見た目は NOT VERIFIED（Reviewer を立てたスモークは未作成）。

### EDT-05 括弧の自動補完と日本語 IME
- 受け入れ条件：ASCII の `(` `[` `{` `"` は閉じ括弧を補う。日本語の 「『（【〈《〔［｛“‘ は、IME の確定後に閉じ括弧を補う（変換中は何も変えない）。確定した文字列が開き括弧で始まり、閉じ括弧を含まないときに補う。補った閉じ括弧の直前で Enter を押すと、改行せずに閉じ括弧の後ろへ出る。空の組で Backspace を押すと両方消える。補った閉じ括弧を IME で打つと二重にならない。
- テスト：`shared/shared.test.ts`、Electron スモーク（Chromium の IME 合成 `Input.imeSetComposition` で「→ あいう → 愛う と変換・確定し、「愛う」になり、Enter で外へ出ることを確認）。
- 実機: 未確認（Windows の Microsoft IME・Google 日本語入力での確認は 0.2.5 の関門。人手で行う）

### EDT-06 アウトラインの字下げ
- 設定 `maginalia.editor.outline-indent`、コマンド `maginalia.editor.toggleOutlineIndent`。
- 受け入れ条件：D-EDT-03 の規則で字下げして表示する。front matter とコードフェンスの中の `#` は見出しとみなさない。オフで字下げしない。ファイルは変えない。
- テスト：`shared/shared.test.ts`、Electron スモーク。

### EDT-07 検索・置換と元に戻す
- 受け入れ条件：Ctrl+F・Ctrl+H（既存のコマンド）で CodeMirror の検索パネルが開く。元に戻す・やり直しは既存のコマンド（Ctrl+Z・Ctrl+Y／Ctrl+Shift+Z）で動く。キーの割り当て変更は従来どおり。
- テスト：Electron スモーク（元に戻す）。検索パネルは NOT VERIFIED。

### EDT-08 独立モジュール
- 受け入れ条件：Electron・Node を読み込まない。shared は DOM・エディタに依存しない。`renderer/main.ts` の追加は登録の呼び出しだけ（＋キー処理でエディタ内と判定するセレクタに `.maginalia-cm6` を追加）。
- テスト：`features/cm6-editor/boundary.test.ts`

## 既知の制限
- 縦書き編集（D-EDT-05）。
- 表はライブプレビューでも Markdown のまま（表の見た目の編集は従来の Preview）。画像は記号のまま。
- 旧来の Preview（Edit／Preview の切り替え）は残る。CodeMirror でも Preview に切り替えられる。
- macOS・Linux の実機：NOT VERIFIED（Linux のコンテナでの Electron スモークのみ）。
- 長文（20 万字）の入力遅延：NOT VERIFIED。
