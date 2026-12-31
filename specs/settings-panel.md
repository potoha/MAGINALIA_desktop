# 中央ペイン設定パネル

- 機能の略称：SET（要件 ID の接頭辞）
- 追加バージョン：v0.2.2（2026-11-30 の Product Owner 決定で Shelf / Reviewer hotfix が 0.2.1 になり、旧 0.2.1 から 1 つ後ろにずれた。実装ブランチ名 `feat/settings-panel-0.2.1` と過去の handoff は旧表記のまま）
- デザイン：Figma `UAsUl5Yj1TuXJTPr4H1PwZ`（Page "Settings Panel"）。決定事項は 2026-11-24 の Product Owner 回答。
- Issue：potoha/MAGINALIA_desktop#125（親 #113）

## 実装方針

設計済み（2026-11-24、Opus）。確認した基準は dev0.2 HEAD `f2c390d`。参照 worktree（`1e423c0`、別ブランチ）との差は export 設定のファイル分割程度。根拠の plan は plan/19（Settings foundation、Settings Registry）と plan/23（Phase B、Phase E）。plan/19:1412「設定は Project に入れない」は renderer の app 設定の話とし、project 範囲は plan/23:290（project-local presentation の拡張）に沿う。Product Owner 回答で確定済み: タブ差し込みは案 A、IPC 追記を許可、旧ブロックは削除して置換、project 範囲は `.maginalia/settings.json`。

### 1. 永続化（user 範囲）
- 保存先は `userData/settings/user-settings.json`。形式は `{version:1, values:{<settingId>:value}, keybindings:{overrides:{}}}`、UTF-8、絶対パスを含まない。
- 書き込みは tmp → rename（`first-run-setup.ts`（`FirstRunJournalStore`・`constructor`・`load`・`save`） と同じ方式）。破損時は `.corrupt-<ts>` へ退避して既定値で起動する。未知の設定 ID は保持する。書き込み失敗は UI に表示し、メモリ上の値は維持する。
- 既存の `SettingsRegistry` と adapter（localStorage）は変更しない。ファイルを正本、localStorage を adapter が書くキャッシュとして扱う。起動時にファイル → registry の一方向で値を流し込み、パネルでの変更後にファイルへ書く。キーバインドも `KeybindingService.setBinding` / `resetBinding` を通して同様に扱う。
- 移行: ファイルが無い初回だけ、現在の registry 値とキーバインド上書き（localStorage 由来）をスナップショットし、`wx` で作成する。localStorage のキーは消さない。再移行はしない。

### 2. project 範囲
- `<project>/.maginalia/settings.json`（`{version:1, values:{...}}`）。テンプレートは `.maginalia/settings.template.json`（登録済み project 範囲の全設定と既定値。`wx` で作成し、存在すれば上書きせず通知する）。
- renderer は project のパスを持たない（`ProjectSummary` は `{projectId, displayName}`）。main 側のハンドラが現在の project root を依存注入で解決する。解決手段は U2 で `project-service` を確認する。
- project 範囲が 0 件の間は、「プロジェクト設定をすべてリセット」とテンプレート作成を無効にし、「プロジェクト範囲の設定はまだ登録されていません」と表示する。project 未オープンのときは「プロジェクトが開かれていません」と表示する。テストでは project 範囲の設定をテスト用レジストリで注入する。

### 3. 中央ペインのタブ（案 A、既存コード変更なし）
- モジュールが `section#settings-panel-host`（初期 hidden）を `.editor-area` の子に追加する。開くと `.editor-area[data-settings-open]` を立て、注入 CSS で `#editor`・`#markdown-preview`・`#central-service-view` を隠す（reviewer の開閉状態には触れない）。
- `#document-tabs` に `div.document-tab[data-settings-panel-tab]`（`role=tab`、閉じるボタン付き）を挿入する。`renderDocumentTabs` が作り直すため、`MutationObserver` で欠けたら再挿入する（挿入中は disconnect してループを防ぐ）。文書タブを選ぶとパネルを隠し、設定タブは残す。
- 単一インスタンスはモジュール内の状態で守る。開いていれば既存タブを選択する。閉じるときは、開く前にフォーカスしていた場所（無ければ現在の文書タブ）へフォーカスを戻す（現行コードに復帰処理は無いため、モジュールが記憶する）。
- タブ操作は `CentralTabHost` インターフェースの裏に隠し、0.3.0 で拡張点へ載せ替えられるようにする（境界テストで固定）。

### 4. モジュール境界とコマンド
```
apps/desktop/src/features/settings-panel/
  manifest.ts             id、コマンド、カテゴリ、依存
  shared/                 ipc-contract.ts（チャネル名と型）, preload-api.ts, settings-schema.ts, project-settings-template.ts
  main/                   settings-file-store.ts, project-settings-store.ts, settings-ipc-handlers.ts,
                          keybind-file-handlers.ts（OS のファイルダイアログ）, atomic-file.ts, register-main.ts
                          （全チャネルが送信元を検証する。`isTrustedSender` を渡さないと全要求を拒否する）
  renderer/               register.ts（登録の入口）, host/（中央ペインのタブ）, commands/（コマンドと確認ダイアログ）,
                          panel/（パネルの view）, shortcuts/（キー記録・一覧）, keybind-io/（keybind.json の書き出し・読み込み、旧キーバインドの検出）,
                          user-settings-sync.ts, project-settings-adapter.ts, value-sync.ts, settings-notices.ts, settings-panel.css
  *.test.ts               各ファイルの隣と boundary.test.ts
```
- ビルド対象に含まれるかは U1 で確認する。
- 既存ファイルへの変更: `renderer/main.ts` は旧ブロック（コマンド 3 件、SettingsCenter 生成、modal 許可リスト）の削除と `registerSettingsPanel({...})` の 1 回の呼び出し（ボタンの配線は変更なし）。`src/main.ts` は `registerSettingsPanelMain(...)` の 1 行。`src/preload-api.ts` は公開 1 行（と型 1 行）。`settings-center.ts` 本体は未参照のまま残す（削除は別途許可）。実際の変更は SET-12 の備考に記録した（U9）。
- コマンド ID は SET-10 の備考に一覧する。ボタン・メニュー・ショートカットは同じコマンドを dispatch する。確認ダイアログはコマンド側で開くため、パレットからも確認を回避できない。
- 確認ダイアログはモジュール内の `<dialog role="alertdialog">`（フォーカストラップ、Esc でキャンセル、初期フォーカスはキャンセル）。`window.confirm` は使わない。
- 設定行の入力: boolean は `role="switch"`、enum はセレクト、string はテキスト、number は `<input type="number">`（min / max は options から）。0.2.2 では number の登録設定は 0 件で、テスト用レジストリで検証する。検証失敗は保存せず、`aria-describedby` でエラー行に関連づける。

