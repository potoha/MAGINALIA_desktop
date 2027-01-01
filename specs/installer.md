# Windows インストーラ（未署名・Desktop ショートカット・アンインストール）

- 機能の略称：INS（要件 ID の接頭辞）
- 追加バージョン：v0.2.0。2026-12-09 の縮小（K1、PR #178）で、Collector の登録と解除をインストーラが受け持つようにした。2026-12-28 に、本書を今のコードに合わせて直した（PO 指示）。
- パス：特記がなければ `apps/desktop/` からの相対。コードは行番号ではなく名前で指す。

## 実装方針
- 根拠文書：`packaging/README.md`、`docs/desktop-alpha2-packaging.md`、`docs/collector-shrink.md`。
- 利用者がダウンロードするのは NSIS インストーラ `MAGINALIA-desktop-<version>-Setup.exe` 1 つ。外部のソフトは中に入れず、インストール中にダウンロードする（PO 決定 2026-12-29、INS-08・INS-09）。Collector の Host と拡張機能は、アプリの `resources` に入る。
- Collector の登録はインストールのときに書き（COL-02）、アンインストールのときに消す（INS-04）。
- インストーラのテストは、設定とスクリプトの静的な検査。動きは実機でしか確かめられない。

## 要件

### INS-01 インストーラの形式と識別
- 受け入れ条件：
  - ビルドの成果物の名前は `MAGINALIA-desktop-<version>-Setup.exe`、対象は Windows x64 の NSIS、言語は日本語（1041）。
  - 製品名（スタートメニュー、実行ファイル）は「MAGINALIA」で、コードネームを入れない。アプリの中に出る名前（窓の題、起動画面）は「MAGINALIA Alpha 3 dancing goat」で、別に持つ（`src/branding.ts`）。バージョンは `apps/desktop/package.json` の値。
  - `appId`（`org.maginalia.desktop.alpha1`）、staged manifest の名前、userData の場所は α1 から変えない。α1 の上にインストールしたとき、userData、Research Table、Shelf、初回セットアップの記録が残る。
  - インストール先の変更は許可しない（`allowToChangeInstallationDirectory`=false）。
  - 「自分のみ」のインストールに固定し、方式の選択ページ（自分のみ／全員）は出さない。管理者の権限は求めない（`allowElevation`=false）。
  - 最初に「ようこそ」のページが出る。追加コンポーネントとショートカットのページは残る。
- 関連コード：packaging/electron-builder.json；packaging/collector-install.nsh（`customInstallMode`、`customWelcomePage`）；packaging/installer-shortcut.nsh（`customPageAfterChangeDir`）
- テスト：`src/collector-install.test.ts`（installs per user only…）；`src/windows-distribution-metadata.test.ts`（成果物の名前・製品名・appId）；`src/application-identity.test.ts`（userData と staged manifest の名前、インストール先を変えさせないこと）。NOT VERIFIED：日本語（1041）の表示、α1 の上にインストールしてデータが残ること、追加コンポーネントとショートカットのページ（Windows の実機でインストールする）
- 実機：2026-12-13 の実機ノート（ビルド `8794708`）では、方式の選択ページがまだ出て FAIL。その後の `57636fd` では、試験用のインストーラで出ないことを確かめた。本物のインストーラの実機は未確認。
- 状態：実装済み

### INS-02 コード署名なし（未署名）
- 受け入れ条件：
  - 配布するインストーラ、アプリ本体、同梱の Host にコード署名を付けない。
  - 署名なしであるため、Windows の SmartScreen の警告が出ることは既知の制限として、リリースの案内に書く。
  - 実機: 未確認
- 関連コード：packaging/electron-builder.json（署名の設定なし）；scripts/build-collector-host.mjs（`writeNotice`。`signing: unsigned (SmartScreen warning is a known limitation)`）
- テスト：NOT VERIFIED（署名が無いことを調べる自動テストは無い。ビルドした実行ファイルのプロパティで署名が無いことと、SmartScreen の案内がリリースの案内にあることを人が確かめる）
- 状態：実装済み
- 備考：「署名なし」は設定が無いことで成り立つ。引継ぎ v4 §9-5 はコード署名を「PO の承認が要る」未了項目に置く。利用者向けの未署名・SmartScreen の注意書きは README にある（要確認 #2 は、導入ガイドにも手順を書くかの判断だけが残る）。

