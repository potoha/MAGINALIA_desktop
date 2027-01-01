# 仕様書 索引（v0.3.0、下書き）

**下書きです。** ユーザーが確認してから正本にします。「検証済み」の状態は、最終チェックで「満たす」と判定された後にだけ付けます。2027-01-01 時点の行は 439 件（実装済み 343、検証済み 78、廃止 18。実装済みには「実装済み（EDT-18）」の 1 件を含む）。2026-11-25 の最終チェックでは、9 件（WIZ-02・04・05・07、INS-05、COL-13、LIC-01〜03）を検証済みにした。LIC-04 は、このリポジトリの分だけ実装済みで、Collector リポジトリの MIT 表記は未確認。2026-12-28 に、2026-12-09 の Collector 縮小に合わせて COL・WIZ・INS を書き直した。作りが変わった WIZ-04・07、INS-05、COL-13 は実装済みに戻し、WIZ-05 は廃止にした。

- 基準：アプリの版 0.3.0。仕様とコードの対応は、ブランチ `refactor/spec-trace-shelf`（起点は `refactor/spec-kit-baseline` の `0de750b`）で 2027-01-01 に確かめた。ライセンスは AGPL-3.0-or-later。
- 状態の種類：未着手 / 実装済み / 検証済み / 廃止
- 「実機: 未確認」の要件は、受け入れ条件の下にその旨を書いている。実機の確認記録は、2026-11-25 の受入試験（インストール・初回セットアップ・ウィザード・アンインストール。Vivaldi を含む）、COL-17 の Edge の項目（2026-11-22）、COL-16・INS-06 のビルド検証（ローカル）。詳細は final-check-input-2026-11-25.md。
- 各ファイル末尾の「要確認」に、コードと文書の食い違いを列挙した。仕様本文には書いていない。対応づけ（2026-12-31〜2027-01-01）で見つけた食い違いと不具合は specs/002-spec-code-traceability/findings.md。

- コマンドから要件を引く表は specs/commands.md。BED・PRJ・OUT・LNK・VER・SLF・WBN は、2026-12-29 に今のコードから書き起こした要件で、名前を挙げたテストの先頭にも要件 ID が書いてある。
- 要件ごとのコードとテストは、各仕様書の「関連コード」「テスト」欄（表型は末尾の「対応」）。ファイルかコマンド ID からは `node apps/desktop/scripts/spec-trace.mjs <ファイルかコマンド ID>` で引く。
- `apps/desktop/src/renderer/spec-command-coverage.test.ts` が、この索引・commands.md・コードのずれを見つける。