### 5. ショートカット
- 一覧は `commandRegistry` の public コマンドと `KeybindingService` の実効バインドから作る。検索はコマンド名・ID の部分一致。
- 記録は `parseKeyboardEvent` / `formatKeybinding` を再利用し、`settings-center.ts` の挙動を新しい入力欄へ移植する。Esc は記録だけをキャンセルし、タブやダイアログを閉じない。
- `setBinding` が `kind:"conflict"` を返したら衝突先を表示し、置換・キャンセルを選ばせる（`makeConflictPanel` 相当を新実装）。予約キーは `isSafeUserBinding` に従う。リセットはコマンド単位で `resetBinding` を呼ぶ。
- 「ショートカット一覧」は別カテゴリ。`maginalia.settings.shortcuts` と `maginalia.help.cheatSheet` が、それぞれのカテゴリを開く。

### 6. 実装単位（約 10。U1〜U8 は新規ファイルのみ。U9 から既存ファイルに触れるため、実装許可後）
| 単位 | 内容 | 担当 | 要件 |
| --- | --- | --- | --- |
| U1 | スキーマ（version、破損、未知 ID）、テンプレート生成、manifest、境界テスト枠 | implementer | SET-07, 08, 12 |
| U2 | main 側ファイルストア（user / project、atomic、`wx`）、IPC ハンドラ、project root 解決の確認 | implementer | SET-07, 08 |
| U3 | renderer 同期（hydrate、mirror、移行）、project adapter | implementer | SET-08 |
| U4 | パネルのビューモデルと DOM（カテゴリ移動、検索、行、トグル、エラー、変更済み、テーマのプレースホルダ） | implementer | SET-02, 03, 13 |
| U5 | タブ host（差し込み、単一、フォーカス復帰、open / close） | deep-implementer | SET-01 |
| U6 | 確認ダイアログ、リセット系コマンド、0 件時の無効表示 | implementer | SET-04, 05, 06, 07, 10 |
| U7 | ショートカット（一覧、検索、記録、衝突、リセット）、cheatsheet カテゴリ | deep-implementer | SET-09 |
| U8 | アクセシビリティ仕上げ（switch、3px outline、24px、コントラスト）、Figma 照合 | implementer | SET-11 |
| U9 | 統合（旧ブロック削除と 3 つの 1 行、smoke セレクタ更新、境界テスト確定） | implementer + reviewer | SET-12, 14 |
| U10 | 実機確認（再起動保持、移行、キー記録の Electron smoke）、plan 書き戻し、状態更新 | runner + 人間 | SET-08, 09 |

reviewer は U2、U3、U5、U7、U9 の後に入れる。

### 7. リスク
1. U5 の `MutationObserver` はタブの再描画への追従に依存する。ちらつきやフォーカス欠落が出たら、既存コードへ拡張点を足す案 B を Product Owner に上げる。
2. localStorage とファイルの二重書き込みのずれ。ファイルを正本とし、起動時は必ずファイル → registry の一方向にする。
3. localStorage を消した状態では、hydrate が初回描画より遅れて文字方向などが一瞬既定値になる。
4. project root の解決手段が未確認。U2 で確認し、無ければ blocker として報告する。
5. 再起動保持とキー記録はモックで検証済みにしない（U10）。`settings-smoke` のモーダル前提セレクタは新契約に合わせて更新し、検証する挙動は減らさない。
6. `settings-center.ts` は未参照のまま残る。
7. number 設定は 0.2.2 では登録 0 件で、実利用の検証は後続版。
8. （U7a レビュー、U9 の受け入れ条件）ショートカット記録中は、renderer の window keydown capture ハンドラ（main.ts の dialog / .command-palette の早期 return）とネイティブメニューのアクセラレータが、コマンドを実行してはならない。U9 で、U7a が export する述語（記録中の recorder かどうか）を、メニュー snapshot の modalOpen 相当に結線した（`isModalOpen()`。記録中と確認ダイアログ表示中は、メニューのコマンドを無効にし、`onApplicationCommand` も無視する）。window の keydown では、モジュールが先に登録した capture リスナーが、記録中の recorder のキー（修飾キー〔Ctrl / Alt / Meta〕の付かない Tab / Enter を除く。Shift 単独は素通しのままなので、Tab / Shift+Tab のフォーカス移動は壊れない。Ctrl+Tab や Ctrl+Enter などは記録される）に `preventDefault` で印をつけ、既存のハンドラは `event.defaultPrevented` で早期 return する。実機（OS 予約キー、IME、ネイティブメニュー）での確認は U10。
9. （U10 の確認項目）実機の Electron で、Ctrl+S と Ctrl+Shift+P の記録、衝突表示、記録中の Esc で設定タブが閉じないこと、IME オンでの記録、パネルを隠したときの記録状態の解除（blur）、再起動後のキーバインド復元（置き換えで奪った既定のキーを含む）。
10. 既定のキーを置き換えで奪われたコマンドについて、再起動後に「既定のキーが隠れている」通知（default-shadowed）は出ない（奪われた側が null の override として扱われるため）。0.2.2 では許容し、必要なら KeybindingService 側の拡張を後続で検討する。

