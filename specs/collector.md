# Collector 連携（Native Messaging Host の登録・状態・保存先）

- 機能の略称：COL（要件 ID の接頭辞）
- 追加バージョン：v0.2.0。2026-12-09 の縮小（K1・K2、PR #178）で作りを変えた。2026-12-28 に、本書を今のコードに合わせて書き直した（PO 指示）。
- パス：特記がなければ `apps/desktop/` からの相対。コードは行番号ではなく名前で指す。

## 実装方針
- 根拠文書：`docs/collector-shrink.md`（PO 決定 2026-12-09）。`docs/collector-wizard-integration-design.md` の §2.3〜§6 はこれに置き換わった（経緯として残す）。
- Host の登録と解除はインストーラが行う（COL-02、INS-04）。アプリはレジストリを書かず、ファイルを置かず、消さない。状態を読んで見せ、拡張機能の読み込みを手伝うだけ。
- 描画側（renderer）は「意図（intent）」だけを送る。パスはどちらの向きにも渡さない（COL-13）。
- 対応ブラウザー（PO 確認 2026-11-25）：Chrome・Edge・Vivaldi の 3 つ。登録先のキーは Chrome と Edge の 2 つで、Vivaldi は Chrome のキーを借りる。
- 拡張機能は、ストアではなくフォルダーから読み込む（PO 決定 2026-12-09、C3 はやらない）。
- 実機：2026-12-13 の PO の実機ノート（ビルド `8794708`）で、登録と更新の項目は PASS。残る問題は INS-01 と INS-04 に書いた。

## 要件

### COL-01 Host の manifest と登録先の固定値
- 受け入れ条件：
  - manifest は決まった 1 つのファイルで、`name`=`org.maginalia.collector`、`type`=`stdio`、`path`=`MAGINALIA-Collector-Host.exe`（相対）、`allowed_origins`=`["chrome-extension://blgmoddncpknfnikdfnjelmdmphfgknf/"]` の 1 件だけ。インストール時にもアプリの中でも作らない。
  - 登録先は HKCU の `Software\Google\Chrome\NativeMessagingHosts\org.maginalia.collector` と `Software\Microsoft\Edge\NativeMessagingHosts\org.maginalia.collector` の既定値。値は、インストール先の `resources\collector-host\org.maginalia.collector.json`。ほかのキーと HKLM には書かない。
- 関連コード：packaging/collector-host/org.maginalia.collector.json；packaging/collector-install.nsh；src/collector-link.ts（`COLLECTOR_REGISTRY_KEYS`、`collectorManifestPath`）
- テスト：`src/collector-install.test.ts`（ships the static manifest…、registers Chrome and Edge…）；`src/collector-link.test.ts`
- 状態：実装済み

### COL-02 登録（インストーラ）
- 受け入れ条件：
  - インストールと更新のたびに、COL-01 の 2 つのキーへ、このインストール先の manifest のパスを書く。前の値（以前の版や別の場所を指すもの）は確認なしで置き換える。
  - Host をほかの場所へ写さない。
  - 本棚・引用データ・Research Table・保存先の設定には触れない。
- 関連コード：packaging/collector-install.nsh（`MAGINALIA_RegisterCollectorHost`）；packaging/installer-shortcut.nsh（`customInstall`）
- テスト：`src/collector-install.test.ts`（registers Chrome and Edge…。スクリプトの静的検査）。NOT VERIFIED：実際のレジストリへの書き込みと置き換え（Windows の実機。2026-12-13 の実機ノートでは PASS）
- 実機：2026-12-13 の実機ノートで PASS
- 状態：実装済み

### COL-03 修復（廃止）
- アプリからの修復は 2026-12-09（K1）になくした。登録が無いときは、インストーラをもう一度実行するよう案内する（WIZ-03）。
- 状態：廃止

### COL-04 起動時の自動更新（廃止）
- 2026-12-09（K1）になくした。アプリを更新すると、インストーラが Host・拡張機能のフォルダー・登録を新しくする（COL-02、INS-06、INS-07）。
- 状態：廃止

### COL-05 解除（廃止）
- アプリからの解除は 2026-12-09（K1）になくした。登録はアンインストールで消える（INS-04）。保存先だけの解除は COL-10。
- 状態：廃止

### COL-06 解除の取り消し（廃止）
- COL-05 と一緒になくした。
- 状態：廃止

