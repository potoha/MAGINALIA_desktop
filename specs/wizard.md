# Collector 連携ウィザード（3 手順）

- 機能の略称：WIZ（要件 ID の接頭辞）
- 追加バージョン：v0.2.0。2026-12-09 の縮小（K2、PR #178）で 5 手順から 3 手順にした。2026-12-28 に、本書を今のコードに合わせて書き直した（PO 指示）。
- パス：特記がなければ `apps/desktop/` からの相対。コードは行番号ではなく名前で指す。

## 実装方針
- 根拠文書：`docs/collector-shrink.md`（PO 決定 2026-12-09）。
- 手順は 1 保存先を確かめる、2 拡張機能を読み込む、3 つながったか確かめる。登録はインストーラが済ませているので（COL-02）、ウィザードに登録・修復・解除は無い。
- 画面の中身は純粋な関数（`collector-wizard-steps.ts` の `wizardView`）が決め、操作と描画は `collector-wizard.ts`。
- 実機：2026-12-13 の PO の実機ノート（ビルド `8794708`）で、ウィザードの 8 項目が PASS。

## 要件

### WIZ-01 ウィザードの開き方
- 受け入れ条件：
  - コマンド `maginalia.collector.setup` でウィザードが開く。同時に開くのは 1 つだけ。開き直すと手順 1 から始まる。
  - 必要な 2 つの機能（Collector 連携と保存先の設定）が preload に無い環境では、「Collector 連携はこの環境では使えません。」を報告し、開かない。
  - Windows 以外と、インストーラで入れていない起動では、使えない理由だけを出し、手順は出さない。
  - 閉じても何も書かない。
- 関連コード：src/renderer/collector-commands.ts（`createCollectorWizardOpener`）；src/renderer/collector-wizard.ts（`openCollectorWizard`）；src/renderer/collector-wizard-steps.ts
- テスト：`src/renderer/collector-wizard.test.ts`；`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：preload に機能が無いときの「Collector 連携はこの環境では使えません。」の表示（`main.ts` は単体テストの対象外）
- 状態：実装済み

### WIZ-02 初回セットアップ完了画面からの任意の案内
- 受け入れ条件：
  - 初回セットアップの完了カードに、見出し「ブラウザー拡張 Collector（任意）」と案内文、「Collector を設定する」ボタンが出る。
  - ボタンを押したときだけ、Collector のウィザードが 1 回開く。押すまで開かず、何も書き込まない。
  - ボタンを押さずに「MAGINALIAを開く」で進めても、初回セットアップは従来どおり完了する。
  - ウィザードの起動手段が使えない環境では、案内の節を出さない。
  - 案内文は特定のブラウザー名（Edge など）や「おすすめ」を含まない。
- 関連コード：src/renderer/first-run-collector-guide.ts（`bindFirstRunCollectorGuide`）；src/renderer/main.ts（完了カードの節）
- テスト：`src/renderer/first-run-collector-guide.test.ts`。NOT VERIFIED：完了カードの見出し・ボタンの表示と、押さずに初回セットアップを終えられること（`main.ts` の DOM。アプリで初回セットアップを行う）
- 状態：検証済み（2026-11-25 最終チェック、実機 PASS。案内の節を隠す動きは単体テストのみ。開く先のウィザードはその後 3 手順に変わった）

### WIZ-03 手順の構成と進捗表示
- 受け入れ条件：
  - 手順は、保存先を確かめる、拡張機能を読み込む、つながったか確かめる、の順。各画面に「手順 n / 3」が文字で出る。
  - 「次へ」は、その手順の操作をしていなくても押せる。
  - Chrome と Edge のどちらのキーも `ours` でないとき（COL-07）は、どの手順でも、インストーラをもう一度実行するよう案内する。アプリからは直さない。
- 関連コード：src/renderer/collector-wizard-steps.ts（`WIZARD_STEP_COUNT`、`wizardView`）；src/collector-link-ipc.ts（`isCollectorHostRegistered`）
- テスト：`src/renderer/collector-wizard.test.ts`（numbers the steps 1-3…、asks for a reinstall…）；`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）
- 状態：実装済み

### WIZ-04 ブラウザーの選択（手順 2）
- 受け入れ条件：
  - Google Chrome・Microsoft Edge・Vivaldi の 3 つを、この順で並べる。はじめは Chrome が選ばれている。
  - 選ぶと、手順の文にある画面の場所とボタンの呼び名が、そのブラウザーのものに変わる。
  - 入っていないブラウザーも並ぶ。拡張機能の画面を開こうとしたときに、見つからなかったと伝える。