### Product Owner の決定（2026-11-29、Jupyter note で確定。受け入れ条件に反映済み）
- SET-12 の文言は「各既存ファイルへの追加は登録呼び出し 1 行（旧ブロックの削除とビルド設定の include は除く）」とする（SET-12 に反映済み）。
- SET-05 の「ユーザー設定をすべてリセット」にキーバインドは含めない（ショートカットはコマンド単位で戻す）。カテゴリのリセットは確認つき（U8 で実装済み）。

## 決定済みの UI 方針（Product Owner）

- boolean はトグル（`role="switch"`）。
- 左のカテゴリはクリックで該当セクションへ移動する方式（全カテゴリを縦に並べる）。絞り込み方式ではない。
- 設定を開く手段は、コマンドパレットを含むコマンド経由。
- 「プロジェクト設定の初期化」「プロジェクト設定テンプレートの作成」「ユーザー設定の初期化」のボタンを用意する。
- ショートカットはパネル内の入力欄から登録できる。機能（コマンド）を検索できる。これが完成の関門。
- テーマカテゴリは 0.2.3 で作る。0.2.2 では無効表示のプレースホルダのみ。

## 要件

### SET-01 中央ペインのタブとして開く
- 受け入れ条件：コマンド `maginalia.settings.open` を実行すると、中央ペインに「設定」タブが開く（モーダルではない）。すでに開いているときは新しいタブを作らず、既存のタブを選択する。閉じる操作でタブが閉じ、開く前にフォーカスしていた場所（無ければ現在の文書タブ）にフォーカスが戻る。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/host/settings-tab-host.ts、apps/desktop/src/features/settings-panel/renderer/host/central-tab-host.ts（タブの差し込み・単一インスタンス・フォーカス復帰）、apps/desktop/src/features/settings-panel/renderer/register.ts（`maginalia.settings.open` / `close` / `focusSearch` / `shortcuts` / `maginalia.help.cheatSheet` の登録、`closeIfSelected`、`claimCloseChord`）、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts（`openSettings`、Reviewer 警告、`suspendServiceView` / `resumeServiceView`）；apps/desktop/src/renderer/main.ts（登録 1 箇所、Ctrl+W のフック 1 行、Reviewer view の退避・復帰の関数）
- テスト：apps/desktop/src/features/settings-panel/renderer/host/settings-tab-host.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts、apps/desktop/src/features/settings-panel/boundary.test.ts；apps/desktop/src/settings-smoke.ts、apps/desktop/test/workbench-ui-smoke.mjs（更新済み・実機未実行）
- 状態：検証済み
- 備考：既存のコマンド ID を維持する。`maginalia.settings.shortcuts` と `maginalia.help.cheatSheet` も、同じタブの該当カテゴリを開く。
- 既知の制限（0.2.2、U5 レビュー R2）：設定タブが前面のとき、すでにアクティブな文書をエクスプローラから開き直しても、設定が前面のまま切り替わらない（アクティブな viewId が変わらず、案 A では検知できない）。文書タブのクリック、別文書の選択、Ctrl+Tab では切り替わる。解消は 0.3.0 のシェル再構築で扱う。
- 決定（U9、2026-11-29。推奨案を実装。Product Owner の確認は未）：設定が前面のとき、`maginalia.document.closeView`（メニュー「タブを閉じる」、パレット）は、見えていない裏の文書ではなく設定タブを閉じる。文書タブの「×」ボタンは、そのタブの文書を閉じる（設定が前面でも）。実装は `closeView` ハンドラの 1 行（`settingsPanel.closeIfSelected()`）。
- 訂正（実機 FAIL、項目 11。Product Owner 判定、2026-11-29）：上の U9 の前提は誤りだった。Ctrl+W はネイティブメニュー「ウィンドウ > 閉じる」（`role: "close"`、`application-menu-contract.ts`）のアクセラレータで、`maginalia.document.closeView` には既定のショートカットが無い（`DEFAULT_KEYBINDINGS` に無く、Ctrl+W は予約済みで再割り当てもできない）。このため、設定タブが前面でも Ctrl+W は renderer に処理されずネイティブの role に落ち、ウィンドウが閉じてアプリが終了した。直前の「文書が 0 件のとき Ctrl+W で設定を閉じられない」を既知の挙動とした判断は取り消す。
- 決定（Product Owner の FAIL 判定を受けた修正、2026-11-29）：設定タブが前面のとき（文書の有無にかかわらず）、閉じるショートカット（既定の Ctrl+W。macOS は Cmd+W。`closeView` に別のショートカットを割り当てていればそれも）は設定タブを閉じ、アプリは終了しない。実装は設定モジュール内の window capture keydown リスナー（`register.ts` の `claimCloseChord`）で、`maginalia.settings.close` を実行し、`preventDefault` でネイティブのアクセラレータを止める。設定のダイアログ表示中は、キーを止めるだけで何も閉じない（記録中のショートカット記録欄が先に押下を取るのと同様）。設定が前面でないとき（文書だけを開いているとき、何も開いていないとき）の Ctrl+W は従来どおりネイティブの role に任せる。既存ファイルへの変更は増やしていない（`main.ts` の Ctrl+W フック 1 行は、メニュー・パレット経由の `closeView` 用に残す）。
- 既知の制限（上の修正後）：文書が 1 つも開かれていないとき、メニュー「タブを閉じる」とパレットの `closeView` は `when`（`editor.hasDocument && document.hasMainView`）で無効なので、これらでは設定タブを閉じられない（Ctrl+W、タブの「×」、`maginalia.settings.close` で閉じられる）。
- 決定（Product Owner、2026-11-29。既存の Ctrl+W 割当を整理した）：(1) `maginalia.document.closeView` の既定ショートカットを `Mod+W`（Windows/Linux は Ctrl+W、macOS は Cmd+W）にした（`keybinding-service.ts` の `DEFAULT_KEYBINDINGS`）。文書が前面なら、その文書タブだけを閉じる。(2) 文書が 0 件のとき Ctrl+W は何もしない（`closeView` は無効だが、グローバルのキー処理がキーを止める。ウィンドウは閉じない）。(3) Windows/Linux では、ネイティブメニュー「ウィンドウ > 閉じる」から Ctrl+W のアクセラレータを外した（`application-menu.ts`。role をやめ、`Alt+F4` を表示だけして `registerAccelerator: false` にした通常の項目にし、クリックで自分のウィンドウを閉じる）。ウィンドウを閉じる手段は、メニュー項目、Alt+F4、ウィンドウの「×」として残る。macOS はネイティブの role のまま（Cmd+W も role が持つ）で、renderer が先にキーを処理して止める前提（要確認）。(4) 予約キー：`Mod+W` を、manifest の role 由来の予約（`APPLICATION_MENU_ROLE_RESERVED_KEYBINDINGS`）から外し、macOS だけの予約（`MAC_RESERVED_KEYBINDINGS`）にした。既定値の `closeView` 自身は常に許可される。(5) 設定が前面のとき、`claimCloseChord` が先に設定タブを閉じる（上の決定と矛盾しない）。上の「設定が前面でないとき … ネイティブの role に任せる」は、この決定で置き換わった（文書だけが前面のときは、文書タブを閉じる）。
- 修正（reviewer 指摘 軽微 3 件、2026-11-29）：`claimCloseChord` は、(a) 閉じた直後は、押しっぱなしの自動リピート（`event.repeat`）を、次の新しい押下まで止める（閉じたあとに裏の文書まで閉じない）。(b) グローバルのキー処理と同様に、`dialog` / `.command-palette` の中のキーは奪わない（設定自身のダイアログ表示中は、従来どおりキーを止めて何も閉じない）。
- 既知の制限：Cmd+W と、コマンドパレットなどの上でのキー（macOS）は、ネイティブの role に落ちてウィンドウが閉じる可能性がある。実機未確認（要確認）。
- 決定（Product Owner、2026-11-29）：Reviewer のタブ対応（タブ選択に合わせた native view の bounds・表示の切り替え）と、設定と Reviewer の並置は 0.3.0 のシェル再構築（自由なパネルレイアウト）で扱う。0.2.2 は下の方針で進める。
- 決定（Product Owner、2026-11-29、改訂）：Reviewer（native の WebContentsView）が開いているときに設定タブを開こうとすると、警告ダイアログ（「Reviewer を閉じます。作業中の状態は失われます」）を出し、承認したときだけ Reviewer を閉じて設定を開く（取り消しなら開かない）。Reviewer が開いていなければ確認なしで開く。閉じる処理は既存コマンド `maginalia.shelf.closeReviewer`（native view は破棄され、再度開くと新規に作り直される）を U9 で確認つきの `dismissServiceView` として渡す。これ以上の対応は 0.3.0 のシェル再構築で扱う。CSS で DOM だけを隠しても native view が重なって残るため。Reviewer 内の未保存の作業状態は失われうる。
- 訂正（実機 FAIL、項目 3。Product Owner 判定、2026-11-29）：警告ダイアログは renderer の DOM（`<dialog>`）なので、Reviewer の native view（`contentView.addChildView`、ページより常に前面）の後ろに隠れ、見えず操作もできなかった。ダイアログが開いたまま残るため、以後の設定を開く操作も「別の確認が出ている」扱いで何も起きなかった。修正：確認を出す前に Reviewer の native view を、既存の bounds 経路（`maginalia.setReviewerViewBounds`。新しい IPC は作らない）でウィンドウの右外へ退避し（`suspendServiceView`）、取り消し・Esc・閉じる失敗のときは元の位置へ戻す（`resumeServiceView`）。承認のときは戻さずに、そのまま `maginalia.shelf.closeReviewer` で閉じる。退避できなかったときは、ダイアログを出さずに設定を開かない（失敗として通知する）。退避中のウィンドウのリサイズでも view は戻らない。キーボードのフォーカスが Reviewer の webContents に残る場合があり得る（マウス操作は可能）。実機は未確認。
- 既知の制限（上の修正後）：Reviewer が前面のまま他の設定の確認ダイアログ（ユーザー設定のリセット等、設定タブを開いたあとに Reviewer を開いた状態）を出すと、同じ理由で隠れる。0.3.0 のシェル再構築で扱う。

