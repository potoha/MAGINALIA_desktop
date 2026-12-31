# Reviewer：古い契約（schema 1）の出所情報の暫定書き込みと、あとからの補足

- 機能の略称：REV（要件 ID の接頭辞。`specs/reviewer.md` の続き番号）
- 追加バージョン：v0.2.1
- 状態：確定（PO 決定 2026-11-30 / 2026-12-02）。S1〜S3（REV-42〜51）は実装済み。実機（3ae45e8 のビルド）は PO が 2026-12-03 に PASS（補足の適用・再補足・ローカル日付・太宰 7 件の同期・Bundle 取り込み・引用ライブラリ）。native 実排他・2 プロセス・OneDrive/日本語パスの rename は NOT VERIFIED。
- 注意：`MAGINALIA_IDE/plan/17`（`17_CAPTURE_REVIEW_UX_SPEC.md` の §17.6）に書き戻し済み（2026-12-04 時点で IDE 側は未コミット）。canonical-plan gate は plan/17・plan/31 を確認。

## 背景
- 古い形式（`schema: 1`）の `.magicap` は、`sourceKind` と取得日（`get.date`）を持たない。0.2.0 の Desktop は、そのような引用を `source-provenance-missing` で保留にし、Shelf に書かなかった（0.2.0 の時点では `apps/desktop/src/reviewer-shelf-reconciliation.ts`（`stableDigestRecord`）。現行では同ファイルの `createReviewerReconciliationCandidate` の `sourceKind` 検査）。
- 実機調査（2026-11-29）では、承認済み 8 件のうち 7 件がこれで止まっていた。
- schema 1 の取り込みにも、`packageId`、`createdAt`、`book.isbn13` は入っている（`sidecars/contracts/magicap-v1-manifest.schema.json`）。足りないのは種別と取得日だけ。
- schema 2・3 は `source` と `get` を必ず持つので、この件の対象外（変更しない）。

## 決定（Product Owner、2026-11-30）
- いったん暫定の値で Shelf に書く（種別は「本」、取得日はパッケージの作成日時から導く）。
- そのうえで、あとから本当の情報を補足する手続きを用意する。
- 暫定の導出は `specs/reviewer.md` の REV-40・REV-41 で扱う（実装は別途進行中）。この文書は、その後の目印付けと補足の手続きを扱う。

## 実装方針（Opus の設計の要約）
- **真実の置き場：** sidecar の DB。補足は取り込み（パッケージ）単位で 1 件。Shelf のファイルは、その投影であり、真実の元にはしない。
- **補足の適用：** 既存の同期の経路を使う。Reviewer の画面から Desktop へ、新しい引数は渡さない（補足データは sidecar が保持し、Desktop が同期のときに読む）。
- **暫定の目印：** Shelf の注釈の `deviceMetadata.maginaliaReviewer` に、追加のキー（`provenance`: `"derived"` または `"supplemented"`、`derivedFields`、`stableDigest`）を足す。`version` は 2 のまま。引用の識別（`annotationId`）は変えない。Book のスキーマには `deviceMetadata` が無いので、Book には目印を付けられない。
- **digest：** 式は変えない（導出した `getDate` も含めて計算する）。別に `stableDigest`（`sourceKind` と `getDate` を除いた同じ入力のハッシュ）を持たせ、これが一致するときだけ更新を許す。それ以外の食い違いは、これまでどおり `conflict`。
- **更新：** 注釈は、`get.date`・`source.kind`・`digest`・`provenance` だけを書き換える（`ann:` ID と、ユーザーが直した他の項目はそのまま）。Book は、その Book を参照する注釈がすべて同じパッケージの暫定のものである場合に限って更新する。書き込みは、読んだときの sha256 と比べる条件付きの置き換え（一時ファイルから rename）。`shelf-write-core.ts` に、`publishShelfFileNoReplace` の隣へ新しい処理が要る。
- **コマンド：** 今回は Desktop 側のコマンドや IPC を増やさない。Reviewer 画面の既存の慣例（承認・回転にコマンド ID がない）に合わせる。将来の ID 案は `maginalia.reviewer.supplementLegacyProvenance`。
- **フォームの値：** 種類は「書籍」または「自費出版」（ISBN があるため）。入手日は暦の上で実在する、未来でない日付。