### INS-03 Desktop ショートカット（任意）
- 受け入れ条件：
  - インストール中のページ「ショートカットを選ぶ」に、チェックボックス「デスクトップにもショートカットを作る」が出て、初期状態はオフ。
  - オンのとき、`%DESKTOP%\MAGINALIA.lnk` を作り、インストール先の実行ファイルを指す。
  - 同じ名前のショートカットがすでにあるとき（更新・再インストールを含む）は、上書きも作成もせず、「同じ名前のショートカットがあるため、デスクトップには追加しませんでした。」と表示する。
  - アンインストール時にデスクトップのショートカットは削除しない。スタートメニューのショートカットはインストーラが管理する。
  - 以前の版の上にインストールするとき、`MAGINALIA desktop α1.lnk`（0.1.0）と `MAGINALIA Alpha2 Wild Berry.lnk`（0.2.x）は、リンク先がインストール先のその版の実行ファイルと一致するときだけ削除し、新しい名前のショートカットを作る。リンク先が違う、または確認に失敗したときは削除しない。事前リリース版の `MAGINALIA α2 wild berry.lnk` も同じ規則。
  - 実機: 未確認
- 関連コード：packaging/installer-shortcut.nsh（`MAGINALIA_DesktopShortcutPageCreate`、`customInstall`）；packaging/electron-builder.json；packaging/README.md
- テスト：`src/installer-shortcut.test.ts`（スクリプトの静的検査）。NOT VERIFIED：インストーラの画面と、実際にショートカットが作られる・残る・置き換わること（Windows の実機）
- 状態：実装済み
- 備考：`docs/desktop-alpha2-packaging.md` は、PowerShell 断片だけを単独で実行し、インストーラ全体の動作は未確認と記す。

### INS-04 アンインストール時の Collector 連携の後始末
- 受け入れ条件：
  - 本当のアンインストールのときだけ登録を消す。更新（`--updated`）のときは残す。
  - HKCU の Chrome と Edge のキー（COL-01）を別々に確かめ、既定値が、このインストール先の manifest か、K1 より前の場所（`%LOCALAPPDATA%\Programs\MAGINALIA Collector\org.maginalia.collector.json`）と等しいときだけ、値を消す。キーは空になったときだけ消す。ほかの値と、ほかのキーは残す。
  - K1 より前のフォルダーは消さない（消すのは利用者。WIZ-11 の案内）。
- 関連コード：packaging/collector-install.nsh（`customUnInstall`、`MAGINALIA_UnregisterIfOurs`）
- テスト：`src/collector-install.test.ts`（unregisters on a real uninstall only…。スクリプトの静的検査）。NOT VERIFIED：実際にレジストリの値が消えること（Windows の実機でアンインストールする）
- 実機：2026-12-13 の実機ノート（ビルド `8794708`）では、アンインストールの後も、K1 より前のフォルダーを指す登録が残って FAIL。原因は未調査。
- 状態：実装済み（上の FAIL が残っている）

### INS-05 アンインストール時のデータの保持
- 受け入れ条件：
  - アンインストールは、`%LOCALAPPDATA%\MAGINALIA`（binding、coordination、journal、recovery marker）、Shelf、Research Table、Projects、ブラウザーのプロフィールのデータ（Collector の保留中の引用を含む）、userData を削除しない。
  - `deleteAppDataOnUninstall` は false。
- 関連コード：packaging/electron-builder.json（`deleteAppDataOnUninstall`）；packaging/collector-install.nsh（`customUnInstall`）；packaging/web-install.nsh（`MAGINALIA_RemoveComponents`。消すのは INS-09 の部品のフォルダーだけ）
- テスト：`src/collector-install.test.ts`（unregisters on a real uninstall only…。Collector のスクリプトにファイルの削除が無いこと）；`src/windows-distribution-metadata.test.ts`、`src/application-identity.test.ts`（`deleteAppDataOnUninstall`）；`src/web-install.test.ts`（消すのは部品のフォルダーだけ）。NOT VERIFIED：アンインストールの後に本棚などが残ること（Windows の実機）
- 状態：実装済み（2026-11-25 の実機では、本棚などが残ることを確認した。その後アンインストールの処理が変わったので、検証済みから戻した）

### INS-06 Collector の同梱
- 受け入れ条件：
  - インストール先の `resources` に、`collector-host/`（Host 実行ファイル、manifest、`shelf_mutex.node`、LICENSE・NOTICE・NODE-LICENSE・PROVENANCE）と `collector-extension/` が入る。
  - Collector のためにインストール先の外へ書くのは、COL-02 の 2 つのレジストリの値だけ。
- 関連コード：packaging/electron-builder.json（`extraResources`）；scripts/stage-collector-payload.mjs（`stageCollectorPayload`）；scripts/verify-packaged-collector-payload.mjs（`verifyCollectorResources`）；packaging/collector-install.nsh（`MAGINALIA_RegisterCollectorHost`）
- テスト：`src/collector-install.test.ts`（ships the static manifest…）。NOT VERIFIED：`shelf_mutex.node` と LICENSE などがインストール先に入ること（ビルドして `verify:packaged-collector-payload` を実行する）
- 状態：実装済み
- 備考：中身の固定と検証は COL-16。