### SET-02 カテゴリ移動と検索
- 受け入れ条件：左のカテゴリをクリックすると、右の一覧が該当セクションの先頭までスクロールし、そのカテゴリが選択状態になる。検索ボックスに入力すると、タイトル・説明文・ID が一致する設定行だけが表示される。一致が 0 件のときは空状態の文言が表示される。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/panel/view-model.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.test.ts
- 状態：検証済み
- 備考：

### SET-03 設定行の入力と状態表示
- 受け入れ条件：boolean はトグル、enum はセレクト、number は数値入力、string はテキスト入力で編集できる。各行に、範囲（ユーザー／プロジェクト）、説明文、既定値と異なるときの「変更済み」表示がある。検証に失敗した値は保存されず、行内にエラー文言が表示され、入力欄がエラーに関連づけられる。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/panel/view-model.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.test.ts
- 状態：検証済み
- 備考：現行の登録設定（文字方向、用紙サイズ、ページの向き、段落の字下げ、ヘッダー左／中央／右、ページ番号）の ID と値を変えない。

### SET-04 行・カテゴリ単位の既定値への復元
- 受け入れ条件：行の「既定値に戻す」で、その設定が既定値に戻り、変更済み表示が消える。カテゴリの「カテゴリをリセット」で、そのカテゴリの全設定が既定値に戻る。どちらもコマンドパレットから実行できる。カテゴリのリセットは確認ダイアログつき（Product Owner 決定）で、確認すると実行され、キャンセルすると何も変わらない。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts（`resetSetting` / `resetCategory` / `resetCurrentSetting` / `resetCurrentCategory`）、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.ts（行・カテゴリのボタン）、apps/desktop/src/features/settings-panel/renderer/register.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts
- 状態：検証済み
- 備考：