## リスク
- 目印は、暫定の導出と**同じリリース**に入れる。目印なしで暫定の記録を書くと、あとから自動で補足できない。
- 時刻の扱い：導出した取得日を UTC で整形すると、日本時間では最大 9 時間ずれて、日付が変わりうる。ローカル時刻にするか、実装で決める（決定 2 を参照）。
- Shelf が 2 つあるとき（登録先を変えたとき）：補足は sidecar にあり、有効な Shelf に適用される。もう一方は、有効になったときに追いつく。
- ユーザーが注釈を消した・壊した場合は、その注釈を飛ばす。有効な編集は、書き換えの対象外の項目なので残る。
- 書いた後に OS のタイムゾーンを変えると、派生記録の `getDate` が変わる。S3 の `annotationUpdatable`（reviewer-shelf-materializer.ts（`annotationUpdatable`））は、`stableDigest` が一致し、`source.kind`・`get.date` が書いたときの `valueDigest` のままなら、派生から派生への `getDate` の更新も許すので、この場合は `conflict` にならない。利用者がその 2 項目を直していれば `values-changed` で書き換えない。このタイムゾーン変更の経路を直接確かめる自動テストは確認していない（NOT VERIFIED）。
- ログには、件数とコードだけを出す（ISBN・本文・パスは出さない）。

## 要件

### REV-42 暫定の導出を目印付きで Shelf に書く
- 受け入れ条件：Desktop が `provenanceDerived: true` の承認済み引用を同期したとき、書かれた注釈の `deviceMetadata.maginaliaReviewer.provenance` は `"derived"`、`derivedFields` は `["sourceKind","getDate"]`、`stableDigest` を持つ。
- 関連コード：`apps/desktop/src/reviewer-ipc.ts`（`provenanceDerived`）、`apps/desktop/src/reviewer-shelf-sync.ts`（`toApprovedReviewerRecord`）、`apps/desktop/src/reviewer-shelf-reconciliation.ts`（`stableDigestRecord`、`materializeReviewerReconciliationCandidate`）。書き込みは `apps/desktop/src/reviewer-shelf-materializer.ts`（`materializeReviewerRecords`） の既存の経路をそのまま通る。
- テスト：`apps/desktop/src/reviewer-ipc.test.ts`（`provenanceDerived` の受け渡し）、`apps/desktop/src/reviewer-shelf-sync.test.ts`（同）、`apps/desktop/src/reviewer-shelf-reconciliation.test.ts`（目印の 3 項目、`stableDigest` が `sourceKind`・`getDate` を除く）、`apps/desktop/src/reviewer-shelf-materializer.test.ts`（実ファイルへの書き込みと検証）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：実機確認：PASS（2026-12-03、ビルド 3ae45e8。太宰 7 件の同期）。Book には目印を付けられない（Book のスキーマに `deviceMetadata` が無い）。

### REV-43 schema 2・3 の記録は変わらない
- 受け入れ条件：入力が schema 2 または 3 の引用のとき、書かれた注釈に `provenance` キーはなく、`digest` の値は 0.2.0 と同じである。
- 関連コード：`apps/desktop/src/reviewer-shelf-reconciliation.ts`（`digestRecord`、`provenanceDerived`）（式は変更なし。目印は `provenanceDerived` が true のときだけ付く）
- テスト：`apps/desktop/src/reviewer-shelf-reconciliation.test.ts`（0.2.0 の digest の値、派生と明示で同じ・目印キーがない）、`apps/desktop/src/reviewer-shelf-materializer.test.ts`（キーの集合が 0.2.0 と同じ）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：