| 要件ID | 概要 | 機能ファイル | 状態 |
| --- | --- | --- | --- |
| COL-01 | Host の manifest と登録先（HKCU の Chrome・Edge キー）の固定値 | specs/collector.md | 実装済み |
| COL-02 | 登録（インストーラ） | specs/collector.md | 実装済み |
| COL-03 | 修復 | specs/collector.md | 廃止 |
| COL-04 | 起動時の自動更新 | specs/collector.md | 廃止 |
| COL-05 | 解除 | specs/collector.md | 廃止 |
| COL-06 | 解除の取り消し | specs/collector.md | 廃止 |
| COL-07 | 状態の判定（読むだけ） | specs/collector.md | 実装済み |
| COL-08 | 自己確認 | specs/collector.md | 廃止 |
| COL-09 | Host の host_info と接触記録 | specs/collector.md | 実装済み |
| COL-10 | 保存先の設定と解除 | specs/collector.md | 実装済み |
| COL-11 | 通知と α1 からの移行通知 | specs/collector.md | 廃止 |
| COL-12 | テスト起動での連携の無効化 | specs/collector.md | 廃止 |
| COL-13 | IPC は意図だけを送る | specs/collector.md | 実装済み |
| COL-14 | コマンドとメニュー | specs/collector.md | 実装済み |
| COL-15 | ブラウザーの組織ポリシー | specs/collector.md | 廃止 |
| COL-16 | 拡張機能の固定（pin）と同梱の検証 | specs/collector.md | 実装済み |
| COL-17 | ブラウザー表（Chrome・Edge・Vivaldi） | specs/collector.md | 実装済み |
| WIZ-01 | ウィザードの開き方 | specs/wizard.md | 実装済み |
| WIZ-02 | 初回セットアップ完了画面からの任意の案内 | specs/wizard.md | 検証済み |
| WIZ-03 | 手順の構成と進捗表示 | specs/wizard.md | 実装済み |
| WIZ-04 | ブラウザーの選択（Chrome・Edge・Vivaldi） | specs/wizard.md | 実装済み |
| WIZ-05 | おすすめと初期選択 | specs/wizard.md | 廃止 |
| WIZ-06 | 既定ブラウザー別の案内文 | specs/wizard.md | 廃止 |
| WIZ-07 | ボタンの並び順 | specs/wizard.md | 実装済み |
| WIZ-08 | 登録の結果表示 | specs/wizard.md | 廃止 |
| WIZ-09 | policy でブロックされた場合（D074） | specs/wizard.md | 廃止 |
| WIZ-10 | 保存先の確認（手順 1） | specs/wizard.md | 実装済み |
| WIZ-11 | 拡張機能の読み込み案内（手順 2） | specs/wizard.md | 実装済み |
| WIZ-12 | 接続の確認（手順 3） | specs/wizard.md | 実装済み |
| WIZ-13 | キーボード操作とアクセシビリティ | specs/wizard.md | 実装済み |
| INS-01 | インストーラの形式と識別 | specs/installer.md | 実装済み |
| INS-02 | コード署名なし（未署名） | specs/installer.md | 実装済み |
| INS-03 | Desktop ショートカット（任意） | specs/installer.md | 実装済み |
| INS-04 | アンインストール時の Collector 連携の後始末 | specs/installer.md | 実装済み |
| INS-05 | アンインストール時のデータの保持 | specs/installer.md | 実装済み |
| INS-06 | Collector の同梱 | specs/installer.md | 実装済み |
| INS-07 | 更新のときに動いている Host を止める | specs/installer.md | 実装済み |
| INS-08 | アプリの部品をインストール中にダウンロードする | specs/installer.md | 実装済み |
| INS-09 | 文字認識（NDLOCR-Lite）を選んだ人だけがダウンロードする | specs/installer.md | 実装済み |
| INS-10 | 取扱説明書を GitBook で開き、つながらないときは同梱の HTML を開く | specs/installer.md | 実装済み |
| LIC-01 | Desktop のライセンスは AGPL-3.0-or-later | specs/license.md | 検証済み |
| LIC-02 | 貢献者同意（CLA 相当）を置く | specs/license.md | 検証済み |
| LIC-03 | TRADEMARKS（名称・ロゴの扱い） | specs/license.md | 検証済み |
| LIC-04 | Collector（別リポジトリ）の MIT の扱い | specs/license.md | 実装済み |
| REV-01 | 取り込み画面の文言は「スマホ」と書く | specs/reviewer.md | 実装済み |
| REV-02 | ページ画像の回転 API | specs/reviewer.md | 実装済み |
| REV-03 | 回転に合わせた座標の変換 | specs/reviewer.md | 実装済み |
| REV-04 | 画像ファイルの扱い（元画像を残し .rotated/ に複製） | specs/reviewer.md | 実装済み |
| REV-05 | 回転すると文字認識の結果を無効にする | specs/reviewer.md | 実装済み |
| REV-06 | 回転できないときは変更せずに断る | specs/reviewer.md | 実装済み |
| REV-07 | 回転の画面（ボタン・通知） | specs/reviewer.md | 実装済み |
| REV-08 | 結合候補の規則 | specs/reviewer.md | 実装済み |
| REV-09 | 結合 API の入力の検証 | specs/reviewer.md | 実装済み |
| REV-10 | 結合した行の内容 | specs/reviewer.md | 実装済み |
| REV-11 | 結合の解除 | specs/reviewer.md | 実装済み |
| REV-12 | 検索結果の結合引用（Shelf 互換のページ項目） | specs/reviewer.md | 実装済み |
| REV-13 | 結合の画面（候補の帯・確認ダイアログ・結合した引用の表示） | specs/reviewer.md | 実装済み |
| REV-14 | 段組みの検出（1〜3 段） | specs/reviewer.md | 実装済み |
| REV-15 | ページ幅の 70% 以上の領域は段をつくらない | specs/reviewer.md | 実装済み |
| REV-16 | 1 段のときは従来と同じ読み順 | specs/reviewer.md | 実装済み |
| REV-17 | 段組みの表示 | specs/reviewer.md | 実装済み |
| REV-18 | 向きの手動指定は段組みの自動判定より優先する | specs/reviewer.md | 実装済み |
| REV-19 | ソフト削除（引用・ページ・取り込みの単位） | specs/reviewer.md | 実装済み |
| REV-20 | ごみ箱の一覧と元に戻す | specs/reviewer.md | 実装済み |
| REV-21 | 完全削除はゴミ箱の中の項目だけ | specs/reviewer.md | 実装済み |
| REV-22 | 承認済みの引用を含む削除は確認が要る | specs/reviewer.md | 実装済み |
| REV-23 | 結合した引用と削除・完全削除の関係 | specs/reviewer.md | 実装済み |
| REV-24 | 完全削除は自分の取り込みフォルダの中のファイルだけを消す | specs/reviewer.md | 実装済み |
| REV-25 | 他から参照されているファイルは残す | specs/reviewer.md | 実装済み |
| REV-26 | 起動時の孤児フォルダの整理は移動だけで、削除しない | specs/reviewer.md | 実装済み |
| REV-27 | ごみ箱の画面 | specs/reviewer.md | 実装済み |
| REV-28 | 書名の自動取得は、ボタンを押したときだけ行う | specs/reviewer.md | 実装済み |
| REV-29 | 通信先は国立国会図書館サーチに固定し、送るのは検証済みの ISBN-13 だけ | specs/reviewer.md | 実装済み |
| REV-30 | 応答の XML は安全に読み、書名は整形して 200 文字までにする | specs/reviewer.md | 実装済み |
| REV-31 | 手入力の書名は、自動取得で上書きしない | specs/reviewer.md | 実装済み |
| REV-32 | 書名の自動取得の失敗は、内部情報を出さない日本語の応答にする | specs/reviewer.md | 実装済み |
| REV-33 | Reviewer の Shelf 書き込み調整は、Shelf 表示と同じルート比較を使う | specs/reviewer.md | 実装済み |
| REV-34 | 承認後の Shelf 同期結果をログに残す（本文・パス・ISBN を含めない） | specs/reviewer.md | 実装済み |
| REV-35 | Private Shelf の登録状態を、読み取りだけで返す | specs/reviewer.md | 実装済み |
| REV-36 | Shelf の登録先の変更は、フォルダー選択・検査・確認・書き込みの順で、メインプロセスだけが行う | specs/reviewer.md | 実装済み |
| REV-37 | Desktop のコマンド `maginalia.shelf.changePrivateShelf` | specs/reviewer.md | 実装済み |
| REV-38 | Reviewer の画面から Shelf の状態を読み、変更を依頼するための橋渡し | specs/reviewer.md | 実装済み |
| REV-39 | Reviewer の「Shelf 設定」ダイアログ | specs/reviewer.md | 実装済み |
| REV-40 | schema 1 の取り込みは、出所を導出して Shelf に渡す | specs/reviewer.md | 検証済み |
| REV-41 | 範囲のページ表記は、開始ページを Shelf に渡し、範囲を別項目に残す | specs/reviewer.md | 検証済み |
| REV-42 | 暫定の出所を目印付きで Shelf に書く（provenance: derived） | specs/reviewer-supplement.md | 検証済み |
| REV-43 | schema 2・3 の記録は変わらない | specs/reviewer-supplement.md | 検証済み |
| REV-44 | 同じ入力を 2 回同期しても変わらない | specs/reviewer-supplement.md | 検証済み |
| REV-45 | 取り込み（パッケージ）単位の補足を保存できる | specs/reviewer-supplement.md | 検証済み |
| REV-46 | 不正な補足を保存しない | specs/reviewer-supplement.md | 検証済み |
| REV-47 | 補足が必要な引用を画面に表示する | specs/reviewer-supplement.md | 検証済み |
| REV-48 | 暫定の注釈に補足を適用する | specs/reviewer-supplement.md | 検証済み |
| REV-49 | 共有されている Book は変えない | specs/reviewer-supplement.md | 実装済み |
| REV-50 | 出所が変わっていれば書き換えない | specs/reviewer-supplement.md | 実装済み |
| REV-51 | 途中で失敗しても再実行で収束する | specs/reviewer-supplement.md | 実装済み |
| REV-52 | 引用ライブラリは全引用を一覧し、検索はそれを絞る | specs/reviewer.md | 検証済み |
| REV-53 | 架空のテスト用 .magicap（現行 v3・v3.1 Bundle・schema 1）を、テストから再利用できる関数で生成する | specs/reviewer.md | 検証済み |
| REV-54 | 複数の本を含む Bundle と、複数ページ・範囲ページの v3 を、API から取り込んで承認・検索まで通せる | specs/reviewer.md | 検証済み |
| REV-55 | ZIP として読めない・途中で切れた取り込みファイルは、400 と日本語の応答で断る | specs/reviewer.md | 検証済み |
| REV-56 | ZIP の前後に余分なバイトがある .magicap は、Bundle か単独かを問わず 400 で断る | specs/reviewer.md | 検証済み |
| REV-57 | 一度でも承認された結合引用は、解除を拒否する | specs/reviewer.md | 実装済み |
| REV-58 | Reviewer で直した引用を、Shelf の同じ引用へ届ける | specs/reviewer-supplement.md | 実装済み |
| REV-59 | 原稿や本棚から、Reviewer のその引用を開く | specs/reviewer-supplement.md | 実装済み |
| SET-01 | 中央ペインのタブとして開く | specs/settings-panel.md | 検証済み |
| SET-02 | カテゴリ移動と検索 | specs/settings-panel.md | 検証済み |
| SET-03 | 設定行の入力と状態表示 | specs/settings-panel.md | 検証済み |
| SET-04 | 行・カテゴリ単位の既定値への復元 | specs/settings-panel.md | 検証済み |
| SET-05 | ユーザー設定の初期化 | specs/settings-panel.md | 検証済み |
| SET-06 | プロジェクト設定の初期化 | specs/settings-panel.md | 検証済み |
| SET-07 | プロジェクト設定テンプレートの作成 | specs/settings-panel.md | 検証済み |
| SET-08 | 設定の永続化 | specs/settings-panel.md | 検証済み |
| SET-09 | ショートカットの登録と機能検索 | specs/settings-panel.md | 検証済み |
| SET-10 | すべての操作がコマンドパレットから実行できる | specs/settings-panel.md | 検証済み |
| SET-11 | アクセシビリティ | specs/settings-panel.md | 検証済み |
| SET-12 | 機能モジュールの独立 | specs/settings-panel.md | 検証済み |
| SET-13 | テーマカテゴリのプレースホルダ | specs/settings-panel.md | 検証済み |
| SET-14 | 既存の挙動の維持 | specs/settings-panel.md | 検証済み |
| SET-15 | キーバインドのファイル書き出しと読み込み | specs/settings-panel.md | 検証済み |
| SET-16 | 更新時の旧キーバインドの引き継ぎ確認 | specs/settings-panel.md | 検証済み |
| THM-01 | トークンを 1 コマンドで再生成できる | specs/theme.md | 検証済み |
| THM-02 | 既定テーマ（紙）の見た目は 0.2.2 と変わらない | specs/theme.md | 検証済み |
| THM-03 | テーマの切り替えがすぐに反映され、再起動後も保持される | specs/theme.md | 検証済み |
| THM-04 | 同梱のプリセット | specs/theme.md | 検証済み |
| THM-05 | 設定パネルのテーマカテゴリ | specs/theme.md | 検証済み |
| THM-06 | テーマの追加 CSS | specs/theme.md | 検証済み |
| THM-07 | テーマエディタ | specs/theme.md | 検証済み |
| THM-08 | 保存ファイルの扱い | specs/theme.md | 検証済み |
| THM-09 | テーマの書き出しと読み込み | specs/theme.md | 検証済み |
| THM-10 | コマンドと独立モジュール | specs/theme.md | 検証済み |
| EXP-01 | 余白を設定でき、PDF に反映される | specs/export-settings.md | 検証済み |
| EXP-02 | 本文と見出しの書体を日本語の書体から選べる | specs/export-settings.md | 検証済み |
| EXP-03 | 文字サイズと行間を設定できる | specs/export-settings.md | 検証済み |
| EXP-04 | PDF のエンジンは Vivliostyle に一本化されている | specs/export-settings.md | 検証済み |
| EXP-05 | 既定値で読みやすい出力になる | specs/export-settings.md | 検証済み |
| EXP-06 | 設定をプロジェクト単位のプリセットとして保存できる | specs/export-settings.md | 検証済み |
| EXP-07 | プロジェクトの既定プリセット | specs/export-settings.md | 検証済み |
| EXP-08 | すべてコマンドパレットから実行できる | specs/export-settings.md | 検証済み |
| EXP-09 | 独立モジュール | specs/export-settings.md | 検証済み |
| EXP-10 | 縦書きと横書き | specs/export-settings.md | 検証済み |
| EXP-11 | 段組 | specs/export-settings.md | 検証済み |
| EXP-12 | 表が途切れない（縦書きでは行と列を組み替える） | specs/export-settings.md | 検証済み |
| KNW-01 | Normalized Document v1 の契約 | specs/knowledge-importer.md | 検証済み |
| KNW-02 | プロジェクト内への保存（失敗しても中途半端が残らない） | specs/knowledge-importer.md | 検証済み |
| KNW-03 | Markdown の取り込み | specs/knowledge-importer.md | 検証済み |
| KNW-04 | DOCX の取り込み | specs/knowledge-importer.md | 検証済み |
| KNW-05 | テキスト PDF の取り込み | specs/knowledge-importer.md | 検証済み |
| KNW-06 | 取り込みの安全（形式の確認・上限・パスを渡さない） | specs/knowledge-importer.md | 検証済み |
| KNW-07 | 取り込んだ資料の検索 | specs/knowledge-importer.md | 検証済み |
| KNW-08 | 「資料」ダイアログとコマンド、IPC | specs/knowledge-importer.md | 検証済み |
| SYN-01 | 記法の解釈（%%・注・ルビ） | specs/special-syntax.md | 実装済み |
| SYN-02 | 退避・メモは書き出しに出ない | specs/special-syntax.md | 実装済み |
| SYN-03 | 注とルビの PDF 組版 | specs/special-syntax.md | 実装済み |
| SYN-04 | DOCX での注とルビ | specs/special-syntax.md | 実装済み |
| SYN-05 | 退避・メモの切り替えコマンド（Ctrl+Shift+5） | specs/special-syntax.md | 実装済み |
| SYN-06 | 半角化コマンド | specs/special-syntax.md | 実装済み |
| SYN-07 | エディタでの特殊記法の表示 | specs/special-syntax.md | 実装済み |
| SYN-08 | エディタで注の番号を見せる | specs/special-syntax.md | 実装済み |
| SYN-09 | 注番号のコマンドと、注の本文欄の用意 | specs/special-syntax.md | 実装済み |
| SYN-10 | `[^id]` の注を PDF・プレビュー・DOCX でも注として組む | specs/special-syntax.md | 実装済み |
| SYN-11 | 傍点（《《…》》） | specs/special-syntax.md | 実装済み |
| SYN-12 | 注の書式設定と、自動の「注」セクション | specs/special-syntax.md | 実装済み |
| NTF-01 | ページごとに ヘッダー・頭注・本文・脚注・フッターの順で組む | specs/page-notes.md | 実装済み |
| NTF-02 | 注の書式設定（割合・文字の大きさ・線。ふだんは使わない） | specs/page-notes.md | 実装済み |
| NTF-03 | 「書き出し」「注の書式設定」のタブ | specs/page-notes.md | 実装済み |
| EDT-01 | WritingSurface 契約（バイト一致） | specs/cm6-editor.md | 実装済み |
| EDT-02 | エンジンの切り替え（Monaco の撤去で廃止、#72） | specs/cm6-editor.md | 廃止 |
| EDT-03 | ライブプレビュー | specs/cm6-editor.md | 実装済み |
| EDT-04 | MAGINALIA の記法の表示と編集単位 | specs/cm6-editor.md | 実装済み |
| EDT-05 | 括弧の自動補完と日本語 IME | specs/cm6-editor.md | 実装済み |
| EDT-06 | アウトラインの字下げ | specs/cm6-editor.md | 実装済み |
| EDT-07 | 検索・置換と元に戻す | specs/cm6-editor.md | 実装済み |
| EDT-08 | 独立モジュール | specs/cm6-editor.md | 実装済み |
| EDT-09 | 既定のエディタを CodeMirror に（0.2.6、仮置き） | specs/cm6-editor.md | 実装済み |
| EDT-10 | ライブプレビューの箇条書き・区切り線・画像 | specs/cm6-editor.md | 実装済み |
| EDT-11 | 既定にする前の確認（解決済みの引用・検索・長文の入力遅延） | specs/cm6-editor.md | 実装済み |
| EDT-12 | Tab での字下げ | specs/cm6-editor.md | 実装済み |
| EDT-13 | ライブプレビューの表（EDT-18 に置き換え。残る約束だけ） | specs/cm6-editor.md | 実装済み |
| EDT-14 | 画像の大きさ | specs/cm6-editor.md | 実装済み |
| EDT-15 | この段落は字下げしない | specs/cm6-editor.md | 実装済み |
| EDT-16 | 画像のドラッグと揃え | specs/cm6-editor.md | 実装済み |
| EDT-17 | 検索・置換の欄の見た目 | specs/cm6-editor.md | 実装済み |
| EDT-18 | 表をそのまま編集する | specs/cm6-editor.md | 実装済み |
| EDT-19 | 引用の字下げ | specs/cm6-editor.md | 実装済み |
| CHO-01 | 見出しの階層からの章番号（区切り・`>>`） | specs/chapter-outline.md | 実装済み |
| CHO-02 | 見出し・箇条書き・段落を子ごと選んで移す | specs/chapter-outline.md | 実装済み |
| QIN-01 | QuoteRef v2（文中・一部） | specs/quote-insertion.md | 実装済み |
| QIN-02 | 一部の引用の文（中略・前略・後略、変わったら未解決） | specs/quote-insertion.md | 実装済み |
| QIN-03 | 文中に挿入と、文中／段落の切り替え | specs/quote-insertion.md | 実装済み |
| QIN-04 | 文中の引用の表示と書き出し | specs/quote-insertion.md | 実装済み |
| QIN-05 | 一部を挿入（最低限のダイアログ） | specs/quote-insertion.md | 実装済み |
| QIN-06 | 独立モジュール | specs/quote-insertion.md | 実装済み |
| IUI-01 | 執筆の記法の挿入コマンド（ルビ・注・頭注・脚注） | specs/insertion-ui.md | 実装済み |
| IUI-02 | 書式と挿入のツールバー | specs/insertion-ui.md | 実装済み |
| IUI-03 | 右クリックのメニュー | specs/insertion-ui.md | 実装済み |
| IUI-04 | パレットから全部叩ける | specs/insertion-ui.md | 実装済み |
| IUI-05 | 独立モジュール | specs/insertion-ui.md | 実装済み |
| IUI-06 | 引用者注記のコマンド（〔 〕・（ママ）・（傍点引用者）） | specs/insertion-ui.md | 実装済み |
| IUI-07 | 見出しは押すたびに下がる | specs/insertion-ui.md | 実装済み |
| IUI-08 | 浮いたリボンの順番と名前 | specs/insertion-ui.md | 廃止 |
| NTB-01 | natural の中央ペインに浮くバー | specs/natural-toolbar.md | 実装済み |
| NTB-02 | ツールバーを押したときの動き | specs/natural-toolbar.md | 実装済み |
| NTB-03 | 新しい書式のコマンド | specs/natural-toolbar.md | 実装済み |
| NTB-04 | 道具箱 | specs/natural-toolbar.md | 実装済み |
| NTB-05 | 表の小窓 | specs/natural-toolbar.md | 実装済み |
| NTB-06 | 表を直接直す | specs/natural-toolbar.md | 実装済み（EDT-18） |
| NTB-07 | 新しい書式の書き出し | specs/natural-toolbar.md | 実装済み |
| NTB-08 | 「ファイル」パネルのアイコン | specs/natural-toolbar.md | 実装済み |
| NFL-01 | natural の一覧の並び・折りたたみ・すべて表示 | specs/natural-files.md | 実装済み |
| NFL-02 | natural のResearch Table への戻りと見出し | specs/natural-files.md | 実装済み |
| NFL-03 | natural の一覧のキー操作 | specs/natural-files.md | 実装済み |
| NFL-04 | natural の一覧の中での命名 | specs/natural-files.md | 実装済み |
| NFL-05 | natural のドラッグでの移動と原稿への挿入 | specs/natural-files.md | 実装済み |
| NFL-06 | natural の右クリックとごみ箱 | specs/natural-files.md | 実装済み |
| PRE-01 | 未解決の引用を一覧にする | specs/preflight.md | 実装済み |
| PRE-02 | 注の問題を一覧にする | specs/preflight.md | 実装済み |
| PRE-03 | 空のリンク・画像 | specs/preflight.md | 実装済み |
| PRE-04 | 書き出しに出ない部分は対象外 | specs/preflight.md | 実装済み |
| PRE-05 | 一覧から場所へ移る | specs/preflight.md | 実装済み |
| PRE-06 | 独立モジュール | specs/preflight.md | 実装済み |
| PRE-07 | 長すぎる文中の引用 | specs/preflight.md | 実装済み |
| QIN-07 | 長さによる文中→段落の自動切り替え | specs/quote-insertion.md | 実装済み |
| QIN-08 | 原稿の引用から一部を切り出す | specs/quote-insertion.md | 実装済み |
| SHC-01 | コマンドと右クリック | specs/selection-capture.md | 実装済み |
| SHC-02 | ダイアログ | specs/selection-capture.md | 実装済み |
| SHC-03 | 書き込み（Collector と同じ書き手） | specs/selection-capture.md | 実装済み |
| SHC-04 | 失敗とフィードバック | specs/selection-capture.md | 実装済み |
| SHC-05 | 独立モジュール | specs/selection-capture.md | 実装済み |
| SHC-06 | URL の無い出典 | specs/selection-capture.md | 実装済み |
| SHC-07 | 引用の誤りを直す | specs/selection-capture.md | 実装済み |
| PEX-01 | コマンド | specs/selection-capture.md | 実装済み |
| PEX-02 | ダイアログ | specs/selection-capture.md | 実装済み |
| PEX-03 | 挿入（固定、元に戻す 1 回） | specs/selection-capture.md | 実装済み |
| PEX-04 | 独立モジュール | specs/selection-capture.md | 実装済み |
| OCR-01 | 画像（PNG・JPEG）の取り込み | specs/knowledge-importer.md | 実装済み |
| OCR-02 | スキャン PDF のページを OCR | specs/knowledge-importer.md | 実装済み |
| OCR-03 | NDLOCR-Lite の検査と起動 | specs/knowledge-importer.md | 実装済み |
| OCR-04 | OCR 段落と来歴 | specs/knowledge-importer.md | 実装済み |
| OCR-05 | 部品が無い・失敗しても取り込みは止めない | specs/knowledge-importer.md | 実装済み |
| OCR-06 | 「資料の文字認識をやり直す」コマンド | specs/knowledge-importer.md | 実装済み |
| OCR-07 | OCR した文字の検索と契約の検査 | specs/knowledge-importer.md | 実装済み |
| OCR-08 | 独立モジュール | specs/knowledge-importer.md | 実装済み |
| OCR-09 | 段組みのページは段ごとに読む | specs/knowledge-importer.md | 実装済み |
| CIT-01 | この引用を使っている文書を探す | specs/citation-uses.md | 実装済み |
| CIT-02 | 使用箇所を開いて引用にカーソルを置く | specs/citation-uses.md | 実装済み |
| CIT-03 | Project の引用一覧（出典ごと） | specs/citation-uses.md | 実装済み |
| CIT-04 | 壊れた先でも記録を消さない | specs/citation-uses.md | 実装済み |
| CIT-05 | 独立モジュール | specs/citation-uses.md | 実装済み |
| FIX-01 | Shelf 検索の正規化と ID 一致（#116） | specs/citation-uses.md | 実装済み |
| FIX-02 | 書き出し失敗の原因別の文言（#116） | specs/citation-uses.md | 実装済み |
| BIB-01 | 参考文献のファイルの契約 | specs/bibliography.md | 実装済み |
| BIB-02 | 修正と手入力を解決結果に当てる | specs/bibliography.md | 実装済み |
| BIB-03 | 参考文献の不足を確かめる | specs/bibliography.md | 実装済み |
| BIB-04 | 参考文献を見る・直す・手で追加 | specs/bibliography.md | 実装済み |
| BIB-05 | IPC と独立モジュール | specs/bibliography.md | 実装済み |
| STA-01 | 日ごとの執筆の記録 | specs/writing-stats.md | 実装済み |
| STA-02 | 執筆の記録を見る | specs/writing-stats.md | 実装済み |
| STA-03 | 称号 | specs/writing-stats.md | 実装済み |
| STA-04 | 記録のオン・オフと消去 | specs/writing-stats.md | 実装済み |
| STA-05 | 独立モジュール | specs/writing-stats.md | 実装済み |
| STA-06 | 記録のダッシュボード | specs/writing-stats.md | 実装済み |
| STA-07 | 貼り付けと時間帯の記録 | specs/writing-stats.md | 実装済み |
| STA-08 | 称号 30 種と進み具合 | specs/writing-stats.md | 実装済み |
| STA-09 | 称号を得たときの知らせ | specs/writing-stats.md | 実装済み |
| STA-10 | 称号を掲げる | specs/writing-stats.md | 実装済み |
| MSC-01 | このファイルの文字数と原稿用紙 | specs/manuscript-count.md | 実装済み |
| MSC-02 | ページ数 | specs/manuscript-count.md | 実装済み |
| MSC-03 | プロジェクトの合計 | specs/manuscript-count.md | 実装済み |
| MSC-04 | 文字数の内訳 | specs/manuscript-count.md | 実装済み |
| LIX-01 | 索引ファイル（控え）の読み書きと作り直し | specs/library-index.md | 実装済み |
| LIX-02 | 本棚と Project からの索引の作成 | specs/library-index.md | 検証済み |
| LIX-03 | 欄で絞れる検索 | specs/library-index.md | 検証済み |
| LIX-04 | パレットのコマンドと検索ダイアログ | specs/library-index.md | 実装済み |
| LIX-05 | 独立モジュール | specs/library-index.md | 検証済み |
| LIX-06 | 詳細検索 | specs/library-index.md | 実装済み |
| LIX-07 | 検索結果の画面と結果ごとの操作 | specs/library-index.md | 実装済み |
| LIX-08 | ファイルと本棚の変化の自動検出 | specs/library-index.md | 実装済み |
| CNT-01 | 書き出しのたびに表記を決め直す | specs/citation-notation.md | 検証済み |
| CNT-02 | 初出は完全な形、2 回目からは短い形（著者年方式） | specs/citation-notation.md | 検証済み |
| CNT-03 | 前掲方式 | specs/citation-notation.md | 検証済み |
| CNT-04 | 同上（前掲方式） | specs/citation-notation.md | 検証済み |
| CNT-05 | 並べ替えに追従する | specs/citation-notation.md | 検証済み |
| CNT-06 | 設定（引用の出典の表記） | specs/citation-notation.md | 検証済み |
| MOD-01 | 有効・無効 | specs/mod-manager.md | 実装済み |
| MOD-02 | フォルダから導入 | specs/mod-manager.md | 実装済み |
| MOD-03 | ZIP から導入 | specs/mod-manager.md | 実装済み |
| MOD-04 | 削除（ごみ箱へ） | specs/mod-manager.md | 実装済み |
| MOD-05 | 一覧（パレットから） | specs/mod-manager.md | 実装済み |
| MOD-06 | 権限 | specs/mod-manager.md | 実装済み |
| MOD-07 | 整形フック（孫引き・詩歌の MOD のための拡張点） | specs/mod-manager.md | 実装済み |
| MOD-08 | MOD API の追加 | specs/mod-manager.md | 実装済み |
| MOD-09 | フォルダーを開く・読み込み直す | specs/mod-manager.md | 実装済み |
| NUM-01 | 漢数字 → 算用数字（1 件ずつ） | specs/number-notation.md | 実装済み |
| NUM-02 | 除外辞書と尋ねる語 | specs/number-notation.md | 実装済み |
| NUM-03 | 算用数字 → 漢数字（1 件ずつ） | specs/number-notation.md | 実装済み |
| NUM-04 | 漢数字の書き方を揃える | specs/number-notation.md | 実装済み |
| NUM-05 | 和暦・西暦の換算（この箇所） | specs/number-notation.md | 実装済み |
| NUM-06 | 英数字の半角・全角を揃える | specs/number-notation.md | 実装済み |
| LAY-01 | 縦書き・横書きの判別 | specs/layout-probe.md | 検証済み |
| LAY-02 | 段の数 | specs/layout-probe.md | 検証済み |
| LAY-03 | 段ごとの切り出し | specs/layout-probe.md | 検証済み |
| LAY-04 | 段ごとの OCR と連結 | specs/layout-probe.md | 検証済み |
| LAY-05 | 精度を測る仕組み | specs/layout-probe.md | 検証済み |
| LAY-06 | Reviewer の OCR ボタンで段ごとに読む | specs/layout-probe.md | 実装済み |
| ORQ-01 | OCR 詳細（読み取り専用の確認） | specs/ocr-reading-quality.md | 実装済み |
| ORQ-02 | 段ごとの OCR の出所を全段分残す | specs/ocr-reading-quality.md | 実装済み |
| ORQ-03 | 評価データ（実写 4 枚、リポジトリ外） | specs/ocr-reading-quality.md | 実装済み |
| ORQ-04 | 指・湾曲・隣の面が写っていても段を判別する | specs/ocr-reading-quality.md | 実装済み |
| ORQ-05 | 全体読みに落ちたときも段の境目で行を並べる | specs/ocr-reading-quality.md | 廃止 |
| ORQ-06 | 信頼度の低い行を、消さずに印を付けて除く | specs/ocr-reading-quality.md | 廃止 |
| ORQ-07 | 文字起こしで話者の行と段の切れ目を残す | specs/ocr-reading-quality.md | 実装済み |
| ORQ-08 | 選んだ範囲の OCR も同じ前処理と段分割を通す | specs/ocr-reading-quality.md | 実装済み |
| ORQ-09 | 行ごとに改行するオプション | specs/ocr-reading-quality.md | 実装済み |
| PRV-01 | プレビュー（流す表示、読み取り専用） | specs/export-preview.md | 実装済み |
| PRV-02 | 印刷ビュー（ページ表示、Vivliostyle） | specs/export-preview.md | 実装済み |
| PRV-03 | 書き出しと同じ内容（出典・参考文献・特殊記法・同期ブロック・MOD） | specs/export-preview.md | 実装済み |
| PRV-04 | 未解決の引用・画像は止めずに印を出す | specs/export-preview.md | 実装済み |
| PRV-05 | 更新の契機・debounce・世代管理 | specs/export-preview.md | 実装済み |
| PRV-06 | ソースコードモード | specs/export-preview.md | 実装済み |
| PRV-07 | 横書き・縦書きは書き出し設定の向き | specs/export-preview.md | 実装済み |
| PRV-08 | 旧 Preview（編集できる DOM プレビュー）の廃止 | specs/export-preview.md | 実装済み |
| NWN-01 | 許した URL の窓だけが開く | specs/natural-windows.md | 実装済み |
| NWN-02 | 窓は必ず見える所に出る | specs/natural-windows.md | 実装済み |
| NWN-03 | 本体の後始末で子が残らない | specs/natural-windows.md | 実装済み |
| NWN-04 | 専用作業ウィンドウは種類ごとに 1 枚 | specs/natural-windows.md | 実装済み |
| NWN-05 | 専用作業ウィンドウの中で操作できる | specs/natural-windows.md | 実装済み |
| NWN-06 | 専用作業ウィンドウの位置を覚える | specs/natural-windows.md | 実装済み |
| NWN-07 | パネルを別ウィンドウにして戻せる | specs/natural-windows.md | 実装済み |
| NWN-08 | 別ウィンドウのパネルが働く | specs/natural-windows.md | 実装済み |
| NWN-09 | 別ウィンドウの配置を保存・復元する | specs/natural-windows.md | 実装済み |
| NWN-10 | 子の見た目とキーが本体と同じ | specs/natural-windows.md | 実装済み |
| NWN-11 | アイコン・題・タスクバー | specs/natural-windows.md | 実装済み |
| NWN-12 | natural の上の帯がタイトルバーを兼ねる | specs/natural-windows.md | 実装済み |
| NWN-13 | メモリの増えが小さい | specs/natural-windows.md | 実装済み |
| DHI-01 | 置きかえられる前の状態を自動で残す | specs/document-history.md | 実装済み |
| DHI-02 | 残せないときも原稿の保存は続ける | specs/document-history.md | 実装済み |
| DHI-03 | この文書の前の状態を見る | specs/document-history.md | 実装済み |
| DHI-04 | 戻す操作も取り消せる | specs/document-history.md | 実装済み |
| DHI-05 | 古い履歴の整理と容量の上限 | specs/document-history.md | 実装済み |
| DHI-06 | 名前や場所を変えても付いていく | specs/document-history.md | 実装済み |
| DHI-07 | 描画側に渡す範囲 | specs/document-history.md | 実装済み |
| DHI-08 | 閉じても続く、文書ごとの取り消し・やり直し | specs/document-history.md | 実装済み |
| DHI-09 | ファイルが外で変わったときの手順 | specs/document-history.md | 実装済み |
| DHI-10 | 取り消して書き直しても枝の先端を残す | specs/document-history.md | 実装済み |
| DHI-11 | 履歴ツリーのパネル | specs/document-history.md | 実装済み |
| DHI-12 | ツリーは閉じても残る | specs/document-history.md | 実装済み |
| MPV-01 | 別の Project の文書：マウスで選んで開く | specs/multi-project.md | 実装済み |
| MPV-02 | 別の Project の文書：見るだけだと分かる | specs/multi-project.md | 実装済み |
| MPV-03 | 別の Project の文書：正しい Project から読む | specs/multi-project.md | 実装済み |
| MPV-04 | 別の Project の文書：書く道が無い | specs/multi-project.md | 実装済み |
| MPV-05 | 別の Project の文書：今の Project を壊さない | specs/multi-project.md | 実装済み |
| MPV-06 | 別の Project の文書：無くなったとき | specs/multi-project.md | 実装済み |
| TUT-01 | チュートリアル：始め方 | specs/tutorial.md | 実装済み |
| TUT-02 | チュートリアル：半自動で進む | specs/tutorial.md | 実装済み |
| TUT-03 | チュートリアル：カードと枠 | specs/tutorial.md | 実装済み |
| TUT-04 | チュートリアル：基礎の内容 | specs/tutorial.md | 実装済み |
| TUT-05 | チュートリアル：Capture の案内 | specs/tutorial.md | 実装済み |
| TUT-06 | チュートリアル：練習用の引用 | specs/tutorial.md | 実装済み |
| TUT-07 | チュートリアル：書いたものを守る | specs/tutorial.md | 実装済み |
| TUT-08 | チュートリアル：うまくいかないとき | specs/tutorial.md | 実装済み |
| SYNC-01 | 1 フォルダ = 1 リモートの対応 | specs/git-sync.md | 実装済み |
| SYNC-02 | .magi の UUID で対応し、対応表は machine-local に置く | specs/git-sync.md | 実装済み |
| SYNC-03 | リモート URL を .git/config に書かない。コピーに接続先が付かない | specs/git-sync.md | 実装済み |
| SYNC-04 | repo は private で作成し、作成直後と各 push の前に private を確認する | specs/git-sync.md | 実装済み |
| SYNC-05 | repo 名は maginalia-<kind>-<UUID先頭8桁>。衝突は接尾辞、同名の既存 repo は再対応の候補 | specs/git-sync.md | 実装済み |
| SYNC-06 | 作成時に delete_branch_on_merge を有効にする | specs/git-sync.md | 実装済み |
| SYNC-07 | ブランチは main の1本 | specs/git-sync.md | 実装済み |
| SYNC-08 | 復元：一覧 → 空のフォルダへ clone → .magi 検証 → 登録 | specs/git-sync.md | 実装済み |
| SYNC-09 | 復元先で Shelf の原本が無い場合は「原本を紐づけ直す」通常状態 | specs/git-sync.md | 実装済み |
| SYNC-10 | 認証は OAuth App の device flow。client secret を持たない | specs/git-sync.md | 実装済み |
| SYNC-11 | GitHub の語彙は初回セットアップだけ | specs/git-sync.md | 実装済み |
| SYNC-12 | 初回導線（接続 → コード入力 → 完了検知 → 保存先作成）。コードの期限は15分 | specs/git-sync.md | 実装済み |
| SYNC-13 | スコープは repo のみ。広さを接続画面で説明し、アカウント名を表示 | specs/git-sync.md | 実装済み |
| SYNC-14 | トークンは safeStorage で暗号化。使えない環境では保存しない（平文禁止） | specs/git-sync.md | 実装済み |
| SYNC-15 | トークンは main プロセスだけ | specs/git-sync.md | 実装済み |
| SYNC-16 | 失効は確定した 401 で検知。別アカウントで再接続したら push しない | specs/git-sync.md | 実装済み |
| SYNC-17 | 接続解除はローカルのトークンを消す。リモートは消さない | specs/git-sync.md | 実装済み |
| SYNC-18 | ブラウザでの承認以外はアプリ内で完結 | specs/git-sync.md | 実装済み |
| SYNC-19 | 欠番 | specs/git-sync.md | 廃止 |
| SYNC-20 | Sync は refs/heads/main だけを対象にする | specs/git-sync.md | 実装済み |
| SYNC-21 | 送るのは意味のある checkpoint だけ | specs/git-sync.md | 実装済み |
| SYNC-22 | checkpoint は既存の createHistorySnapshot を使う | specs/git-sync.md | 実装済み |
| SYNC-23 | 排他は既存の .git/maginalia-operation.lock に揃える | specs/git-sync.md | 実装済み |
| SYNC-24 | 失敗しても、ローカルの保存と編集を止めない | specs/git-sync.md | 実装済み |
| SYNC-25 | 明示操作なしに、公開やリモートの追加を行わない | specs/git-sync.md | 実装済み |
| SYNC-26 | 履歴の書き換え・自動マージ・conflict marker を行わない | specs/git-sync.md | 実装済み |
| SYNC-27 | diverged では両方の履歴を保ち、何も変更しない | specs/git-sync.md | 実装済み |
| SYNC-28 | fast-forward のみで進める | specs/git-sync.md | 実装済み |
| SYNC-29 | .gitignore の既定を冪等に追記する | specs/git-sync.md | 実装済み |
| SYNC-30 | push 前の検査（除外パターン、大きすぎるファイル、秘密情報） | specs/git-sync.md | 実装済み |
| SYNC-31 | 過去の History に入った原本にも効かせる | specs/git-sync.md | 実装済み |
| SYNC-32 | 将来拡張（Shelf から Project へ貼った画像） | specs/git-sync.md | 廃止 |
| SYNC-33 | 同期の状態と自動同期の設定をフッターに常に出す | specs/git-sync.md | 実装済み |
| SYNC-34 | Workdesk のバックアップ 1 つに、中のプロジェクトも含められる | specs/git-sync.md | 実装済み |
| BED-01 | 太字・斜体・コード | specs/basic-editing.md | 実装済み |
| BED-02 | 見出し 1〜6・本文にする | specs/basic-editing.md | 実装済み |
| BED-03 | 箇条書き・番号付き・引用の段落 | specs/basic-editing.md | 実装済み |
| BED-04 | 元に戻す単位と、書き換えてよいとき | specs/basic-editing.md | 実装済み |
| BED-05 | リンクを入れる | specs/basic-editing.md | 実装済み |
| BED-06 | 画像を入れる | specs/basic-editing.md | 実装済み |
| BED-07 | 文書のプロパティ | specs/basic-editing.md | 実装済み |
| PRJ-01 | Research Table を作る・開く | specs/files-and-projects.md | 実装済み |
| PRJ-02 | 前回の続きと、Research Table に戻る | specs/files-and-projects.md | 実装済み |
| PRJ-03 | Project を作る・加える・開く | specs/files-and-projects.md | 実装済み |
| PRJ-04 | Project を一覧から外す | specs/files-and-projects.md | 実装済み |
| PRJ-05 | 文書を Project へコピー | specs/files-and-projects.md | 実装済み |
| PRJ-06 | 新しい文書 | specs/files-and-projects.md | 実装済み |
| PRJ-07 | 名前の変更・移動・ごみ箱 | specs/files-and-projects.md | 実装済み |
| PRJ-08 | 保存 | specs/files-and-projects.md | 実装済み |
| PRJ-09 | 終了のとき | specs/files-and-projects.md | 実装済み |
| PRJ-10 | タブ | specs/files-and-projects.md | 実装済み |
| OUT-01 | 押したときの原稿で書き出す | specs/export-output.md | 実装済み |
| OUT-02 | 解決できないものがあるとき | specs/export-output.md | 実装済み |
| OUT-03 | やめたとき・失敗したとき | specs/export-output.md | 実装済み |
| OUT-04 | 形式ごとの違い | specs/export-output.md | 実装済み |
| LNK-01 | リンクを開く | specs/links-and-synced-blocks.md | 実装済み |
| LNK-02 | 同期ブロックを入れる | specs/links-and-synced-blocks.md | 実装済み |
| LNK-03 | 同期ブロックの中身 | specs/links-and-synced-blocks.md | 実装済み |
| LNK-04 | 元の文書を開く | specs/links-and-synced-blocks.md | 実装済み |
| VER-01 | 保管場所を作る・開く・使う | specs/saved-versions.md | 実装済み |
| VER-02 | 版を残す | specs/saved-versions.md | 実装済み |
| VER-03 | 版の写しを開く | specs/saved-versions.md | 実装済み |
| SLF-01 | 本棚を探す | specs/shelf-panel.md | 実装済み |
| SLF-02 | 選んだ引用を入れる | specs/shelf-panel.md | 実装済み |
| SLF-03 | 本棚を読み直す | specs/shelf-panel.md | 実装済み |
| SLF-04 | Project の中を探す | specs/shelf-panel.md | 実装済み |
| SLF-05 | 注と引用を読み直す | specs/shelf-panel.md | 実装済み |
| WBN-01 | どの機能もコマンド | specs/workbench.md | 実装済み |
| WBN-02 | コマンドパレット | specs/workbench.md | 実装済み |
| WBN-03 | 名前で開く | specs/workbench.md | 実装済み |
| WBN-04 | 機能の一覧とマウスで届くこと | specs/workbench.md | 実装済み |
| WBN-05 | 画面の形を切り替える | specs/workbench.md | 実装済み |
| WBN-06 | 文字とボタンの大きさ | specs/workbench.md | 実装済み |
| WBN-07 | classic の画面の部品 | specs/workbench.md | 実装済み |
| WBN-08 | natural のパネルの置き場所 | specs/workbench.md | 実装済み |
| WBN-09 | natural のパネルを動かす | specs/workbench.md | 実装済み |
| WBN-10 | natural で原稿を並べる | specs/workbench.md | 実装済み |
| WBN-11 | natural の配置 | specs/workbench.md | 実装済み |
| WBN-12 | natural の配置を Project ごとに覚える | specs/workbench.md | 実装済み |
| WBN-13 | 見出しの行へ移る | specs/workbench.md | 実装済み |