### SET-05 ユーザー設定の初期化
- 受け入れ条件：「ユーザー設定をすべてリセット」を押すと、アプリ内の確認ダイアログ（`window.confirm` ではない）が開く。確認すると、ユーザー範囲のすべての設定が既定値に戻る。キャンセルすると何も変わらない。プロジェクト範囲の設定には影響しない。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts（`resetUser`）、apps/desktop/src/features/settings-panel/renderer/commands/confirm-dialog.ts、apps/desktop/src/features/settings-panel/renderer/panel/actions-bar.ts（ボタン）
- テスト：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts、apps/desktop/src/features/settings-panel/renderer/commands/confirm-dialog.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/actions-bar.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts
- 状態：検証済み
- 備考：

### SET-06 プロジェクト設定の初期化
- 受け入れ条件：「プロジェクト設定をすべてリセット」を押すと確認ダイアログが開く。確認すると、現在のプロジェクトのプロジェクト範囲の設定だけが既定値に戻る。ユーザー範囲の設定とほかのプロジェクトには影響しない。プロジェクトが開かれていないときは、操作が無効になり、理由が表示される。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts（`resetProject`）、apps/desktop/src/features/settings-panel/renderer/project-settings-adapter.ts、apps/desktop/src/features/settings-panel/renderer/panel/actions-bar.ts（無効表示と理由）
- テスト：apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts、apps/desktop/src/features/settings-panel/renderer/settings-sync.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/actions-bar.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts
- 状態：検証済み
- 備考：現在、プロジェクト範囲の登録設定は 0 件。0 件のときの挙動（ボタンの有効・無効）は設計で決める。

### SET-07 プロジェクト設定テンプレートの作成
- 受け入れ条件：コマンドを実行すると、現在のプロジェクトに、登録済みのプロジェクト範囲の全設定とその既定値を含む設定テンプレートのファイルが作られる。同名のファイルがすでにある場合は上書きせず、その旨を通知する。ファイルは UTF-8 で、機械固有の絶対パスを含まない。
- 関連コード：apps/desktop/src/features/settings-panel/shared/project-settings-template.ts、apps/desktop/src/features/settings-panel/main/project-settings-store.ts（`writeProjectSettingsTemplate`）、apps/desktop/src/features/settings-panel/main/settings-ipc-handlers.ts、apps/desktop/src/features/settings-panel/renderer/project-settings-adapter.ts（`createTemplate`）、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts（`createProjectTemplate`）
- テスト：apps/desktop/src/features/settings-panel/shared/project-settings-template.test.ts、apps/desktop/src/features/settings-panel/main/settings-main.test.ts、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts
- 状態：検証済み
- 備考：ファイル名・場所・形式は設計で決める。

### SET-08 設定の永続化
- 受け入れ条件：ユーザー設定を変更してアプリを再起動しても、変更が保持されている。0.2.0 までの localStorage の値（`maginalia.renderer.preferences.v1`）は、初回起動時に新しい保存先へ移行され、失われない。
- 関連コード：apps/desktop/src/features/settings-panel/shared/settings-schema.ts、apps/desktop/src/features/settings-panel/main/settings-file-store.ts、apps/desktop/src/features/settings-panel/main/settings-ipc-handlers.ts、apps/desktop/src/features/settings-panel/main/register-main.ts、apps/desktop/src/features/settings-panel/shared/preload-api.ts、apps/desktop/src/features/settings-panel/renderer/user-settings-sync.ts、apps/desktop/src/features/settings-panel/renderer/value-sync.ts、apps/desktop/src/features/settings-panel/renderer/register.ts；apps/desktop/src/renderer/main.ts（`requireExportController`・`updateExportPresentationSettings`：localStorage adapter）、apps/desktop/src/renderer/renderer-preferences.ts；apps/desktop/src/main.ts（`registerSettingsPanelMain` 1 行）、apps/desktop/src/preload-api.ts（`settingsPanel` 公開）
- テスト：apps/desktop/src/features/settings-panel/shared/settings-schema.test.ts、apps/desktop/src/features/settings-panel/main/settings-main.test.ts、apps/desktop/src/features/settings-panel/renderer/settings-sync.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts、apps/desktop/src/preload-api.test.ts；apps/desktop/src/settings-smoke.ts（ファイルの往復と再起動後の保持。更新済み・実機未実行）
- 状態：検証済み
- 備考：実機での再起動確認が必要（モックでは検証済みにしない）。登録設定でない `optimizeDroppedImages` と `version` は移行対象外で、localStorage（`maginalia.renderer.preferences.v1`）に残る。
- 例外（AGENTS.md の不変条件による）：機械固有の絶対パス風の値（ドライブレター、UNC、`file://` など）は、移行・保存の対象にしない。拒否された値はそのセッション中だけ有効で、再起動後は既定値に戻り、通知される。
- 決定（Product Owner、2026-11-29）：ファイルの契約は文字列のみで、既定のバインドがあるコマンドの「解除」は保存しない。0.2.0 で解除していたキーは初回移行・再起動で既定値に戻る（初期化する仕様）。代わりに SET-15・16 を設ける。破損・新しい版のファイルのときは、設定を既定値で動かす（localStorage の保存値も既定値で上書きする）。

### SET-09 ショートカットの登録と機能検索
- 受け入れ条件：「ショートカット」カテゴリで、(a) コマンドの一覧が表示され、(b) 検索ボックスにコマンド名、コマンド ID、または現在のキー（表示形式・正規化形式）の一部を入力すると、一致するコマンドだけが表示され、(c) コマンドの入力欄にフォーカスして実際にキーを押すと、そのキーの組み合わせが登録され、(d) ほかのコマンドと衝突するときは衝突先が表示され、(e) 記録中に Esc を押すとキャンセルされ、(f) 登録した組み合わせは再起動後も有効で、(g) コマンドごとに既定値へ戻せる。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/shortcuts/shortcuts-category.ts（`mountShortcuts`）、apps/desktop/src/features/settings-panel/renderer/shortcuts/shortcuts-model.ts、apps/desktop/src/features/settings-panel/renderer/shortcuts/cheatsheet-category.ts、apps/desktop/src/features/settings-panel/renderer/register.ts（記録中のキーを `preventDefault` で確保する window capture リスナー、ネイティブメニューの `isModalOpen`）、apps/desktop/src/renderer/main.ts（`submitProjectCreation`：`event.defaultPrevented` の早期 return）
- テスト：apps/desktop/src/features/settings-panel/renderer/shortcuts/shortcuts-category.test.ts、apps/desktop/src/features/settings-panel/renderer/shortcuts/shortcuts-model.test.ts、apps/desktop/src/features/settings-panel/renderer/shortcuts/cheatsheet-category.test.ts、apps/desktop/src/features/settings-panel/renderer/shortcuts/shortcuts-toolbar.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts；apps/desktop/src/settings-smoke.ts（OS のキー入力。更新済み・実機未実行）
- 状態：検証済み
- 備考：完成の関門。現行の SettingsCenter の Shortcuts タブ（`shortcut-recorder`、衝突通知）の挙動を引き継ぐ。「ショートカット一覧」（cheatsheet）は、別カテゴリとして残す。