### REV-44 同じ入力を 2 回同期しても変わらない
- 受け入れ条件：同じ入力で 2 回同期したとき、2 回目の結果は `unchanged` で、Shelf のファイルは更新されない。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`existingAliases`）（alias の照合。`digest` が一致すれば `unchanged`）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`（2 回目は `unchanged: 1`、Book と注釈のファイルが 1 回目と同じ）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：

### REV-45 補足を保存できる
- 受け入れ条件：パッケージに補足（種類と入手日）を保存したとき、そのパッケージの全引用が `provenanceSupplemented: true` と補足の値を検索の応答に含める。
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`import_provenance_supplements`、`validate_provenance_supplement`、`set_provenance_supplement`、`_manifest_provenance`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`put_provenance_supplement`）
- テスト：`sidecars/reviewer/tests/test_provenance_supplement.py`（1 パッケージの 3 引用がすべて補足の値を返す、再補足、再起動後も残る、CSRF、404、409、ゴミ箱は対象外）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：本文は `{"sourceKind": "book" | "selfpublish", "acquiredDate": "YYYY-MM-DD"}`。保存先は取り込み（import）単位で 1 行、`YYYYMMDD0000`（時刻部分は常に 0000）。補足済みの引用は検索の応答で `provenanceDerived` を外し、`provenanceSupplemented: true` と補足の値（`sourceKind`、`getDate`）に加え、導出した元の値（`derivedSourceKind`、`derivedGetDate`）を返す。補足は、出所を導出した（schema 1 の）取り込みにだけ付けられる。既存の PUT と同じ CSRF の保護を受ける。応答には、Desktop の同期を起こすための承認済みの引用 ID（`annotationId`）を含む。Desktop 側の適用は S3（REV-48 以降）。S3 より前の Desktop は、補足済みの記録を Shelf の暫定の記録と食い違う入力として `conflict` にしうる。

### REV-46 不正な補足を保存しない
- 受け入れ条件：実在しない日付、未来の日付、年の範囲外、形式違いの日付、許可されていない種類のとき、422 と日本語のメッセージを返し、何も保存しない。余分な項目を含む本文や配列の本文も 422 で何も保存しないが、メッセージは pydantic 既定のもの（日本語ではない）である。
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`validate_provenance_supplement`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`ProvenanceSupplementRequest`）（値の型は検証側で判定する）
- テスト：`sidecars/reviewer/tests/test_provenance_supplement.py`（実在しない日・未来・年の範囲外・形式違い・空・数値・欠落・許可外の種類は 422 で日本語、余分な項目と配列は 422。いずれも保存されない。今日は受け付ける）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：「未来」は、sidecar を動かしている PC のローカル日付で判定する。

### REV-47 補足が必要な引用を画面に表示する
- 受け入れ条件：暫定の記録を持つ承認済み引用があるとき、Reviewer の画面に「入手情報の補足が必要 (N)」と件数が表示され、パッケージごとの一覧とフォーム（種類・入手日）が開ける。補足を保存すると、その件数から外れる。
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`loadSupplementsNeeded`、`renderSupplements`、`openSupplementDialog`、`saveSupplement`、`friendlyError`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`provenance_supplements_needed`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`provenance_supplements_needed`）
- テスト：`sidecars/reviewer/tests/test_provenance_supplement.py`（一覧と件数、承認前・明示の出所は対象外、画面の関数を偽の DOM で動かして「入手情報の補足が必要 (1)」・一覧・フォーム・保存後に件数が消える、`node --check`）。NOT VERIFIED：実際のブラウザーでの表示とフォーカス。確認方法は実機の Reviewer 画面
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：画面の挙動（ダイアログの開閉・フォーカス・日付入力・保存後の同期の起動）は、実機確認：PASS（2026-12-03、ビルド 3ae45e8。補足の適用・再補足・ローカル日付）。自動テストの根拠は画面ソースの検査と API のテストだけ。補足済みのパッケージは「修正する…」で何度でも直せる（PO 決定 1）。フォームは日付だけ（PO 決定 2）。保存後は、既存の `captureApproved(annotationId)` を使って同期を起こす。手動の代わりは、既存の `maginalia.shelf.refresh`。

### REV-48 暫定の注釈に補足を適用する
- 受け入れ条件：暫定の注釈に補足が届いたとき、同じ `ann:` ID のまま `get.date` と `source.kind` を補足の値に置き換え、`provenance` を `"supplemented"` にする。ユーザーが直した他の項目は変えない。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`applyProvenanceSupplement`、`existingAliases`）、`apps/desktop/src/shelf-annotation-replace.ts`（`replaceShelfAnnotationUnderJournal`）、`apps/desktop/src/shelf-write-core.ts`（`replaceShelfFileIfUnchanged`、`readExistingShelfBookEntries`）、`apps/desktop/src/reviewer-shelf-reconciliation.ts`（`provenanceSupplemented`）、`apps/desktop/src/reviewer-ipc.ts`（`provenanceSupplemented`）、`apps/desktop/src/reviewer-shelf-sync.ts`（`provenanceSupplemented`、`supplemented`）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`（ジャーナルなしの経路）、`apps/desktop/src/reviewer-shelf-supplement-native.test.ts`（ネイティブ調整の分岐。ジャーナルの付け替えと復元、クラッシュ状態）、`apps/desktop/src/shelf-write-core.test.ts`、`apps/desktop/src/reviewer-ipc.test.ts`、`apps/desktop/src/reviewer-shelf-sync.test.ts`。NOT VERIFIED：OS の本物の排他と 2 プロセスの同時書き込み（自動テストは排他だけを差し替える）。確認方法は Windows の実機で 2 つの書き込みを重ねる
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：条件付きの置き換えは、読んだ内容の sha256 と一致するときだけ、一時ファイルから rename する。`.json` 以外（YAML）のファイルは書き換えず、`conflict` にする。`captureApproved(annotationId)` が起こす同期は承認済みの全件を対象にするので（ID はログ用）、補足はパッケージ内の全引用へ届く。ネイティブの書き込み調整の下では、更新は同じ排他区間の中で行い、元の書き込みのジャーナル（committed）の `annotationDigest` も付け替える（下の追記）。更新済みの暫定の記録の再同期は、ジャーナルを経由せず、Shelf のファイルの目印と digest で「変更なし」と判定する（元のジャーナルは古い値のままのため）。この経路の実機確認：PASS（2026-12-03、ビルド 3ae45e8。補足の適用・再補足）。ただし native の実排他（OS の本物の排他）での確認は NOT VERIFIED。

  追記（レビュー反映）：
  - 上書きの条件：マーカー（`deviceMetadata.maginaliaReviewer`）に `valueDigest`（書いた `source.kind` と `get.date` のハッシュ）を持たせ、現在値が一致するときだけ上書きする。一致しない、または `valueDigest` が無い（この項目を足す前に書かれた記録）ときは `supplement-conflict` で、何も書かない。`digest` の式と schema 2・3 の記録は変えていない。
  - 更新は、置き換えの直前に排他の保持（`lease.assertHeld()`）と Shelf のレイアウトの検査（`assertShelfWriteLayoutCurrent`）を行う。rename が EPERM・EBUSY・EACCES で失敗したときは短く再試行し、それでも失敗したら `conflict` にして同期全体は落とさない。
  - ジャーナルの付け替え：何かを書く前に、ジャーナルが今記録している `annotationDigest`（利用者がメモを直していれば、同期開始時のファイルの値とは別）を読み、新しい値へ置き換える（`updateCommittedShelfAnnotationDigest`）。この段が失敗したら何も書かず `conflict`。ネイティブ調整の下でジャーナルが無い、または committed の v2 でないときも、何も書かず `conflict`。付け替えの後の Book・注釈の置き換えが拒否される、または例外（容量不足、I/O エラー）になったときは、読んだ元の値へ条件付き（今のジャーナルの値が付け替えた値のときだけ）で戻して `conflict` にし、同期は止めない。戻しに失敗したときは、`requestId` だけを含むログ（`MAGINALIA_SHELF_ANNOTATION_JOURNAL_RESTORE_FAILED`。本文とパスは含めない）を出し、次の同期がジャーナルの現在の値から付け替え直す。排他の保持またはレイアウトの検査に失敗したときは同期を止める。何も書かずに止まるのは最初のガード（付け替えの前）だけで、付け替えの後に排他を失うと、ジャーナルが新しい値のまま残りうる。
  - 付け替えのあとでプロセスが落ちた場合の自動復旧（PO 決定 2026-12-02）：付け替えるとき、ジャーナルに「これから置き換える注釈ファイルの digest」を `previousAnnotationDigest`（任意項目。committed のジャーナルにだけ許す。旧版が書いたジャーナルも読める）として残す。ジャーナルの古い値ではなくファイルの digest なので、利用者が直した注釈でも、連続して落ちても、ディスクの注釈は `annotationDigest` か `previousAnnotationDigest` のどちらかに一致する。置き換えが成功したら `previousAnnotationDigest` は消す。置き換えが拒否・失敗して戻すときは、`annotationDigest` を元の値に戻し、`previousAnnotationDigest` は「書くはずだった新しいファイル」の digest にする（実は置き換えが成功していた場合の受け入れ先）。排他の放棄や復旧マーカーで行う復旧確認（`assessShelfWriteRecoveryState`）は、committed の受領記録について、注釈がどちらかに一致すれば受け入れる。`previousAnnotationDigest` に一致したときは食い違いとして検出し、`MAGINALIA_SHELF_JOURNAL_DIGEST_DIVERGED`（`requestId` だけ。本文とパスは含めない）をエラーログに出し、結果の `divergedRequestIds` に入れる。Shelf への書き込み全体（Collector を含む）は止めない。次の同期が補足をもう一度適用して収束する。どちらにも一致しない（利用者の編集の可能性がある）ときは従来どおり `shelf-write-receipt-missing` で止まり、何も書き換えない。
  - 確認したこと：native テストで、`shelf-native-mutex` の `acquireShelfMutex` だけを「放棄された排他」を返すものに差し替え、実際の `commitShelfQuoteWithNativeLock`（Collector の書き込み）を通した。復旧確認が走り、食い違いを検出して、書き込みが成功し、排他が解放されることを確認している。OS の本物の排他（放棄の検出）と 2 プロセスは NOT VERIFIED。
  - 既知の制約：旧版の Desktop や Host に戻すと、`previousAnnotationDigest` を持つジャーナルを読めず（未知の項目として）、fail-closed で止まる。新版で一度復旧確認を通して、次の同期で収束させてから戻すこと。補足が成功したあとは項目を消すので、通常は残らない。
  - 既知の制約：復旧中の記録の元の暫定値（`derivedGetDate`）は、検索のたびにローカルのタイムゾーンで再計算される。復旧の途中でタイムゾーンを変えると、暫定値の版と補足値の版のどちらもジャーナルに合わず、復旧が止まりうる（元のタイムゾーンへ戻すと復旧できる）。変種を再試行した最初の失敗は、ログ（`MAGINALIA_REVIEWER_SUPPLEMENT_VARIANT_RETRY`、エラーコードだけ）と、最後のエラーの `cause` に残す。
  - 既知事項：ジャーナルの更新に失敗した場合の戻しは条件付き（期待値と一致するときだけ）で、戻せなかったときは `MAGINALIA_SHELF_ANNOTATION_JOURNAL_RESTORE_FAILED` を出す。Book は、ジャーナルの付け替えより後に書くため、クラッシュ後に Book だけ新しい値で残りうる（次の同期が同じ補足なら収束する。別の補足が先に届くと、REV-49 の `valueDigest` の制約で `supplement-conflict` が続きうる）。
  - 既知の制約：Book を書き換えたあと、再同期の前に別の補足が届くと、`valueDigest` の不一致で `supplement-conflict` が続きうる（Book を先に書く旧い順序でも同じ）。補足をもとの値に戻すか、Shelf の Book を手で直すまで続く。
  - 既知の制約：`valueDigest` を持たない暫定の記録（この項目を足す前に書かれたもの）は、補足が `supplement-conflict` になり続ける（自動では直らない）。`booksComplete` は厳しく、v0.4 でない Book など検証できない Book が混在していると、Book は書き換えない（注釈だけ更新できるか、種類の食い違いなら `supplement-conflict`）。