### COL-07 状態の判定
- 受け入れ条件：
  - 状態を読むだけで、何も書かない・消さない。
  - 登録は Chrome と Edge のキーごとに、`ours`（このインストール先の manifest）、`absent`（値が無い）、`other`（ほかの値）、`unknown`（読めない）のどれか。パスは大文字小文字と区切り文字の違いを無視して比べる。日本語のユーザー名でも読める。
  - ほかに、同梱の拡張機能の版、最後の接触記録（COL-09）、K1 より前のフォルダー（`%LOCALAPPDATA%\Programs\MAGINALIA Collector`）が残っているかを返す。読めないものは「無し」とし、全体は失敗にしない。
  - Windows 以外では `not-windows`、インストーラで入れていない起動では `not-installed` と答え、何も読まない。
  - 結果にパス・本棚の UUID・本棚名を含めない。
- 関連コード：src/collector-link.ts（`createCollectorLink`、`classifyRegistration`、`parseRegExportDefault`）；src/collector-link-windows.ts（`readRegistryDefault`）；src/collector-link-ipc.ts（`CollectorLinkStatus`）
- テスト：`src/collector-link.test.ts`。NOT VERIFIED：Windows の実物のレジストリを読むこと（実機）
- 状態：実装済み

### COL-08 自己確認（廃止）
- 登録の後にアプリが Host を起動して確かめる処理は、2026-12-09（K1）になくした。つながったかは、拡張機能からの連絡で確かめる（WIZ-12）。
- 状態：廃止

### COL-09 Host の host_info と接触記録
- 受け入れ条件：
  - 許可 origin 以外から `host_info` を受けたとき、Host は `host_configuration_or_origin_invalid` を返す。
  - 許可 origin から `host_info` を受けたとき、`%LOCALAPPDATA%\MAGINALIA\integration\collector-contact.json` に、`version`・`protocol`・`hostVersion`・`extensionVersion`・`contactedAt` の 5 項目だけを書く。パス・本棚の UUID・本棚名・URL・引用文は書かない。
  - 値が変わらないときは 60 秒に 1 回まで。一時ファイルに書いて rename する。
  - 統合フォルダーの所有者・権限の確認に失敗したときは書かない。
  - `health` の `operations` 一覧に `host_info` がある。
- 関連コード：src/collector-contact-record.ts（`createCollectorContactRecorder`）；src/collector-native-host-product.ts（`handleCollectorProductRequest`）；src/collector-native-host-core.ts（`hostInfoResponse`、`healthResponse`）
- テスト：`src/collector-contact-record.test.ts`；`src/collector-native-host-product.test.ts`（production Host host_info）
- 状態：実装済み

### COL-10 保存先の設定と解除
- 受け入れ条件：
  - `maginalia.collector.configureSaveDestination` は、`shelf_location.yml` と D068 マーカーを読み、本棚名つきの確認ダイアログを出し、「この本棚に設定」を押したときだけ binding を書く。
  - 「キャンセル」のとき binding を書かない。マーカーが無効・競合・欠落のとき、binding を書かず、マーカーも作らず直さない。
  - `maginalia.collector.clearSaveDestination` は、確認の後に binding のファイルだけを消す。本棚は変えない。
  - 同時に 2 つは動かない（`busy`）。
  - 画面側へ返す結果に、本棚名・パス・UUID を含めない。
- 関連コード：src/collector-save-destination.ts；src/collector-save-destination-ipc.ts；src/collector-shelf-configuration.ts；src/main.ts（`runCollectorSaveDestinationCommand`）
- テスト：`src/collector-save-destination.test.ts`；`src/collector-shelf-configuration.test.ts`。NOT VERIFIED：同時に 2 つ動かしたときの `busy`（自動テストが無い。確認ダイアログを開いたまま、もう一度コマンドを実行する）
- 状態：実装済み
- 備考：binding の詳細は `docs/collector-host-binding.md`。

### COL-11 通知と α1 からの移行通知（廃止）
- 2026-12-09（K1・K2）に、通知とその画面をなくした。以前の版からの案内は WIZ-11 にある。
- 状態：廃止

### COL-12 テスト起動での連携の無効化（廃止）
- アプリが登録を書かなくなったので、テスト起動のときに止める書き込みが無い。テスト起動の分離そのものは `docs/desktop-e2e-isolation.md`。
- 状態：廃止