### SET-15 キーバインドのファイル書き出しと読み込み
- 受け入れ条件：「ショートカット」カテゴリから、現在のキーバインド上書きを `keybind.json` として書き出せ、同じ形式のファイルを読み込める。読み込み前に、適用される差分（コマンド、現在のキー、読み込むキー、衝突）を確認でき、承認したものだけが適用される。壊れたファイルや未知のコマンド ID は、既存の設定を変えずに理由を表示して拒否・無視される。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-file.ts、apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-plan.ts、apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-io.ts、apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-review-dialog.ts、apps/desktop/src/features/settings-panel/main/keybind-file-handlers.ts、apps/desktop/src/features/settings-panel/shared/preload-api.ts、apps/desktop/src/features/settings-panel/renderer/register.ts（`createKeybindFilePort`）
- テスト：apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-file.test.ts、apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-io.test.ts、apps/desktop/src/features/settings-panel/main/keybind-file-handlers.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts、apps/desktop/src/preload-api.test.ts
- 状態：検証済み
- 備考：Product Owner 決定（2026-11-29）。解除状態（unbound）の保存はこの機能の範囲外（SET-08 の決定どおり、保存しない）。形式（version 付き、コマンド ID → キー文字列）と、書き出し・読み込みのコマンド ID は設計時に決める。コマンドは SET-10 の方針に従い、パレットから実行できる。U7 の範囲。

### SET-16 更新時の旧キーバインドの引き継ぎ確認
- 受け入れ条件：新しい版への更新後の初回起動で、旧版が保存していたキーバインド上書きが残っている（0.2.0 の localStorage にある）場合、自動では適用せず、読み込むかどうかをユーザーに尋ねる。「読み込む」を選ぶと SET-15 と同じ差分確認を経て適用され、「読み込まない」を選ぶと既定値のまま、再度は尋ねない。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/keybind-io/legacy-keybindings.ts、apps/desktop/src/features/settings-panel/renderer/register.ts（旧データを KeybindingService の作成前に控え、hydrate 後に 1 回だけ尋ねる。サービスは `storage: null`）、apps/desktop/src/features/settings-panel/renderer/keybinding-service-factory.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/keybind-io/legacy-keybindings.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts
- 状態：検証済み
- 備考：Product Owner 決定（2026-11-29）。「関連レジストリ内」は、旧版の保存領域（0.2.0 の localStorage にあるキーバインド上書き。実コードのキーは `maginalia.keybindings.v1`、`maginalia.renderer.preferences.v1` ではない）と解釈した。「読み込まない」の決定は、同じ localStorage の小さなマーカー `maginalia.settings.legacyKeybindingsPrompt.v1` に保存する（設定の正本ではない）。U9 は KeybindingService を作る前に旧データを検出し、service は `storage: null` で作る（旧上書きの自動適用と、U3 の初回移行へのコピーを防ぐ）。**要確認**：Windows のレジストリや別の保存先を指していた場合は訂正が必要。初回移行（SET-08）が通常の値を移すのとは別に、キーバインドは確認つきで引き継ぐ。U7 の範囲。**既知の制限（0.2.2）**：Mod など、起動後に遅れて登録されるコマンド向けの旧上書きは、検出の時点で未登録のため「未知のコマンド」として扱われ、引き継ぎの対象にならない。
- 実機確認（Product Owner、2026-12-07）：`docs/handoff/0.2.1-human-notes-v5.ipynb` を実行し、18 項目すべて PASS（総合 PASS）。隔離した userData で Electron を起動し、0.2.0 形式の合成データを localStorage に注入して、質問の表示・未適用・「読み込む」→差分確認→適用と再起動後の保持・「読み込まない」→再質問なし・Esc と差分キャンセルは決定扱いにしない、を確認。文言・差分確認・適用後の表示（h1〜h3）と、本物の 0.2.0 の値での確認（h4）も PASS。本物のプロファイルに変化なし。

### SET-10 すべての操作がコマンドパレットから実行できる
- 受け入れ条件：SET-01、04、05、06、07 の操作は、それぞれ安定した名前空間つきコマンド ID を持ち、コマンドパレットから実行できる。ボタン・メニュー・ショートカットは同じコマンドを呼び出し、機能ロジックを重複して持たない。
- 関連コード：apps/desktop/src/features/settings-panel/manifest.ts、apps/desktop/src/features/settings-panel/renderer/register.ts（コマンドの登録）、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.ts
- テスト：apps/desktop/src/features/settings-panel/boundary.test.ts、apps/desktop/src/features/settings-panel/renderer/register.test.ts、apps/desktop/src/features/settings-panel/renderer/commands/settings-commands.test.ts
- 状態：検証済み
- 備考：コマンド ID（設計で確定）：`maginalia.settings.open`（維持）、`maginalia.settings.close`、`maginalia.settings.shortcuts`（維持）、`maginalia.help.cheatSheet`（維持）、`maginalia.settings.focusSearch`、`maginalia.settings.resetCurrentSetting`（フォーカス中の行）、`maginalia.settings.resetCurrentCategory`（選択中のカテゴリ）、`maginalia.settings.resetUser`、`maginalia.settings.resetProject`、`maginalia.settings.createProjectTemplate`、`maginalia.settings.exportKeybindings`、`maginalia.settings.importKeybindings`（SET-15）。