### REV-49 共有されている Book は変えない
- 受け入れ条件：次のすべてを満たすときだけ、Book も補足の値に更新する：ネイティブ調整の下で、元の書き込みのジャーナルが committed である。`bookReused` が偽である。Book の現在の `source.kind` と `get.date` が暫定値の `valueDigest` と一致する。Book と注釈の走査が完全である。その Book を参照する兄弟の注釈がすべて同じパッケージの暫定のもので、今回の同期に含まれ、更新できる（または更新済み）。満たさないときは Book を変更せず、補足の種類が Book の種類と同じなら注釈だけ更新し、違うときは適用せず `supplement-conflict` として数える。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`applyProvenanceSupplement`、`bookOnlyUsedByUpdatableSiblings`）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`（共有 Book）、`apps/desktop/src/reviewer-shelf-supplement-native.test.ts`（再利用した Book、今回の同期に無い兄弟、直された兄弟、読めない注釈・Book のファイル、手で直した Book）。NOT VERIFIED：OS の本物の排他と 2 プロセスの同時書き込み（自動テストは排他だけを差し替える）。確認方法は Windows の実機で 2 つの書き込みを重ねる
- 状態：実装済み
- 据え置き理由：native の実排他・2 プロセス・本物のクラッシュは NOT VERIFIED（最終チェック 2026-12-04）。
- 備考：`supplement-conflict` は `conflicts` にも含めて数え、`supplementConflicts` に内訳を出す（同期の結果とログにも出る）。Book が見つからない・同じ ID の Book が複数ある・`.json` でないときも同じ扱い。迷ったら書き換えない。
  - Book を書き換えるのは次のすべてを満たすときだけ。ネイティブ調整の下で、元の書き込みのジャーナル（committed）があり、`bookReused` が偽でその Book を作った書き込みである。Book の現在の `source.kind` と `get.date` が暫定値のハッシュと一致する。Book と注釈の走査が完全である（読めない・検証に失敗したファイルが無い）。書き換え直前に注釈を取り直し、その Book を参照する全注釈が同じパッケージの暫定のもので、今回の同期で更新できる（または更新済み）。
  - 満たさないときは Book を変えない。種類が同じなら注釈だけ更新し、違えば `supplement-conflict`。ジャーナルのない経路では Book を書き換えない。
  - 既知の制約：兄弟の注釈が承認から外れているなど、今回の同期に含まれないと、その Book は暫定の値のまま残る。

### REV-50 出所が変わっていれば書き換えない
- 受け入れ条件：REV-58 の訂正を適用したあとも `stableDigest` が一致しない（ISBN・URL・元の資料が変わっている、または本文が Reviewer と Shelf の両方で別々に直されている）とき、結果は `conflict` で、ファイルを書き換えない。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`annotationUpdatable`、`applyReviewerCorrection`）（保存された `stableDigest` と候補の値が違うときは対象外）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`（ISBN・URL・元の資料の変更、両側で違う本文の訂正はいずれも conflict で、ファイルは変わらない）
- 状態：実装済み（2026-12-04 に検証済みとした条件は「本文やコメントが変わっていれば `conflict`」。2026-12-24 に PO の指示で、本文の訂正は REV-58 で届けるように変えた）
- 備考：`stableDigest` は sidecar の入力から作る。Shelf 上でユーザーが直した項目は、`stableDigest` の判定には使わず、書き換えもしない（ただし `source.kind` と `get.date` は `valueDigest` で守る。REV-48 の備考）。補足済みから派生に戻す更新はしない。