合計 414 要件（ORQ 9 を含む。TUT 8、MPV 6、DHI 12、NFL 6、NWN 13、PRV 8、COL 17、WIZ 13、INS 10、LIC 4、REV 59、SET 16、THM 10、EXP 12、KNW 8、SYN 12、NTF 3、EDT 19、QIN 8、IUI 8、NTB 8、PRE 7、SHC 7、PEX 4、OCR 9、CIT 5、FIX 2、BIB 5、STA 10、MSC 4、LIX 8、CNT 6、MOD 9、NUM 6、LAY 6、CHO 2、SYNC 9、BED 7、PRJ 10、OUT 4、LNK 4、VER 3、SLF 5、WBN 13）。実装済み 319、未着手 1、検証済み 78、廃止 16。REV（Reviewer、v0.2.1）の REV-01〜39 は specs/reviewer.md で、すべて実装済み止まり。2026-12-04 の最終チェック（Opus 判定、HEAD da9e4ed）で、REV-40〜48・50・52・53・55 を検証済みにした。REV-54・56 は、実 Collector 出力の .magicap を da9e4ed のビルドで取り込む実機確認（条件 C2）を PO が 2026-12-04 に PASS したため、検証済みにした。現状は、REV-40〜48・52〜56 が検証済み（REV-50 は 2026-12-24 に受け入れ条件を変えたので実装済みに戻した）、REV-49・51（native の実排他・2 プロセス・本物のクラッシュが NOT VERIFIED）と REV-57（一度でも承認された結合引用は解除を拒否する、PO 決定 2026-12-04。実機は NOT VERIFIED）が実装済み。REV-42〜51 は specs/reviewer-supplement.md（REV-48〜51 は Desktop の自動テストのみ。ネイティブの書き込み調整の経路と実機は NOT VERIFIED）。実機確認：REV-40・41・52 と、REV-42〜51 の補足の適用・再補足・同期は、PO が 2026-12-03 にビルド 3ae45e8 で PASS（引用ライブラリ・Bundle 取り込み・ローカル日付を含む）。native の実排他・2 プロセス・OneDrive/日本語パスの rename と、REV-01〜39、REV-53・55 の実機は NOT VERIFIED（REV-54・56 は C2 で実 Collector 出力の取り込みを PASS。余分なバイトの拒否を実機で断らせた確認は無い）（自動テストのみ）。SET（v0.2.2 設定パネル。旧表記 v0.2.1、hotfix が 0.2.1 になったため繰り下げ）は SET-01〜16 がすべて検証済み（SET-01〜15 は最終チェック 2026-12-01、smoke は Electron で実行済み。SET-16 は Product Owner の実機確認 2026-12-07 で PASS）。THM（v0.2.3 トークン基盤とテーマ、specs/theme.md）は THM-01〜10 がすべて検証済み（Product Owner の Windows 実機確認 2026-12-07、ビルド c948abe で全項目 PASS）。EXP（v0.2.4 書き出し設定の拡張とプリセット、specs/export-settings.md）は EXP-01〜12 が検証済み（Windows 実機ノート 2026-12-07、ビルド 1037d58、自動 16 項目 PASS と PO の目視 OK）。KNW（v0.2.4 資料の取り込み、specs/knowledge-importer.md）は KNW-01〜08 が検証済み（同じ実機ノート）。SYN（v0.2.5 特殊記法、specs/special-syntax.md）は SYN-01〜07（SYN-08〜11 は #174、2026-12-24 追加、Linux の Electron スモーク 10/10 PASS）、EDT（v0.2.5 CodeMirror エディタ、specs/cm6-editor.md）は EDT-01〜08 が実装済み（Linux の Electron スモーク 22/22 PASS、Windows 実機と日本語 IME の実機は未確認）。EDT-09〜11（v0.2.6、CodeMirror を既定にする判断の準備）は実装済み（Linux の Electron スモーク 23/23 と 13/13 PASS、20 万字の入力遅延は中央値 約 19ms・p95 約 32ms。Windows 実機は未確認）。QIN（v0.2.7 引用の挿入、specs/quote-insertion.md）は QIN-01〜06 が実装済み（Linux の Electron スモーク 16/16 PASS、Windows 実機と日本語 IME は未確認）。IUI（v0.2.8 挿入 UI、specs/insertion-ui.md）は IUI-01〜05 が実装済み（Linux の Electron スモーク 14/14 PASS、Windows 実機は未確認）。IUI-06（v0.2.9 引用者注記）と PRE（v0.2.9 書き出し前のチェック、specs/preflight.md）の PRE-01〜07、QIN-07（長さによる文中→段落の自動切り替え）は実装済み（Linux の Electron スモーク 12/12・6/6 PASS、Windows 実機は未確認）。SHC（v0.2.10 選んだ文を Shelf に追加）と PEX（v0.2.10 Project の文書の一部を挿入、specs/selection-capture.md）は SHC-01〜05・PEX-01〜04 が実装済み（Linux の Electron スモーク 9/9・13/13 PASS。Shelf への実際の書き込みは Windows 実機で未確認）。OCR（v0.2.11 資料の文字認識、specs/knowledge-importer.md）は OCR-01〜09 が実装済み（Linux の Electron スモーク 13/13 PASS、偽の NDLOCR 実行ファイルで確認。本物の NDLOCR-Lite と Windows 実機は未確認）。CIT（v0.2.12 引用の使用箇所と Project の引用一覧、specs/citation-uses.md）の CIT-01〜05 と FIX（#116 の不具合修正）の FIX-01〜02 は実装済み（Linux の Electron スモーク 15/15 PASS、Windows 実機は未確認）。BIB（v0.2.13 参考文献の確認・修正・手入力、specs/bibliography.md）は BIB-01〜05 が実装済み（Linux の Electron スモーク 14/14 PASS、Windows 実機は未確認）。STA（v0.2.14 執筆の記録、specs/writing-stats.md）は STA-01〜05 が実装済み（Linux の Electron スモーク 11/11 PASS、Windows 実機と日本語 IME は未確認）。STA-06〜10（2026-12-24、ダッシュボードと称号の拡張）は実装済み（同スモーク 18/18 PASS、Windows 実機は未確認）。QIN-08（v0.2.14 追加、PO 依頼：原稿に入っている引用から一部を切り出す）は実装済み（Linux の Electron スモーク 12/12 PASS、Windows 実機は未確認）。LIX（v0.2.15 ライブラリ索引、specs/library-index.md）は LIX-02・03・05 が検証済み（Windows 実機ノート 2026-12-08、ビルド 64a2203、自動 24 件と手 h1・h2 PASS）、LIX-01・04（h4・h3 が FAIL のため修正後に再確認）と LIX-06〜08（PO 2026-12-08 依頼の詳細検索・結果の画面・変化の自動検出）は実装済み（Linux の Electron スモーク 34/34 PASS、Windows 実機は未確認）。CNT（v0.2.16 表記の自動補完、specs/citation-notation.md）は CNT-01〜06 が検証済み（PO の Windows 実機ノート 2026-12-08、ビルド 10a1903、自動 18 項目と手確認 4 項目 PASS）。2026-12-10 の D-CNT-06（著者年方式で同上を使わない）は Linux の Electron スモーク 16/16 PASS、Windows 実機は未確認。MOD（v0.2.17 MOD ローダーと MOD 管理、specs/mod-manager.md）は MOD-01〜08 が実装済み（Linux の Electron スモーク 18/18 PASS、Windows 実機は未確認。安全対策 D-MOD-01 は PO 決定 2026-12-08（導入時の警告＋権限の宣言））。NUM（v0.2.18 数字表記の統一、specs/number-notation.md）は NUM-01〜06 が実装済み（Linux の Electron スモーク 23/23 PASS、Windows 実機は未確認）。LAY（v0.2.19 仮、段組み・縦横の自動判別、specs/layout-probe.md）は LAY-01〜05 が検証済み（Windows 実機ノート 2026-12-08、ビルド c9843e1 で自動 4 項目・目視 3 項目 PASS）。LAY-06（Reviewer の OCR ボタンで段ごとに読む、PO 決定 2026-12-10）は実装済み（コンテナで本物の NDLOCR-Lite 1.3.1 を使って確認、Windows 実機は未確認）。