### SET-11 アクセシビリティ
- 受け入れ条件：キーボードだけで、タブの開閉、カテゴリ移動、検索、全設定の編集、リセット、確認ダイアログの操作ができる。トグルは `role="switch"` で、状態が支援技術に伝わる。フォーカスは常に可視（3px の outline）。通常文字のコントラストは 4.5:1 以上、UI 部品は 3:1 以上。24px 未満のクリック領域とアイコンのみのボタンがない。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/settings-panel.css、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.ts、apps/desktop/src/features/settings-panel/renderer/panel/actions-bar.ts、apps/desktop/src/features/settings-panel/renderer/commands/confirm-dialog.ts、apps/desktop/src/features/settings-panel/renderer/keybind-io/keybind-review-dialog.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/settings-panel-css.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.test.ts、apps/desktop/src/features/settings-panel/renderer/commands/confirm-dialog.test.ts。実描画・フォーカスリング・コントラストの実測は未確認（U10）
- 状態：検証済み
- 備考：例外（Product Owner 決定、2026-12-01）：タブの「×」は、アイコンだけのコントロールにアクセシブルな名前を付ける受け入れ条件に対し、既存タブの慣習（「×」＋ aria-label）として例外とする。コントラストは CSS から計算して、すべて基準を超えている。

### SET-12 機能モジュールの独立
- 受け入れ条件：設定パネルのコードは専用ディレクトリにまとまり、既存ファイルへの変更は、各ファイルとも登録呼び出し 1 行の追加のみ（旧ブロックの削除と、ビルド設定の include 追記は除く。例外として、`renderer/main.ts` の次の 2 点を認める。(1) Ctrl+W フック 1 行〔`closeView` 内の `settingsPanel.closeIfSelected()`〕（Ctrl+W の `closeView` 割当に伴う、未保存確認を取り消してタブが残った場合を失敗扱いにしない `closeView` ハンドラの変更〔603c553〕を含む）。(2) Reviewer の native view を確認ダイアログの間だけ退避・復帰する関数 2 つ（`suspendReviewerServiceView` / `resumeReviewerServiceView`）、退避中を示すフラグ 1 つ（`reviewerServiceViewSuspended`）とそれを見る既存関数 2 つ（`sendReviewerServiceBounds` の早期 return 条件、`setReviewerServiceViewOpen` のリセット）、登録呼び出しへの 2 行。(3) Ctrl+W の整理（Product Owner 決定、下の備考 (b)）のための、`renderer/keybinding-service.ts`（`closeView` の既定 `Mod+W` と macOS の予約）、`application-menu-contract.ts` / `application-menu.ts`（ウィンドウ > 閉じる の扱い）の変更と、`renderer/main.ts` の「文書が 0 件のときの Ctrl+W を止める条件」1 つ。例外の範囲は備考の記述を正とする。新しい IPC・preload・main プロセスのコードは足さない。`git diff` で確認できる）。
- 関連コード：apps/desktop/src/features/settings-panel/（モジュール全体）。既存ファイル：apps/desktop/src/renderer/main.ts、apps/desktop/src/main.ts、apps/desktop/src/preload-api.ts（下の備考）
- テスト：apps/desktop/src/features/settings-panel/boundary.test.ts（取り込み元は 3 ファイルだけ・登録の順序・CSS をモジュールが読み込む）
- 状態：検証済み
- 備考：0.3.0 のリファクタリングで中身を動かさずに載せ替えられるよう、モジュールの境界をテストで固定する。
- 実際の既存ファイルの変更（U9。`git diff --stat` で確認）：
  - `apps/desktop/src/main.ts`：import 1 行と `registerSettingsPanelMain({...})` 1 行（`registerMarkdownIpc` の末尾）。解除（`unregisterMarkdownIpc`）には加えていない（アプリの終了時に失効する）。
  - `apps/desktop/src/preload-api.ts`：import 1 行、型 1 行（`settingsPanel`）、公開 1 行。
  - `apps/desktop/src/renderer/main.ts`：旧ブロック（コマンド 3 件、SettingsCenter 生成、modal 許可リスト）の削除と、`registerSettingsPanel({...})` の 1 回の呼び出しへの置換。旧ブロックを参照していた 5 行の置換（メニュー snapshot の `modalOpen` / `allowedDuringModal`、`onApplicationCommand` の判定、`settingsCenter?.refresh()` の削除、import）。**U9 の時点で登録以外に加えた行は、Ctrl+W のフック 1 行（`closeView` ハンドラ内、SET-01）と、Reviewer view の退避・復帰（上の例外 (2)、SET-01 の訂正）だけ。後続の修正（c19d253、435db8f、603c553）の追加は、下の記録を参照。**記録中のキーの確保（risk 8）は、モジュールが登録時に window の capture リスナーを足し、`preventDefault` で印をつける方式にして、`main.ts` の既存のキー処理（`event.defaultPrevented` で早期 return）は変えていない。順序（モジュールのリスナーが先）は `boundary.test.ts` が固定する。
  - 後続の修正による追加（435db8f、603c553。Product Owner 決定 (b) の範囲）：`renderer/main.ts` の `closeView` ハンドラで、未保存確認が取り消されてタブが残った場合を失敗として扱わない（`closeDocumentTabView` の結果を捨てる。603c553）。`renderer/keybinding-service.ts`、`application-menu-contract.ts`、`application-menu.ts`、`renderer/main.ts`（文書が 0 件のときの Ctrl+W を止める条件）は上の (b) の通り。`h-smoke.ts` はタブ数のセレクタに `:not([data-settings-panel-tab])` を加えただけ（4 行、U9）。
  - ビルド設定：`tsconfig.main.json` は U1 で追記済みで、U9 では変更なし。CSS は `register.ts` が import するので `renderer/style.css` は変更なし。
  - 決定（Product Owner、2026-11-29）：Ctrl+W のフック 1 行（`closeView` 内の `settingsPanel.closeIfSelected()`）を「登録呼び出し 1 行」の例外として認める。`boundary.test.ts` の期待（`requestedViewId === null && settingsPanel.closeIfSelected()`）は現状のまま整合している。
  - 追加の例外（実機 FAIL 項目 3 の修正、2026-11-29。Product Owner 確認済み。下の決定 (a)）：Reviewer の native view を確認ダイアログの間だけ退避・復帰する関数 2 つ・フラグ 1 つ・既存関数 2 つへの数行・登録呼び出しへの 2 行。モジュール側だけでは実現できない理由は、native view の bounds（`reviewerServiceSlot`）を持つのが `renderer/main.ts` だけだから。`boundary.test.ts` が、新しい IPC・preload 追加が無いことと、退避中にリサイズ同期が view を戻さないことを固定している。
  - Ctrl+W の修正（実機 FAIL 項目 11）は、当初はモジュール内（`register.ts`）だけで完結したが、後に下の決定 (b) で `closeView` に再割当し、既存ファイルを変更した（435db8f、603c553）。
  - 決定（Product Owner、2026-11-29）：(a) Reviewer の退避のための `renderer/main.ts` への追加（約 20 行）を、上の例外 (2) として認める。内容：退避中の `sendReviewerServiceBounds` が、現在の `innerWidth` で退避位置を送り直す（`parkedReviewerServiceBounds`）。`setReviewerServiceViewOpen` は、閉じるときだけ退避フラグを下ろす。`maginalia.shelf.openReviewer` は、退避中（確認ダイアログの表示中）は何もしない。(b) 文書だけが前面のときの Ctrl+W でアプリが終了する問題も、この作業で直す。この修正に伴う `renderer/main.ts` の `closeView` ハンドラ変更（603c553。未保存確認を取り消してタブが残った場合を失敗扱いにしない）も、決定 (b) の範囲として認める（Product Owner、2026-12-01）。そのための既存ファイルの変更（Product Owner 決定により既存の Ctrl+W 割当を整理した）：`renderer/keybinding-service.ts`（`closeView` の既定 `Mod+W` と、macOS の予約）、`application-menu-contract.ts` / `application-menu.ts`（ウィンドウ > 閉じる の扱い）、`renderer/main.ts`（文書が 0 件のときの Ctrl+W を止める条件 1 つ）。経緯は SET-01 を参照。テストは `boundary.test.ts`、`application-menu.test.ts`、`keybinding-collisions.test.ts`、`keybinding-service.test.ts` を更新した。