### REV-58 Reviewer で直した引用を、Shelf の同じ引用へ届ける
- 受け入れ条件：
  - 承認済みの引用の本文・ページ・コメントを Reviewer で直して承認し直すと、次の同期で、Shelf の同じ `ann:` ID の注釈が新しい内容になる。注釈は増えず、Book は変わらない。原稿の引用は ID を指しているので、そのまま新しい内容になる。
  - 流れは Reviewer → Shelf の一方通行。Shelf から Reviewer へは書き戻さない（PO 決定 2026-12-24）。
  - 項目ごとに、前回 Reviewer から書いた値と比べる。Reviewer だけが直した項目は置き換える。Shelf だけで直した項目は残す。両方で別々に直した項目が 1 つでもあれば `conflict` で、何も書かない。
  - 両方で同じ内容に直してあるときは、食い違いにせず受け入れる。`conflict` になった引用は、Reviewer の本文を Shelf と同じにすれば解ける。
  - ISBN・URL・元の資料が変わったときは従来どおり `conflict`。
  - 書き込みは REV-48・51 と同じ保護の下で行う（排他、レイアウトの検査、読んだ内容と一致するときだけの置き換え、ジャーナルの付け替えと復元、途中で落ちたときの次の同期での収束）。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`applyReviewerCorrection`、`lastWrittenText`）、`apps/desktop/src/reviewer-shelf-reconciliation.ts`（`reviewerCandidateDigests`）、`apps/desktop/src/shelf-annotation-replace.ts`（`replaceShelfAnnotationUnderJournal`）（置き換えは補足・訂正・SHC-07 で共通）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`、`apps/desktop/src/reviewer-shelf-supplement-native.test.ts`（レシートの更新と復元、途中で落ちたあとの収束、排他を失う・フォルダーが差し替わると書かない）、`apps/desktop/src/shelf-write-core.test.ts`、`apps/desktop/src/reviewer-shelf-sync.test.ts`（Reviewer へは読むだけ）。NOT VERIFIED：OS の本物の排他と 2 プロセスの同時書き込み（自動テストは排他だけを差し替える）。確認方法は Windows の実機で 2 つの書き込みを重ねる
- 状態：実装済み
- 備考：前回書いた本文そのものは保存しておらず、ハッシュ（`digest`）だけがある。今の Shelf の値と今の Reviewer の値の組み合わせからハッシュが一致するものを探し、前回の値を割り出す（両方が直した項目は一致しないので `conflict` になる）。直した注釈の目印には `corrected: true` を付ける（元のジャーナルの要求の値とは合わなくなるため、再同期は Shelf のファイルの目印で「変更なし」と判定する）。同期の結果に `corrected` の件数を足した。OS の本物の排他での確認は NOT VERIFIED。

### REV-59 原稿や本棚から、Reviewer のその引用を開く
- 受け入れ条件：Reviewer から来た引用で「この引用の誤りを直す…」（SHC-07）を実行すると、Reviewer が開き、その引用の確認画面が出る。Reviewer がすでに開いていれば、その画面に移る。保存していない入力があるときは、従来どおり確認してから移る。Reviewer の記録に無い（ゴミ箱に入れた、別の PC で取り込んだ、結合された）ときは、見つからないことを画面に出す。
- 関連コード：`apps/desktop/src/features/quote-correction/renderer/register.ts`（`openReviewer`）、`apps/desktop/src/renderer/main.ts`（`openReviewerAt`）、`apps/desktop/src/reviewer-view-controller.ts`（`open`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`page_of_annotation`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`page_of_annotation`）、`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`openLinkedAnnotation`、`confirmLeaveReview`）
- テスト：`apps/desktop/src/features/quote-correction/quote-correction.test.ts`、`apps/desktop/src/reviewer-view-controller.test.ts`、`sidecars/reviewer/tests/test_combine.py`（`test_page_of_annotation_follows_combine_and_trash`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（画面の関数）、`apps/desktop/test/quote-correction-smoke.mjs`（実 Electron と実 sidecar）。NOT VERIFIED：スモークはこの作業では実行していない（対応管理の記録に残した）。実機では「この引用の誤りを直す…」で確かめる。`main.ts` の `openReviewerAt`（natural の別窓の経路）も自動テストで確かめていない
- 状態：実装済み