- 関連コード：src/renderer/collector-wizard-steps.ts；src/collector-link-ipc.ts（`COLLECTOR_BROWSERS`）
- テスト：`src/renderer/collector-wizard.test.ts`（step 2 follows…）；`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：3 つの並び順と、はじめに Chrome が選ばれた表示（アプリで手順 2 を開く）
- 状態：実装済み（2026-11-25 の検証は、作りを変える前のもの）

### WIZ-05 おすすめと初期選択（廃止）
- 既定ブラウザーの判定と一緒に、2026-12-09（K1・K2）になくした。初期選択は WIZ-04。
- 状態：廃止

### WIZ-06 既定ブラウザー別の案内文（廃止）
- WIZ-05 と同じ理由でなくした。
- 状態：廃止

### WIZ-07 ボタンの並び順
- 受け入れ条件：
  - 下の列は、左から「戻る」（手順 2・3 だけ）、主操作（手順 1・2 は「次へ」、手順 3 は「閉じる」）。
  - その手順の操作のボタンは、下の列ではなく本文の中に並ぶ。
  - 操作の実行中は、「戻る」「次へ」と操作のボタンを押せない。
- 関連コード：src/renderer/collector-wizard-steps.ts（`navigation`）
- テスト：`src/renderer/collector-wizard.test.ts`（手順の構成と操作）。NOT VERIFIED：実行中は「戻る」「次へ」と操作のボタンを押せないこと（自動テストが無い。アプリで操作中に確かめる）
- 状態：実装済み（2026-11-25 の検証は、作りを変える前のもの）

### WIZ-08 登録の結果表示（廃止）
- 登録はインストーラが行うので、ウィザードの登録の手順はなくした（COL-02）。
- 状態：廃止

### WIZ-09 policy でブロックされた場合（廃止）
- 組織のポリシーの判定と一緒になくした（COL-15）。D074（進めない）の対象だった画面は無い。
- 状態：廃止

### WIZ-10 保存先の確認（手順 1）
- 受け入れ条件：
  - 「保存先を確認する」を押すと、保存先の設定（COL-10）を実行する。`configured` か `already-configured` で書き込みが有効なら「保存先を確認しました。次へ進んでください。」を出す。
  - 書き込みが無効のとき、取りやめたとき、本棚が未設定のとき、別の操作の途中のとき、失敗したときは、それぞれの文を出す。
  - どの結果でも、次の手順へ進める。
- 関連コード：src/renderer/collector-wizard-steps.ts（`saveDestinationMessage`）
- テスト：`src/renderer/collector-wizard.test.ts`（words every save-destination result）
- 状態：実装済み

### WIZ-11 拡張機能の読み込み案内（手順 2）
- 受け入れ条件：
  - 選んだブラウザーの呼び名で、読み込みの手順 5 つを出す。
  - 「{ブラウザー名} で拡張機能の画面を開く」「フォルダーの場所をコピー」「フォルダーを開く」がある。開けなかったときは、アドレス欄に入力するよう伝える。フォルダーのパスは画面に出さない。
  - 前の版で読み込んだ人にも同じ手順を案内し、拡張機能を先に削除しなくてよいこと（削除すると、送信待ちの引用も消える）を書く。
  - K1 より前のフォルダーが残っているときだけ、「以前のフォルダーを開く」を出し、新しいフォルダーを読み込んだ後なら消してよいと書く。アプリは消さない。
- 関連コード：src/renderer/collector-wizard-steps.ts；src/collector-link.ts（`createCollectorLink`）
- テスト：`src/renderer/collector-wizard.test.ts`；`src/collector-link.test.ts`（copies or reveals only the fixed folders…）；`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：手順が 5 つ出ることと、画面にフォルダーのパスが出ないこと（アプリで手順 2 を見る）
- 状態：実装済み

### WIZ-12 接続の確認（手順 3）
- 受け入れ条件：
  - 「つながったか確かめる」を押したときだけ、接触記録（COL-09）を読む。自動では確かめない。
  - 10 分以内の連絡があれば「つながりました」と、拡張機能の版と時刻を出す。
  - 無ければ「まだ拡張機能からの連絡がありません。」と、確かめる所を出す。登録が無いときは、インストーラをもう一度実行することも出す。前に連絡があれば、その時刻を出す。
- 関連コード：src/renderer/collector-wizard-steps.ts（`connectionResult`）；src/collector-link-ipc.ts（`isRecentCollectorContact`、`COLLECTOR_RECENT_CONTACT_MS`）
- テスト：`src/renderer/collector-wizard.test.ts`（step 3 reports…、checks the connection only when asked）；`src/collector-link.test.ts`（counts a contact as recent…）
- 状態：実装済み
- 備考：拡張機能の版が付属の版と違っても、知らせない。

### WIZ-13 キーボード操作とアクセシビリティ
- 受け入れ条件：
  - ラベル付きのモーダルのダイアログで、手順が変わるとフォーカスが見出しへ移る。閉じると、開く前の場所へ戻る。
  - 結果は `role="status"`（`aria-live="polite"`）、問題は `role="alert"` に出る。同じ文を読み直させない。
  - すべての操作は文字ラベルのついた `<button>`。選んだブラウザーは `aria-pressed` で伝える。
  - Esc で閉じる。済んだ設定は取り消さない。
- 関連コード：src/renderer/collector-wizard.ts（`createDomWizardPanel`）
- テスト：`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）（見出しのフォーカス、結果の読み上げ欄、Esc）；`src/renderer/collector-wizard.test.ts`。NOT VERIFIED：閉じたあとのフォーカスの戻り先と、`role="alert"` の読み上げ（スクリーンリーダーつきでアプリを操作する）
- 状態：実装済み