### SET-13 テーマカテゴリのプレースホルダ
- 受け入れ条件：テーマのカテゴリ（THM-05）が渡されない構成のときだけ、左のカテゴリに「テーマ（0.2.2予定）」が無効状態で表示され、選択もフォーカスによる起動もできない。製品では THM-05 が渡されるので出ない。
- 関連コード：apps/desktop/src/features/settings-panel/renderer/panel/view-model.ts（`THEME_PLACEHOLDER_ID`）、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.ts
- テスト：apps/desktop/src/features/settings-panel/renderer/panel/view-model.test.ts、apps/desktop/src/features/settings-panel/renderer/panel/panel-view.test.ts
- 状態：検証済み
- 備考：v0.2.3 で、id が `theme` のカテゴリ（specs/theme.md の THM-05）が渡されたときはプレースホルダを出さないようにした。プレースホルダの表示ロジックとテストはそのまま残る（テーマのカテゴリが無い構成のため）。

### SET-14 既存の挙動の維持
- 受け入れ条件：既存の `settings-smoke` と設定まわりの単体テストが、0.2.2 の変更後も通る（モーダル前提のセレクタは、新しい契約に合わせて更新してよいが、検証する挙動は減らさない）。
- 関連コード：apps/desktop/src/settings-smoke.ts（新しい契約に更新）、apps/desktop/test/workbench-ui-smoke.mjs、apps/desktop/src/h-smoke.ts（タブ数のセレクタ）
- テスト：apps/desktop/src/renderer/*（keybinding・command-coverage・command-surface-dispatch など既存の単体テスト）と上の各テスト。smoke は更新済みで、Electron で実行して通った（2026-12-01、runner。下の備考）
- 状態：検証済み
- 備考：単体テストは通る（U9）。`settings-smoke` と `workbench-ui-smoke` は新しい契約（タブ、`#settings-panel-host`、`input[data-shortcut-recorder]`）に更新した。実行結果（runner、2026-12-01）：`npm run smoke:settings`、`npm run smoke:h`、`npm run build && node test/workbench-ui-smoke.mjs`、`npm run typecheck` はすべて終了コード 0。実機での人間による確認（SET-16）は 2026-12-07 に PASS（SET-16 の備考）。
- 解消済み（コミット 71126b0。0.2.0 の挙動のうち、新しい仕様では同じ形で検証できなくなったものを、SET-08 に合う別の形で復活した）：(1) 解除状態のグローバルキー処理は、`settings-smoke.ts` の `exerciseRuntimeUnboundDefault` が、実行時にだけ Save を解除状態にして（保存しない）Ctrl+S のグローバルキー処理を検証する。(2) ショートカット保存失敗の表示は、`exerciseSettingsFileFailure` が `user-settings.json` の場所にディレクトリを置いて本物の保存失敗を起こし、通知 `user:write-failed` と `#document-status` を検証し、復旧後の再保存も検証する。(3) 純粋な解除状態（誰も持たない状態）の Quick Open 退避は、`workbench-ui-smoke.mjs` の `checkQuickOpenNativeFallback` が、`toggleBold` を実キーで `Ctrl+Shift+F9` に記録して `Mod+P` を持つ者をなくし、Quick Open の退避を検証する。ショートカット一覧（cheatsheet）をキーの組み合わせ（`Ctrl+Shift+F9`）で検索する挙動は、決定済み（Product Owner、2026-11-29）：0.2.0 の挙動を引き継ぎ、検索対象に現在のキー文字列を加えた（表示形式 `Ctrl+Shift+F9` と正規化形式 `Mod+Shift+F9` の両方で一致。既定のキーは対象外）。「ショートカット」カテゴリの検索にも同じ規則を適用した（一貫させるため）。smoke はキー文字列での検索に戻した。