### REV-51 途中で失敗しても、再実行で収束する
- 受け入れ条件：補足の適用が途中で失敗したあとにもう一度同期したとき、重複も欠落もなく、すべての注釈が補足済みになる。
- 関連コード：`apps/desktop/src/reviewer-shelf-materializer.ts`（`applyProvenanceSupplement`）、`apps/desktop/src/shelf-annotation-replace.ts`（`replaceShelfAnnotationUnderJournal`）（書き込みの順序：ジャーナルの付け替え、Book、注釈）
- テスト：`apps/desktop/src/reviewer-shelf-materializer.test.ts`（2 件目の注釈だけ戻した状態から再実行）、`apps/desktop/src/reviewer-shelf-supplement-native.test.ts`（付け替え後・置き換え前のクラッシュ、連続クラッシュ、Book だけ書かれた状態、置き換えの拒否）。NOT VERIFIED：OS の本物の排他と 2 プロセスの同時書き込み（自動テストは排他だけを差し替える）。確認方法は Windows の実機で 2 つの書き込みを重ねる
- 状態：実装済み
- 据え置き理由：native の実排他・2 プロセス・本物のクラッシュは NOT VERIFIED（最終チェック 2026-12-04）。
- 備考：書き込みの順序は、ジャーナルの付け替え、Book、注釈。Book と注釈の置き換えは、読んだ内容の sha256 に対する条件付きで、ジャーナルの付け替えは現在の値を読んで置き換える（戻すときだけ、今の値を確かめる条件付き）。どの段も繰り返して同じ結果になり、注釈は最後に書くので、途中で止まった場合は次の同期で続きから完了する。注釈の置き換えだけが `conflict` になったとき、先に書いた Book は新しい値のまま残りうる（兄弟がすべて更新できると確認できた場合に限る）。