### INS-07 更新のときに動いている Host を止める
- 受け入れ条件：
  - インストールの前に、このインストール先の `resources\collector-host\` から動いている Host だけを、尋ねずに終わらせる。その後で、アプリが動いていないかの通常の確認をする。
  - ほかの場所から動いている Host は止めない。
- 関連コード：packaging/collector-install.nsh（`customCheckAppRunning`、`MAGINALIA_StopCollectorHost`）
- テスト：`src/collector-install.test.ts`（ends Host processes…。スクリプトの静的検査）。NOT VERIFIED：実際に終了すること（Windows の実機で更新する）
- 実機：2026-12-13 の実機ノートで、更新の 2 項目は PASS
- 状態：実装済み
- 備考：2026-12-09（K1）からある動きで、2026-12-28 に要件として加えた。

### INS-08 アプリの部品をインストール中にダウンロードする
- 受け入れ条件：
  - インストーラに、Electron、Pandoc、Reviewer、Collector の Host、アプリ本体を入れない。`MAGINALIA-desktop-<version>-app.7z` として、その版の GitHub Release からダウンロードする。
  - ダウンロードと SHA-512 の照合が終わるまで、入っている版（ファイル、登録、動いているアプリ）に触らない。中止・失敗のときは、前の版がそのまま残る。
  - 照合に合わないファイルは使わない。失敗したときは日本語で知らせ、再試行できる。
  - インストーラと同じフォルダーに、同じ名前で照合に合うファイルがあれば、それを使い、通信しない（オフラインのインストール）。
  - 最初のページで、ダウンロードする量とインターネットが要ることを知らせる。
- 関連コード：packaging/web-install.nsh；packaging/web-install-files.nsh；packaging/collector-install.nsh（`customCheckAppRunning`、`customWelcomePage`）；scripts/finish-installer.mjs
- テスト：`src/web-install.test.ts`；`test/web-install-smoke.mjs`（Windows。今回は未実行）。NOT VERIFIED：日本語の失敗の知らせと再試行、最初のページの案内（Windows の実機）
- 実機：未確認
- 状態：実装済み

### INS-09 文字認識（NDLOCR-Lite）を選んだ人だけがダウンロードする
- 受け入れ条件：
  - 「追加コンポーネント」で選んだときだけ、NDLOCR-Lite のパックをダウンロードし、SHA-512 を照合して `%LOCALAPPDATA%\MAGINALIA-components\ndlocr` に入れる。初期状態は、NDLOCR-Lite が入っていればオン、無ければオフ。
  - パックは `packaging/ndlocr-pack.json` で固定し、アプリの版ごとに作り直さない。同じパックが入っていれば、更新のときにダウンロードしない。
  - オフで進めると消す。ページが出ないとき（サイレント）は変えない。アンインストールで消し、更新では残す。
  - アプリは起動時に、同梱の契約（`ndlocr-runtime-contract.json`）と照合してから使う設定を書く。
- 関連コード：packaging/web-install.nsh；packaging/installer-shortcut.nsh；scripts/ndlocr-pack.mjs；src/ndlocr-runtime-configuration.ts；src/packaged-runtime-paths.ts（`resolveComponentsDirectory`）
- テスト：`src/web-install.test.ts`；`src/ndlocr-runtime-configuration.test.ts`；`test/web-install-smoke.mjs`（Windows。今回は未実行）。NOT VERIFIED：「追加コンポーネント」の初期状態（Windows の実機）
- 実機：未確認
- 状態：実装済み

### INS-10 取扱説明書を GitBook で開き、つながらないときは同梱の HTML を開く
- 受け入れ条件：
  - 「取扱説明書を開く」で、GitBook のサイトに届くときは、既定のブラウザーでそのサイトを開く。
  - 届かないとき（オフライン、4 秒以内に返事が無い、証明書の誤りを含むエラー）は、同梱の HTML（`resources/manual/index.html`）を開く。サイトの URL が未設定の間も同じ。HTML を開けないときは PDF を開く。
  - 通信するのは、人が説明書を開いたときだけ。
  - HTML は通信せずに読め、目次・検索・画像がある。GitBook、PDF と同じ `manual/` から作り、原稿が変わったのに作り直していなければテストが失敗する。
- 関連コード：src/user-guide.ts（`openUserGuide`、`USER_GUIDE_URL`）；src/main.ts（`openUserGuide`）；src/packaged-runtime-paths.ts（`resolvePackagedRuntimePaths`）；scripts/build-manual-html.mjs；packaging/electron-builder.json（`extraResources`）
- テスト：`src/user-guide.test.ts`。NOT VERIFIED：HTML の目次と検索が使えること、実際のブラウザーが開くこと（アプリで操作する）
- 実機：未確認
- 状態：実装済み
- 備考：PO 決定 2026-12-29。

## 要確認
1. α1 → α2 でデータが残ること、初回セットアップが再表示されないことを、実機または自動テストで確認した記録がない。
2. 未署名・SmartScreen の注意書きは README にある。導入ガイドと日本語マニュアルに、実行する手順まで書くかは未決定。
3. INS-04 の、古い登録が残る原因。