## テストが無い要件
- INS-02（未署名）、LIC-01〜LIC-04：テストなし。COL-16：単体テストなし（ビルドのときに検査する）。
- REV-01（スマホ表記）：専用テストなし。

## 要確認の重点（詳細は各ファイル末尾）
1. 解決：PO 判断（2026-11-25）で、対応ブラウザーは Chrome・Edge・Vivaldi の 3 つ（登録先キーは Chrome と Edge の 2 つ。Vivaldi は Chrome のキーを借りる。Vivaldi は実機でも確認済み）、コードを正とする（collector.md 冒頭）。
2. 解決：PO 指示で、完了画面に任意の案内を実装（WIZ-02、94d82f9）。
3. 解決：ライセンス（PR #112）はこのブランチにマージ済み（license.md #1）。
4. 解決：PO 判断（2026-11-25、D075）で CLA 相当を採用（license.md #2）。
5. 解決：D074 の対象だった画面は、2026-12-09 の縮小でなくなった（WIZ-09 は廃止）。
6. 未署名・SmartScreen の注意書きは README にある。導入ガイドに実行手順まで書くかは未決定（installer.md 要確認 #2）。
7. REV：結合引用は開始ページだけが Shelf に届く、Shelf 同期済みの結合引用の解除が Shelf に及ばない問題（解決：PO 決定 2026-12-04 で承認歴のある結合引用の解除を拒否、REV-57。Shelf の取り下げ契約は別スライス）、画面操作に Command Registry の ID が無い、MAGINALIA_IDE/plan への書き戻しが未了（reviewer.md「未解決の判断」）。
8. SET（設定パネル）：Ctrl+W のフック 1 行を SET-12 の例外として認めるか、文書が無いときの Ctrl+W、smoke で検証できなくなった 3 件、実機未確認の項目（settings-panel.md の SET-01・SET-12・SET-14 の備考）。
9. 解決：PO 判断（2026-12-07）で、THM（テーマ）は夜テーマを 0.2.3 に同梱、テーマ画面の Figma 設計は後で、文字（フォント）は D-05 決定後に #56 で扱う（theme.md「決定事項」）。
10. MPJ（違う Project のファイルを同時に開く、specs/multi-project.md）は、PO が案 1「見るだけで横に開く」を選んだ（2026-12-25）。要件 MPV-01〜06 は実装済み。Windows の実機は未確認。CHO（章番号とアウトラインでの移動、specs/chapter-outline.md）は CHO-01〜02 が実装済み（Linux の Electron スモーク 19/19 PASS、Windows 実機は未確認）。