### 復旧中の記録と補足（解決済み：PO 決定 2026-12-02、選択肢 (a)）
- 実装：sidecar の検索の応答は、補足済みの引用に限り、導出した元の値（`derivedSourceKind`、`derivedGetDate`）も返す（補足済みでないときは付けない。db.py `_manifest_provenance`）。Desktop は ipc と同期の許可リストと型でこの 2 項目を通す。書き込みが未完了（ジャーナルが staged、または復旧で中断と判定された）の補足済みの記録は、まず元の暫定値で作り直して復旧を完了させ、補足は次の同期で適用する。補足を理由に `shelf-write-request-mismatch` で止まったり、排他を保持したままにしたりしない。
- 判定：未完了のジャーナルは、暫定値と補足値のどちらで始まったかが分からないので、暫定値の版を先に試し、ジャーナルと合わないとき（`shelf-write-request-mismatch`、`shelf-write-recovery-state-unavailable`）は補足値の版で試す（`recordVariants`）。どちらの試行も、不一致の検出までは何も書かない。
- テスト：reviewer-shelf-supplement-native.test.ts（暫定の書き込みが途中で中断→補足を保存→同期で復旧→次の同期で補足が適用。補足値で始まった復旧も完了する）、sidecars/reviewer/tests/test_provenance_supplement.py（元の値の併記。補足なし・schema 2 には付かない）、reviewer-ipc.test.ts と reviewer-shelf-sync.test.ts（許可リスト）。
- 実機確認：PASS（2026-12-03、ビルド 3ae45e8。補足の適用・再補足）。ネイティブの実排他（放棄の検出）と 2 プロセスは NOT VERIFIED。