### COL-13 IPC は意図だけを送る
- 受け入れ条件：
  - 描画側が送れるのは、`status`・`openBrowserExtensions`・`copyExtensionPath`・`revealExtensionFolder`・`revealLegacyFolder` の 5 つの `intent` と、`openBrowserExtensions` のときの `browser`（`chrome`・`edge`・`vivaldi`）だけ。ほかの項目や値を含む要求は `invalid-request` で断る。
  - 受け付けるのは、本体の窓からの要求だけ。
  - 開く URL、実行ファイル名、フォルダーは main だけが決める。パスは描画側へ渡さない。
- 関連コード：src/collector-link-ipc.ts（`isCollectorLinkRequest`）；src/collector-link.ts；src/main.ts（`handleCollectorLinkRequest`）
- テスト：`src/collector-link.test.ts`（rejects anything but the enumerated intents、never carries a path to the renderer）；`test/collector-wizard-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：本体の窓以外からの要求を断ること（自動テストが無い）
- 状態：実装済み（2026-11-25 の検証は、作りを変える前のもの）

### COL-14 コマンドとメニュー
- 受け入れ条件：
  - コマンド ID は `maginalia.collector.setup`・`maginalia.collector.openBrowserExtensions`・`maginalia.collector.configureSaveDestination`・`maginalia.collector.clearSaveDestination` の 4 つ。
  - メニュー（ファイル）の表示は「Collector 連携を設定…」「Collector の保存先を設定…」「Collector の保存先を解除…」。
  - `openBrowserExtensions` は Chrome の拡張機能の画面を開く。開けなければ、アドレス欄に入れる文字を伝える。
- 関連コード：src/renderer/collector-commands.ts（`registerCollectorCommands`）；src/application-menu-contract.ts；src/renderer/main.ts
- テスト：`src/renderer/collector-wizard.test.ts`（Collector commands）；`src/application-menu.test.ts`
- 状態：実装済み

### COL-15 ブラウザーの組織ポリシー（廃止）
- ポリシーの判定は 2026-12-09（K1）になくした。ポリシーで禁止されたブラウザーでは、つながらないまま WIZ-12 の案内が出る。
- 状態：廃止

### COL-16 拡張機能の固定（pin）と同梱の検証
- 受け入れ条件：
  - Collector の ZIP は `runtime-versions.json` の `collectorExtension`（版 0.3.0、SHA-256、拡張機能 ID `blgmoddncpknfnikdfnjelmdmphfgknf`）に固定される。SHA-256、`manifest.version`、`manifest.key` から導いた ID のどれかが合わないとき、ビルドは失敗する。
  - ZIP の展開は、絶対パス・`..`・バックスラッシュ・重複・一覧外のエントリを拒否する。
  - `verify:packaged-collector-payload` が、`win-unpacked` の Host と拡張機能のファイルの過不足、manifest、版、ID、リンクが無いことを確かめる。
- 関連コード：packaging/runtime-versions.json（`collectorExtension`）；scripts/collector-payload.mjs（`readCollectorPin`、`verifyCollectorExtension`、`extractCollectorZip`）；scripts/stage-collector-payload.mjs（`stageCollectorPayload`）；scripts/verify-packaged-collector-payload.mjs（`verifyCollectorResources`）
- テスト：NOT VERIFIED（固定と展開の拒否を確かめる単体テストは無い。版や SHA-256 を変えた ZIP でビルドが失敗することを人が確かめる）
- 状態：実装済み

### COL-17 ブラウザー表（Chrome・Edge・Vivaldi）
- 受け入れ条件：
  - 対応ブラウザーは `chrome`・`edge`・`vivaldi` の 3 行。表示名、拡張機能の画面のアドレス、ボタンの呼び名を持つ。
  - 拡張機能の画面は、決まった実行ファイル名と URL の組で開く。そのブラウザーが Windows の App Paths に無ければ `browser-not-found` と答える。
  - 既定ブラウザーは調べず、どれもすすめない。
- 関連コード：src/collector-link-ipc.ts（`COLLECTOR_BROWSERS`）；src/collector-link.ts（`COLLECTOR_BROWSER_LAUNCHERS`）；src/collector-link-windows.ts（`browserRegistered`、`launchBrowser`）
- テスト：`src/collector-link.test.ts`（opens a browser's extensions page…）；`src/renderer/collector-wizard.test.ts`（step 2 follows…）。NOT VERIFIED：Windows の App Paths を読んで実物のブラウザーを開くこと（実機）
- 状態：実装済み

## 要確認
1. K3（引用を受け箱で受ける作り）は未着手。`docs/collector-shrink.md` の K3 に未決の点がある。
2. `MAGINALIA_IDE/plan` の記述との照合は未実施（この作業からは読めない）。