## 実装の順序（スライス）
1. **S1 目印付け**（REV-42〜44）：Desktop の `reviewer-ipc.ts`、`reviewer-shelf-sync.ts`、`reviewer-shelf-reconciliation.ts`、`reviewer-shelf-materializer.ts`。暫定の導出と同じリリースに入れる。
2. **S2 sidecar の補足**（REV-45〜47）：`db.py`、`app.py`、`ui.py`。
3. **S3 適用**（REV-48〜51）：`reviewer-shelf-materializer.ts`、`shelf-write-core.ts`。

## 実機で確認すること
PASS（PO、確認日 2026-12-03、ビルド 3ae45e8）：
- 補足の適用と再補足（実際の schema 1 の `.magicap` を、取り込み → 承認 → 暫定の書き込み → 補足 → 書き換え後のファイルの確認まで）。
- Reviewer の画面から Desktop の同期を起こす経路（Electron）。
- 日本時間（ローカル日付）での日付。
- 太宰 7 件の同期。
- Bundle の取り込み。
- 引用ライブラリ。

NOT VERIFIED（未確認）：
- native の実排他（OS の本物の排他）。
- 2 プロセスの同時書き込み。
- OneDrive の配下や、日本語のパスでの rename。

## 判断の記録
- 2026-12-02：下の 3 件は、PO が推奨どおりに確定した。
- 2026-12-02（PO 決定）：付け替えと注釈の置き換えの間のクラッシュは、復旧確認が旧・新どちらかの値を許して自動で収束する（REV-48 の備考）。
- 2026-12-02（PO 決定）：(a) 復旧中の記録は、sidecar が併記する元の暫定値で復旧し、補足は次の同期で適用する（上の「復旧中の記録と補足」）。(b) `createdAt` が使えない schema 1 は補足の対象外のまま（現状維持）。

## 判断の内容（Product Owner に確認した。推奨を添える）
1. **補足を適用したあとに、もう一度直せるか。** 推奨：直せる。目印は `"supplemented"` のままで、あとの補足が前の値を上書きする。
2. **フォームの精度。** 推奨：日付だけ。ローカル時刻の `YYYYMMDD0000` で保存する。
3. **共有・再利用された Book の扱い。** 推奨：変更しない。注釈だけ更新し、種類の食い違いは `supplement-conflict` として知らせる。

## 既知の制約（Product Owner、2026-12-02 追記）
- **完全削除→再取り込みで補足が失われる。** 補足は取り込み単位の行にあり、完全削除で消える。再取り込みは新しい取り込みなので、補足は引き継がれない（既知の制約）。ゴミ箱からの復元では残る。
- **`createdAt` が使えない schema 1 は補足の対象外（PO 決定 2026-12-02 (b)、現状維持）。** 導出ができないため暫定の記録を書かず、補足の一覧にも出ない。
- **PO 了承済み（2026-12-04）。** 上の既知の制約（Book だけ書けた後に別の補足が届く場合、`valueDigest` のない旧い暫定記録）は、0.2.1 の仕様として受け入れる。

## 未解決の判断
- なし。
