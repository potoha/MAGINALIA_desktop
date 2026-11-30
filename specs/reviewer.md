# Reviewer（取り込み・確認画面の改善：回転・結合・段組み・ゴミ箱・書名・承認同期）

- 機能の略称：REV（要件 ID の接頭辞）
- 追加バージョン：v0.2.1
- 状態：**下書き**。ユーザー確認前。「検証済み」は最終チェック後のみ付ける。この文書の要件はすべて「実装済み」止まり。
- 基準：ブランチ `feat/reviewer-rotate-combine-0.2.1`（`9aa6f66`）。パスは特記がなければリポジトリルートからの相対パス。
- 対象コミット：`37963d9`（文言）、`c240555`（回転）、`9979952`（結合）、`e2053cc`（段組み）、`60768af`（ゴミ箱）、`8c809ed`（書名）、`9aa6f66`（Shelf ルート比較と承認ログ）。

## 実装方針
- 根拠：`AGENTS.md` の不変条件（ローカルファースト、QuoteRef は不透明な Reviewer `annotationId`、Shelf と Reviewer は別の権威、機械固有の絶対パスを正本にしない）。Reviewer sidecar（`sidecars/reviewer/src/marginalia_reviewer/`）の追加機能は、純粋関数（`rotate.py`・`combine.py`・`columns.py`・`trash.py`・`bookinfo.py`）と、DB・API 層（`db.py`・`app.py`）、単一ファイルの画面（`ui.py`）に分けて置いた。
- 回転は元画像を残して `.rotated/` に複製を書く。結合は元の引用を消さず `merged_into_id` で隠し、結合行を 1 件追加する。削除は `deleted_at_ms` の印だけを付けるソフト削除で、完全削除はゴミ箱からだけ行う。
- 書名の自動取得は、人が押したボタンからの 1 経路だけ。起動時や一覧表示では通信しない。
- Desktop 側（`apps/desktop/src/`）は 2 点だけ変えた。Reviewer の書き込み調整で使う Shelf ルートの比較を、Shelf 表示と同じ 1 つの関数にした。承認後の Shelf 同期結果を、本文・パス・ISBN を含まない形でログに残すようにした。
- 「実機確認」欄：実 Electron と実 sidecar を通した確認の記録は、この文書の時点でない。各要件の「実機確認：NOT VERIFIED」は、pytest / vitest などの自動テストだけが根拠という意味。ui.py の画面要件のテストは、多くが文字列の存在確認（`INDEX_HTML` に文言があること）で、操作の挙動を確かめていない。
- 既存の Reviewer 機能（取り込み・OCR・承認・公開）の要件は、この文書の対象外。必要なら別の機能ファイルに分ける。

## 要件

### REV-01 取り込み画面の文言は「スマホ」と書く
- 受け入れ条件：
  - `GET /` が返す画面の HTML に、取り込み画面の見出し「スマホから引用を取り込む」、説明文「スマホで集めた引用を取り込み、本文を画像と照らして確認します。」、ラベル「スマホからPCへ」が含まれる。
  - 同じ HTML の画面文言に「Android」「ANDROID」が含まれない（コード中の識別子・`.magicap` の形式名を除く）。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ui.py:74-75、:152（地図・凡例の「スマホで選んだ引用」）；sidecars/reviewer/README.md（1 行目の概説）
- テスト：専用テストなし（`INDEX_HTML` の文言を直接確かめるテストは無い。`sidecars/reviewer/tests/test_rotate.py::test_ui_has_rotate_buttons_and_cache_busting` は回転文言のみ）
- 状態：実装済み
- 備考：要確認。「Android を含まない」ことを検査するテストが無い。`37963d9` の差分では ui.py 12 行と README 1 行の置換のみ。

### REV-02 ページ画像の回転 API
- 受け入れ条件：
  - `POST /api/pages/{page_id}/rotate` に `{"degrees": 90}`、`180`、`270`、`-90` のいずれかを送ると 200 を返し、本文に `rotated: true`、`ocrInvalidated: true`、回転後の `width`・`height`・`status` が入る。
  - `-90` は `270`（時計回り）と同じ結果になる。
  - `degrees` が上記以外（例：`45`、`0`、文字列）、または余分なキーを含む本文のとき 422 を返し、ページは変わらない。
  - CSRF トークンなし、または許可されない Host のとき、回転は実行されない。
  - 存在しない `page_id` のとき 404 を返す。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/app.py:124-127（`RotateRequest`）、:391-415；sidecars/reviewer/src/marginalia_reviewer/rotate.py:11-22（`normalize_degrees`）
- テスト：sidecars/reviewer/tests/test_rotate.py::test_minus_90_is_counter_clockwise；::test_invalid_degrees_are_rejected；::test_unknown_page_csrf_and_host_are_enforced
- 状態：実装済み
- 備考：`-90` は反時計回りの 90 度。UI の「左へ回転」が `-90`、「右へ回転」が `90`。

### REV-03 回転に合わせた座標の変換
- 受け入れ条件：
  - 時計回りの回転で、正規化座標（0〜1）の点 (x, y) は、90 度で (1−y, x)、180 度で (1−x, 1−y)、270 度で (y, 1−x) になる。
  - 長方形（`left`/`top`/`right`/`bottom`）は、2 隅を変換したうえで最小・最大を取り直す。余分なキー（例：`order`）は保持される。
  - 回転時に、次のすべてが同じ角度で変換される：ページの OCR 領域の元になるスマホ側の領域（`mobile_ocr_regions_json`）、各引用の `geometry_json`（領域とストローク点）、`selected_region_json`。
  - 90 度を 4 回続けると、ページの領域と選択範囲が元の値に戻る。
  - 変換後の座標は小数 9 桁に丸められる。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/rotate.py:13（`COORDINATE_DECIMALS`）、:38-44（`_point`）、:47-71（`rotate_geometry`）；sidecars/reviewer/src/marginalia_reviewer/db.py:482-561（`rotate_page`、特に :526 以降の更新）
- テスト：sidecars/reviewer/tests/test_rotate.py::test_selected_region_transform；::test_pure_geometry_transform；::test_four_quarter_turns_restore_page_and_region；::test_stroke_and_mobile_geometry_are_rotated；::test_coordinates_are_rounded_to_nine_decimals
- 状態：実装済み

### REV-04 画像ファイルの扱い（元画像を残し `.rotated/` に複製）
- 受け入れ条件：
  - 回転すると、元の画像ファイルは変更されず、同じフォルダの `.rotated/<ランダムな ID><元の拡張子>` に回転済みの複製が作られる。
  - ページの画像の幅と高さは、90 度・270 度で入れ替わり、180 度で変わらない。
  - 複製は一時名で書いてから置き換えるため、書き込みに失敗しても参照されるファイルは壊れない。
  - 元の形式と ICC プロファイルは保たれ、EXIF は複製に写さない（EXIF の向きで二重に回らない）。
  - 2 回目以降の回転では、直前の `.rotated/` の複製だけが削除され、元画像は残る。元画像が `.rotated/` という名前のフォルダにあっても、元画像は削除されない。
  - 画像 URL は、ファイルが変わると変わり、画像は HTTP キャッシュされない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/rotate.py:12（`ROTATED_DIRNAME`）、:33-35（`is_rotated_copy`）、:74-106（`rotate_image_file`）；sidecars/reviewer/src/marginalia_reviewer/db.py:510-512（`original_image_path` の保持）、:547-554（古い複製の削除）
- テスト：sidecars/reviewer/tests/test_rotate.py::test_dimensions_follow_rotation；::test_pixels_rotate_clockwise；::test_only_latest_rotated_copy_is_kept；::test_original_named_like_a_rotated_copy_is_never_deleted；::test_failure_to_delete_old_file_is_swallowed；::test_database_failure_removes_new_file；::test_image_url_changes_with_file_and_image_is_not_cached；::test_icc_profile_is_preserved
- 状態：実装済み
- 備考：`original_image_path` には最初の元画像のパスだけが入る（`COALESCE`）。

### REV-05 回転すると文字認識の結果を無効にする
- 受け入れ条件：
  - 回転が成功すると、そのページの文字認識結果（`ocr_regions_json`）は空の `[]` になり、`ocr_provenance_json` は消え、`ocr_orientation_override` は `AUTO` に戻る。
  - そのページの各引用の `capture_ocr_json` は `{}` になる（隠された結合元の引用も含む）。
  - ページの状態が `FAILED` だったときは `PENDING` に戻り、文字認識をやり直せる。それ以外の状態（`PENDING`・`NEEDS_REVIEW`）はそのまま。
  - 削除されていない引用の `reviewed_at_ms` は消える。
  - 回転後のページで Page OCR を再実行できる。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:524-545；sidecars/reviewer/src/marginalia_reviewer/app.py:414（`ocrInvalidated`）
- テスト：sidecars/reviewer/tests/test_rotate.py::test_rotation_invalidates_ocr_and_keeps_status_flow_valid；::test_failed_page_returns_to_pending_for_ocr_retry；sidecars/reviewer/tests/test_combine.py::test_rotation_clears_ocr_evidence_even_for_hidden_sources；sidecars/reviewer/tests/test_trash.py::test_trashed_approved_quote_blocks_rotation_and_page_edits_clear_its_review_stamp
- 状態：実装済み

### REV-06 回転できないときは変更せずに断る
- 受け入れ条件：
  - ページの状態が `APPROVED` または `RUNNING` のとき、409 を返し、画像・領域・状態は変わらない。
  - ページに承認済みの引用が 1 件でもあるとき（ごみ箱内のものを含む）、409 を返し、「承認済みの引用を含むページは回転できません」を本文に含む。
  - 文字認識が実行中（OCR の排他ロックが取られている）とき、409「OCR 実行中のため回転できません」を返し、変更しない。
  - 回転の途中でページが変わった（状態・画像の差し替え）とき、409 を返し、新しく作った複製ファイルを削除する。
  - ごみ箱にあるページ、または存在しないページは 404 を返す。
  - 画像を読み書きできないとき 422 を返す。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:65-69（`PageRotationConflict`・メッセージ）、:490-509、:547 付近（失敗時に複製を削除）；sidecars/reviewer/src/marginalia_reviewer/app.py:391-413
- テスト：sidecars/reviewer/tests/test_rotate.py::test_approved_and_running_pages_are_rejected_without_changes；::test_page_with_an_approved_capture_is_rejected；::test_rotation_refuses_while_ocr_lock_is_held；::test_concurrent_change_returns_conflict_and_removes_new_file；sidecars/reviewer/tests/test_trash.py::test_actions_on_trashed_pages_and_quotes_return_404
- 状態：実装済み

### REV-07 回転の画面（ボタン・通知）
- 受け入れ条件：
  - 確認画面のページ画像の下に「左へ回転」「右へ回転」のボタンが出る（アクセシブルな名前は「ページ画像を左へ回転」「ページ画像を右へ回転」）。
  - ページの状態が `APPROVED` か `RUNNING` のとき、または承認済みの引用があるとき、または処理中のとき、2 つのボタンは無効になる。
  - 未保存の入力がある状態で押すと、「未保存の入力と OCR 領域の編集は破棄されます。回転しますか？」の確認が出る。
  - 成功すると、通知「回転しました。必要なら Page OCR をやり直してください」が出て、押したボタンに焦点が戻る。
  - 失敗すると、サーバーの状態コードに応じた日本語の通知が出る（承認済み・実行中・変更あり・画像を回転できない）。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ui.py:152（ボタン）、:153（クリック登録）、:157（`rotateBlocked`）、:158（`rotatePage`）、:105（`friendlyError` の `rotate`）
- テスト：sidecars/reviewer/tests/test_rotate.py::test_ui_has_rotate_buttons_and_cache_busting（文言の存在のみ）
- 状態：実装済み
- 備考：要確認。ボタンの無効化・確認ダイアログ・焦点の戻りを操作で確かめるテストは無い。

### REV-08 結合候補の規則
- 受け入れ条件：
  - `GET /api/combine-candidates` は、次の条件をすべて満たす引用だけを候補にする：承認済みでない、結合元として隠されていない、すでに結合された引用でない、本文（実効の本文）が空でない、本を特定できる（ISBN-13、なければスマホ側の本 ID）。
  - ページ番号は、全角数字を半角にそろえた 1〜99999 の整数だけを数える。ローマ数字・範囲（`12–13`）・空・数字以外のラベルは候補にならない。
  - 同じ本のうち、ページ番号が 1 ずつ増えて並ぶ 2 件以上を 1 つのグループにする（例：12、13、14）。12 と 14 のように飛ぶと別のグループになる。
  - 同じページに候補が 2 件以上あるとき、そのページは候補から外れ、そこでグループが切れる。
  - グループは書名、先頭ページ、取り込み順の順に並ぶ。ごみ箱の引用は候補にならない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/combine.py:46-54（`parse_page_number`）、:72-73（`is_consecutive`）、:96-102（`book_key`）、:105-112（`_eligible`）、:115-165（`find_combine_candidates`）；sidecars/reviewer/src/marginalia_reviewer/db.py:799-834；sidecars/reviewer/src/marginalia_reviewer/app.py:507-509
- テスト：sidecars/reviewer/tests/test_combine.py::test_parse_page_number_and_range；::test_candidates_consecutive_gap_unknown_books_approved_single；::test_candidates_split_runs_and_ambiguous_pages；::test_candidates_order_follows_page_then_capture_order；::test_candidates_endpoint_requires_quotes_and_lists_group；::test_candidates_exclude_unknown_pages_and_other_books；sidecars/reviewer/tests/test_trash.py::test_deleted_quotes_are_not_combine_candidates_or_combinable
- 状態：実装済み
- 備考：候補は提案だけ。結合は人が確認して実行する。

### REV-09 結合 API の入力の検証
- 受け入れ条件：
  - `POST /api/captures/combine` に `{"ids": [...]}`（順序つき）を送る。成功は 201。
  - 1 件以下のとき 422「結合するには2件以上の引用を選んでください」、50 件を超えるとき 422「一度に結合できるのは50件までです」。`ids` が 200 件を超える本文は入力検証で拒否される。
  - 同じ ID の重複は 422「同じ引用が重複して選ばれています」、見つからない ID が含まれるときは 404。
  - 承認済みの引用が含まれるとき 409「承認済みの引用は結合できません。先に編集して承認を取り消してください」。すでに結合された引用・結合元の引用が含まれるとき 409。
  - 本が違う（または本を特定できない）とき 422「同じ本の引用だけを結合できます」。
  - ページ番号が数字でない、または連続していない（送った順に 1 ずつ増えない）とき 422。
  - 本文が空の引用が含まれるとき 422。
  - 結合後の本文が 5000 文字を超えるとき、またはメモ（`comment`・`phone_comment`）が 10000 文字を超えるとき 422。
  - 拒否されたとき、データは変わらない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/combine.py:12-34（上限とメッセージ）、:168-211（`plan_combination`）；sidecars/reviewer/src/marginalia_reviewer/db.py:836-883（`combine_captures`）；sidecars/reviewer/src/marginalia_reviewer/app.py:130-136（`CombineRequest`）、:511-516
- テスト：sidecars/reviewer/tests/test_combine.py::test_combine_rejections；::test_combine_rejects_different_books_and_unknown_pages；::test_combine_rejects_blank_quote；::test_combine_rejects_overlong_quote_and_comment；sidecars/reviewer/tests/test_trash.py::test_deleted_quotes_are_not_combine_candidates_or_combinable
- 状態：実装済み
- 備考：5000 / 10000 は確認フォーム（`ReviewUpdate`）の上限と同じ値にして、結合した行が編集・保存できるようにしている。

### REV-10 結合した行の内容
- 受け入れ条件：
  - 結合に成功すると、新しい引用が 1 件作られ、`page_label` は `12–13` のように、先頭と末尾のページを en dash（`–`）で結んだ文字列になる。レスポンスに `id`、`pageId`、`pageLabel`、`pageStart`、`pageEnd`、`quote`、`combinedFrom` が入る。
  - 結合行の本文は、ページ順に連結する。日本語どうしは間に何も入れず、それ以外は半角空白 1 つで区切る。
  - 結合行の前文は先頭の引用の前文、後文は末尾の引用の後文になる。メモは空でないものを改行でつなぐ。章名は最初に空でないもの。
  - 結合行は先頭の引用と同じページ・同じ範囲・同じ取り込みに属し、レビュー状態は `NEEDS_REVIEW`（未承認）になる。
  - 元の引用は削除されず、`merged_into_id` が結合行を指して隠れる。隠れた引用は一覧・検索に出ず、編集・承認もできない。
  - 隠れた元の引用の文字認識の証拠は、ページの OCR をやり直しても、結合を解除しても残る。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/combine.py:76-93（`join_quotes`・`join_text`）、:201-211；sidecars/reviewer/src/marginalia_reviewer/db.py:852-883
- テスト：sidecars/reviewer/tests/test_combine.py::test_join_quotes；::test_combine_result_hides_sources_and_exposes_merged_row；::test_combine_two_of_three_keeps_comment_and_context；::test_hidden_source_keeps_ocr_evidence_across_page_reocr_and_uncombine；::test_hidden_sources_cannot_be_edited_or_approved；::test_old_database_is_migrated
- 状態：実装済み

### REV-11 結合の解除
- 受け入れ条件：
  - `POST /api/captures/{annotation_id}/uncombine` は、結合行を削除し、隠れていた元の引用をすべて元に戻す。レスポンスは `restored`（元の ID の一覧）と `pageId`。
  - 結合行が承認済みのとき 409「承認済みの結合引用は解除できません。先に編集して承認を取り消してください」。
  - 結合された引用でないとき 409「この引用は結合された引用ではありません」。存在しない、またはごみ箱にあるとき 404。
  - 承認済みの結合行を編集して承認が外れたあとなら、解除できる。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:885-908（`uncombine_capture`）；sidecars/reviewer/src/marginalia_reviewer/combine.py:28-29；sidecars/reviewer/src/marginalia_reviewer/app.py:518-527
- テスト：sidecars/reviewer/tests/test_combine.py::test_uncombine_restores_sources_and_removes_merged_row；::test_uncombine_after_editing_an_approved_merged_row；::test_uncombine_rejects_plain_capture
- 状態：実装済み
- 備考：すでに Shelf に同期した結合引用の取り消しは、この要件の対象外（「未解決の判断」の 2）。

### REV-12 検索結果の結合引用（Shelf 互換のページ項目）
- 受け入れ条件：
  - `GET /api/search` は、結合元として隠れた引用を返さない。結合行は 1 件として返す。
  - 結合行の結果では、`pageLabel` に開始ページだけの整数文字列（例：`12`）が入り、`pageLabelDisplay` に `12–13`、`pageStart` に 12、`pageEnd` に 13 が入る。
  - 結合されていない引用の結果には `pageLabelDisplay`・`pageStart`・`pageEnd` が付かず、`pageLabel` は保存された値のまま。
  - 範囲として読めない `page_label` の結合行には、これらの追加項目は付かない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:676-681（`merged_into_id IS NULL`）、:743-776（結果の組み立て）、:780-797（`_shelf_page_fields`）；sidecars/reviewer/src/marginalia_reviewer/combine.py:57-65（`parse_page_range`）
- テスト：sidecars/reviewer/tests/test_combine.py::test_approved_merged_quote_search_output_for_shelf；::test_combine_result_hides_sources_and_exposes_merged_row
- 状態：実装済み
- 備考：Desktop の Shelf 橋渡しは正の整数の `pageLabel` だけを受け付けるため、開始ページだけを `pageLabel` に入れている。範囲の終わりは Shelf に届かない（「未解決の判断」の 1）。

### REV-13 結合の画面（候補の帯・確認ダイアログ・結合した引用の表示）
- 受け入れ条件：
  - 候補が 1 件以上あるとき、受信箱に「結合候補」の節が出て、件数と、グループごとの書名・ページ範囲・引用の冒頭が並ぶ。候補が 0 件のとき、節は隠れる。
  - 「結合する…」を押すと、確認ダイアログ「引用を結合しますか？」が出て、フォーカスは「キャンセル」に置かれる。ダイアログを開いた時点の ID だけが送られる。
  - 結合中は、ダイアログを閉じられない。成功するとダイアログが閉じ、候補を再取得する。入力の誤り（422）以外のエラーでは、再送できない状態になる。
  - 結合された引用の確認画面に「結合した引用」の説明と「結合を解除」のボタンが出る。承認済みのときは解除の代わりに、先に承認を取り消す案内が出る。
  - 解除の前に未保存の入力があるとき、破棄の確認が出る。
  - 画面に埋め込む文字列（書名・本文）はエスケープされる。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ui.py:76（節）、:87（`combineDialog`）、:161-167（候補の取得・描画・ダイアログ・確定）、:168-170（`combinedPanel`・`uncombineCurrent`）、:105（`friendlyError` の `combine`）
- テスト：sidecars/reviewer/tests/test_combine.py::test_ui_has_combine_strings_and_escapes；::test_ui_combine_submits_ids_captured_at_open_and_blocks_close_while_busy（どちらも画面のソースの検査）
- 状態：実装済み
- 備考：要確認。実際のクリック操作・フォーカス移動を確かめるテストは無い。

### REV-14 段組みの検出（1〜3 段）
- 受け入れ条件：
  - 横書きでは x 方向、縦書きでは y 方向に領域を投影し、幅が `0.04`（ページ幅の 4%）以上の隙間で区切られた領域の集まりを 1 つの段（縦書きでは 段）とする。
  - 段の数は最大 3。4 つ以上に分かれたときは、隙間が小さいところから順に結合して 3 に減らす。
  - 領域が 1 つだけの段は、本文の領域が 7 件以上あるとき（1 件が全体の 15% 未満になるとき）、近いほうの段にまとめる。ページ番号のような孤立した領域が段をつくらない。
  - 本文の領域が 4 件未満（全体で 4 件未満を含む）のときは 1 段とする。
  - 横書きの 2 段は左の段を先に、縦書きの 2 段は上の段を先に読む。段の中は、横書きは上から下、縦書きは右から左。
  - 入力の並び順が変わっても、結果は同じ。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/columns.py:12-16（定数）、:29-70（`_groups`）、:73-103（`order_regions`）、:106-107（`detect_columns`）
- テスト：sidecars/reviewer/tests/test_columns.py::test_two_column_horizontal_reads_left_column_first；::test_three_column_horizontal；::test_two_dan_vertical_reads_upper_dan_right_to_left_then_lower；::test_tiny_gap_is_single_column；::test_lone_outlier_does_not_make_a_column；::test_outlier_page_number_does_not_merge_real_columns；::test_empty_and_single_region；::test_input_permutation_is_deterministic；::test_gap_threshold_margins
- 状態：実装済み

### REV-15 ページ幅の 70% 以上の領域は段をつくらない
- 受け入れ条件：
  - 幅（横書き・縦書きとも x 方向の幅）が `0.70` 以上の領域は、タイトル・ヘッダー・フッターとして段の判定から外す。幅 0.80 の領域は外れ、幅 0.60 の領域は本文として扱われ、隙間をまたいで 1 段にする。
  - 外した領域は、本文の上下の中央より上にあるものを先頭に、下にあるものを末尾に、読み順で置く。
  - 領域に座標が欠けているなど、読み取れないときは、従来どおりの並びに戻り 1 段になる。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/columns.py:13（`SPAN_RATIO`）、:79-100
- テスト：sidecars/reviewer/tests/test_columns.py::test_spanning_title_first_and_footer_last；::test_spanning_width_threshold_margins；::test_vertical_spanning_head_and_tail；::test_column_kind_regions_mixed_in；::test_missing_field_falls_back_to_old_order
- 状態：実装済み

### REV-16 1 段のときは従来と同じ読み順
- 受け入れ条件：
  - 1 段と判定されたページの読み順は、段組み機能の追加前の順序と同じ（横書きは上端、次に左端の昇順。縦書きは右端の降順、次に上端の昇順）。
  - 領域をランダムに置いた 1 段のページでも、従来の順序と一致する。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/columns.py:23-26（`_line_order`）、:73-78；sidecars/reviewer/src/marginalia_reviewer/candidates.py:49-57、:132-137（`ocr_transcription`）
- テスト：sidecars/reviewer/tests/test_columns.py::test_single_column_pages_match_old_order；::test_random_single_column_layouts_match_old_order；::test_single_column_horizontal_is_plain_top_to_bottom；::test_vertical_full_height_lines_stay_single_dan
- 状態：実装済み

### REV-17 段組みの表示
- 受け入れ条件：
  - ページ全体の OCR 結果が 2 段以上のとき、確認画面に「段組み：N段を自動判定」が出る。
  - 引用ごとの OCR の結果が 2 段以上のとき、「選択範囲の段組み：N段を自動判定」が出る。
  - ページ JSON の `page_ocr_columns` と、各引用の `candidates.columns` に検出した段数が入る（文字がある領域だけで数える）。
  - 向きが不明なとき、段数は 1。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/candidates.py:53-57（`ocr_columns`）；sidecars/reviewer/src/marginalia_reviewer/db.py:380、:406、:413；sidecars/reviewer/src/marginalia_reviewer/ui.py:151
- テスト：sidecars/reviewer/tests/test_candidates.py::test_ocr_orientation_auto_detects_columns_and_does_not_default_unknown_to_horizontal
- 状態：実装済み
- 備考：要確認。画面の注記（ui.py:151）を検査するテストは無い。上記テストが `ocr_columns` の戻り値を検査しているかは、テスト本文で確認していない。

### REV-18 向きの手動指定は段組みの自動判定より優先する
- 受け入れ条件：
  - ページの向きの手動指定（`ocr_orientation_override`）が `VERTICAL` か `HORIZONTAL` のとき、段組みの検出と読み順は、その向きで行う。`AUTO` のときは、本の向き、なければ OCR 領域からの自動判定の順に決める。
  - `PUT /api/pages/{page_id}/ocr-orientation` で向きを変えると、本文候補は新しい向きの読み順で作り直される。OCR が終わっていないページでは 409 を返す。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/candidates.py:40-46（`resolve_ocr_orientation`）；sidecars/reviewer/src/marginalia_reviewer/db.py:469-480、:372-381；sidecars/reviewer/src/marginalia_reviewer/app.py:465-470
- テスト：sidecars/reviewer/tests/test_magicap.py::test_capture_orientation_override_is_stored_and_replaces_auto_detection
- 状態：実装済み
- 備考：要確認。409 の分岐を直接検査するテストは、この調査では特定していない。

### REV-19 ソフト削除（引用・ページ・取り込みの単位）
- 受け入れ条件：
  - `DELETE /api/annotations/{id}`、`DELETE /api/pages/{id}`、`DELETE /api/imports/{id}` は、その項目に削除の印（`deleted_at_ms`）を付けるだけで、行もファイルも消さない。レスポンスは `deleted: true`、`type`、`id`、`deletedAtMs`、`counts`（`pages`・`annotations`・`approvedAnnotations`）。
  - 削除した項目と、その中の引用・ページは、一覧・検索・ページ表示・結合候補・元ファイルの取得（Desktop 用）に出ない。
  - ページや取り込みを削除しても、その中の引用に個別の印は書き換えない。後で親を元に戻しても、先に個別に削除していた引用は元に戻らない。
  - 引用だけを削除したとき、ページの状態は残りの引用の状態に合わせて再計算される。
  - ごみ箱にある項目、存在しない項目への削除は 404。文字認識が実行中のページ・取り込みの削除は 409「文字認識中のため削除できません。完了してからもう一度お試しください」。
  - ごみ箱にある取り込みは、同じ ZIP の再取り込みを引き続き防ぐ（完全削除までは重複として扱う）。
  - CSRF トークンなしのとき、削除は実行されない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/trash.py:13-60（種別・メッセージ・可視性の SQL）；sidecars/reviewer/src/marginalia_reviewer/db.py:995-1019（`_resync_page_status`）、:1025-1081（`soft_delete`）；sidecars/reviewer/src/marginalia_reviewer/app.py:544-560
- テスト：sidecars/reviewer/tests/test_trash.py::test_quote_soft_delete_hides_it_everywhere_and_restore_brings_it_back；::test_deleting_a_pending_capture_resyncs_the_page_status；::test_page_delete_cascades_and_restore_does_not_resurrect_individually_deleted_quotes；::test_running_page_cannot_be_deleted；::test_import_delete_hides_all_children_and_restore_keeps_individual_marks；::test_trash_endpoints_require_csrf；::test_actions_on_trashed_pages_and_quotes_return_404；::test_source_file_of_a_trashed_approved_capture_is_not_served；::test_trashed_import_keeps_blocking_a_duplicate_import_until_purged；::test_migration_adds_the_columns_to_an_existing_database；::test_page_json_never_exposes_absolute_paths
- 状態：実装済み

### REV-20 ごみ箱の一覧と元に戻す
- 受け入れ条件：
  - `GET /api/trash` は、自分で削除の印を持つ項目のうち、親がごみ箱に入っていないものを、新しい順に返す。各項目に種別・ID・削除時刻・件数（`counts`）が入り、引用は本文の先頭 200 文字まで。
  - `POST /api/trash/{kind}/{id}/restore` は、その項目の削除の印だけを外し、`restored: true` を返す。引用を戻したときは、ページの状態を再計算する。
  - ごみ箱にない項目は 409「この項目はゴミ箱にありません」。親（ページ・取り込み）がごみ箱にある引用・ページは 409「このページまたは取り込みがゴミ箱にあります。先にそちらを元に戻してください」。存在しない項目は 404。`kind` が `annotation`・`page`・`import` 以外のとき 404。
  - 編集で承認の印が外れた引用を戻しても、ページは自動では承認済みにならない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:1083-1121（`_trashed_row`・`restore_trash`）、:1123-1187（`list_trash`）；sidecars/reviewer/src/marginalia_reviewer/app.py:562-573
- テスト：sidecars/reviewer/tests/test_trash.py::test_quote_soft_delete_hides_it_everywhere_and_restore_brings_it_back；::test_page_delete_cascades_and_restore_does_not_resurrect_individually_deleted_quotes；::test_import_delete_hides_all_children_and_restore_keeps_individual_marks；::test_trashed_approved_quote_blocks_rotation_and_page_edits_clear_its_review_stamp；::test_a_trashed_quote_cannot_be_approved
- 状態：実装済み
- 備考：要確認。`list_trash` の返す項目の形（`:1123-1187`）はコードで読んだが、並び順以外のフィールド名をテストで固定していない可能性がある。

### REV-21 完全削除はゴミ箱の中の項目だけ
- 受け入れ条件：
  - `DELETE /api/trash/{kind}/{id}` は、すでにごみ箱にある項目だけを完全に削除する。ごみ箱にない項目は 409「ゴミ箱にない項目は完全に削除できません」。親がごみ箱にある項目の完全削除も、同じ 409。
  - 成功すると、`purged: true`、`counts`、`filesRemoved`、`filesFailed` を返す。絶対パスは返さない。
  - 引用の完全削除では、ページの画像を消さない。ページの完全削除では、そのページの画像（回転した複製と元画像）を消す。取り込みの完全削除では、その取り込みのフォルダごと消す。
  - 行の削除を確定したあとにファイルを消し、ファイル削除の失敗は記録するだけで、API はエラーにしない（`filesFailed` に数える）。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:1334-1404（`purge_trash`）；sidecars/reviewer/src/marginalia_reviewer/app.py:575-582
- テスト：sidecars/reviewer/tests/test_trash.py::test_purge_is_only_possible_from_the_trash；::test_purge_removes_rows_and_files_for_a_page_including_rotated_copies；::test_purge_import_removes_rows_and_the_extracted_directory；::test_purge_of_a_quote_keeps_the_page_image；::test_purge_swallows_file_errors_after_commit；::test_purge_reports_counts_without_absolute_paths_and_ui_warns_on_failures
- 状態：実装済み

### REV-22 承認済みの引用を含む削除は確認が要る
- 受け入れ条件：
  - 承認済みの引用を 1 件でも含む引用・ページ・取り込みの削除は、`confirmApproved: true`（本文）または `?confirmApproved=true`（クエリ）がないと 409「承認済みの引用を含みます。削除するには確認が必要です。すでにShelfへ同期した内容は、ここで削除してもShelfからは消えません」を返し、何も変えない。
  - 確認つきで削除に成功し、承認済みの引用を含むときは、レスポンスの `shelfNotice` に「すでにShelfへ同期した内容はShelfから削除されません。」が入る。含まないときは `null`。
  - 承認済みかどうかは、検索と同じ判定（引用はその引用の状態、選択範囲を持たない旧データはページの状態）で決める。
  - ページの JSON の `import_counts`（`pages`・`annotations`・`approvedAnnotations`）で、削除の前に承認済みの件数を取得でき、画面が事前に警告できる。
  - ごみ箱にある承認済みの引用は、承認できない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/trash.py:15-18、:26；sidecars/reviewer/src/marginalia_reviewer/db.py:934-939（`_approved`）、:952-984（`_scope_counts`）、:1075-1078；sidecars/reviewer/src/marginalia_reviewer/app.py:144-149（`DeleteRequest`）、:526-542（`soft_delete`）
- テスト：sidecars/reviewer/tests/test_trash.py::test_approved_quote_needs_explicit_flag_and_warns_about_the_shelf；::test_page_with_approved_quote_needs_the_flag；::test_import_with_approved_quote_needs_the_flag；::test_import_counts_include_approved_so_the_ui_can_warn_up_front；::test_a_trashed_quote_cannot_be_approved
- 状態：実装済み
- 備考：Reviewer の削除は、Shelf に同期済みの内容を消さない（Shelf は別の権威）。

### REV-23 結合した引用と削除・完全削除の関係
- 受け入れ条件：
  - 結合元として隠れている引用の削除は 409「結合元は結合を解除してから削除してください」。
  - 結合行、または結合元を含むページ・取り込みの削除は 409「結合された引用を含むため削除できません。先に結合を解除してください」。
  - 結合行そのものを削除（ごみ箱へ）しても、隠れた元の引用は戻らない。
  - 結合行を完全削除すると、隠れていた元の引用が戻る（`merged_into_id` が外れる）。
  - 結合元として使われている引用の完全削除は 409「結合元として使われている引用は完全に削除できません」。結合を含むページ・取り込みの完全削除は 409。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/trash.py:19-20、:24；sidecars/reviewer/src/marginalia_reviewer/db.py:986-993（`_merge_involved`）、:1037-1039、:1071-1072、:1352-1367
- テスト：sidecars/reviewer/tests/test_trash.py::test_merge_sources_and_containing_pages_cannot_be_deleted；::test_deleting_a_merged_row_restores_nothing_and_purge_releases_the_sources；::test_a_merge_source_cannot_be_purged
- 状態：実装済み

### REV-24 完全削除は自分の取り込みフォルダの中のファイルだけを消す
- 受け入れ条件：
  - ファイルを消すのは、`<imports>/<取り込み ID>` の直下にあるフォルダ（解決後の名前と親が一致し、シンボリックリンク・ジャンクションでない）の中にあるファイルだけ。
  - 取り込みフォルダの外にある画像パス、シンボリックリンク、取り込みフォルダのパスが規則に合わないものは、削除せず記録だけ残す。
  - 大文字小文字だけが違うパスも、同じフォルダとして扱う（Windows）。
  - ログとレスポンスには、ファイル名だけを使い、絶対パスを出さない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:1190-1209（`_resolve`・`_valid_import_root`）、:1228-1275（`_remove_page_files`・`_remove_import_dir`）
- テスト：sidecars/reviewer/tests/test_trash.py::test_purge_never_deletes_files_outside_the_import_directory；::test_purge_refuses_a_symlinked_page_file；::test_purge_refuses_a_symlinked_or_junction_import_root；::test_purge_handles_paths_that_differ_only_in_case
- 状態：実装済み
- 備考：シンボリックリンク・ジャンクションの試験は、実行環境の OS で作れる場合だけ有効（要確認：テストのスキップ条件）。

### REV-25 他から参照されているファイルは残す
- 受け入れ条件：
  - ページの完全削除でも、次のファイルは削除しない：マニフェストが正本として宣言したファイル（`source.files[].path`）、他のページが画像または元画像として参照しているファイル。
  - 他のページの元画像は、そのページの完全削除では消えず、そのページ自身の画像だけが消える。
  - 取り込みの完全削除は、その取り込みのフォルダ全体を消す（他の取り込みのフォルダには触れない）。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:1211-1226（`_declared_source_paths`）、:1369-1385
- テスト：sidecars/reviewer/tests/test_trash.py::test_purging_a_page_never_removes_a_declared_source_file；::test_purging_a_page_keeps_files_that_other_pages_still_reference；::test_purge_of_a_page_keeps_the_unrotated_original_of_other_pages_and_removes_its_own
- 状態：実装済み

### REV-26 起動時の孤児フォルダの整理は移動だけで、削除しない
- 受け入れ条件：
  - 起動時に、取り込みの ID 形式の名前のフォルダのうち、`imports` の行が無いものを `<imports>/.orphaned/<名前>` に移す（同名があれば `.1`、`.2` と番号を付ける）。何も削除しない。
  - 次のものは移さない：24 時間以内に更新されたフォルダ（またはその直下の子）、シンボリックリンク・ジャンクション、ファイル、ID 形式でない名前、`imports` が空なのに ID 形式のフォルダがあるとき（全部）。
  - 移した件数をログに残す。移動に失敗しても起動は止まらない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/db.py:1277-1332（`sweep_orphan_imports`）；sidecars/reviewer/src/marginalia_reviewer/app.py:174
- テスト：sidecars/reviewer/tests/test_trash.py::test_sweep_never_touches_young_orphans；::test_sweep_moves_old_orphans_into_dot_orphaned_and_never_deletes；::test_sweep_does_nothing_when_the_imports_table_is_empty；::test_sweep_skips_files_odd_names_symlinks_and_junctions
- 状態：実装済み
- 備考：`.orphaned` を空にする機能は無い（人または将来の機能が決める）。

### REV-27 ごみ箱の画面
- 受け入れ条件：
  - ナビゲーションに「ゴミ箱」があり、開くと削除した項目（引用・ページ・取り込み）の一覧、件数の概要、項目ごとの「元に戻す」と「完全に削除」が出る。
  - 引用・ページ・取り込みの削除の入口として「この引用を削除」「このページを削除」「この取り込みごと削除」があり、「ゴミ箱へ移動」の確認ダイアログ（取り消しにフォーカス）を経る。承認済みを含むときは、Shelf に同期した内容が消えない旨を示し、`confirmApproved` つきで送る。
  - 完全に削除するダイアログは、「この操作は元に戻せません。」を示す。ファイル削除の失敗があったとき（`filesFailed` が 1 以上）は、その旨を表示する。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ui.py:70（ナビゲーション）、:85（`view-trash`）、:87（`deleteDialog`・`purgeDialog`）、:171-175（削除の入口と確認文）、:183-186（`trashCountText`・`renderTrash`）、:113（見出し切り替え）
- テスト：sidecars/reviewer/tests/test_trash.py::test_ui_has_delete_trash_and_purge_surfaces；::test_inline_script_is_syntactically_valid；::test_purge_reports_counts_without_absolute_paths_and_ui_warns_on_failures（画面ソースの検査）
- 状態：実装済み
- 備考：要確認。実際のダイアログ操作を検証するテストは無い。

### REV-28 書名の自動取得は、ボタンを押したときだけ行う
- 受け入れ条件：
  - アプリの起動、一覧の表示、ページの表示では、書名のための通信をしない（通信する関数が呼ばれない）。
  - 通信するのは、`POST /api/books/{isbn13}/title/lookup` だけ。画面では、「書名を取得」または「すべての書名を取得」のボタンを人が押したときだけ呼ぶ（ボタンの説明に「ボタンを押したときだけ通信します」と出る）。
  - 既定の設定のまま起動しても、ネットワークは使われない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/bookinfo.py:1-6（方針）、:133-144（`lookup_title`）；sidecars/reviewer/src/marginalia_reviewer/app.py:418-438；sidecars/reviewer/src/marginalia_reviewer/ui.py:120-129（説明文・`lookupTitle`・`runTitleLookup`・`lookupAllTitles`）
- テスト：sidecars/reviewer/tests/test_bookinfo.py::test_app_start_and_listing_never_use_the_network；::test_default_settings_never_touch_the_network；::test_ui_has_title_lookup_surfaces；::test_ui_round2_behaviors_present
- 状態：実装済み
- 備考：`bookinfo.py` の取得関数（`default_fetcher`）は `app.state.book_title_fetcher` として差し替えられる（テスト用）。

### REV-29 通信先は国立国会図書館サーチに固定し、送るのは検証済みの ISBN-13 だけ
- 受け入れ条件：
  - 要求の URL は `https://ndlsearch.ndl.go.jp/api/opensearch?isbn=<13 桁>&cnt=1` の形で、ホストが `ndlsearch.ndl.go.jp` 以外、または `https` 以外の URL は、取得せずに「想定外のホスト」として失敗する。
  - URL に入る値は、13 桁の数字でチェックディジットが合う ISBN-13 だけ。それ以外は URL を作らない（API は 404）。
  - リダイレクトは辿らず、失敗として扱う。タイムアウトは 5 秒。システムのプロキシ設定は使う。
  - 書名・本文・著者名・パスは送らない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/bookinfo.py:18-24（定数）、:43-53（`valid_isbn13`・`build_lookup_url`）、:56-79（`_NoRedirect`・`default_fetcher`）；sidecars/reviewer/src/marginalia_reviewer/app.py:413-416（`book_title_state_or_404`）
- テスト：sidecars/reviewer/tests/test_bookinfo.py::test_lookup_url_only_carries_validated_isbn；::test_default_fetcher_refuses_other_hosts；::test_default_fetcher_success_and_user_agent；::test_default_fetcher_redirect_maps_to_503_and_closes；::test_unknown_and_invalid_isbn_404
- 状態：実装済み

### REV-30 応答の XML は安全に読み、書名は整形して 200 文字までにする
- 受け入れ条件：
  - 応答が 512 KiB を超えるときは失敗として扱う。
  - DTD・エンティティ宣言を含む XML（UTF-16 など別のエンコーディングで隠したものも含む）は拒否する。XML として壊れているものも拒否する。
  - 先頭の `item` の `title` を書名にする。項目が無いときは「見つからない」として扱う。
  - 書名は、連続する空白を 1 つの半角空白にまとめ、前後を削り、200 文字で切る。制御文字・書式文字・サロゲート・私用領域の文字（Unicode カテゴリ `Cc`・`Cf`・`Cs`・`Co`）を含むときは拒否する。
  - 手入力（`PUT`）でも同じ整形規則を使う。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/bookinfo.py:21（`MAX_RESPONSE_BYTES`）、:82-89（`clean_title`）、:92-106（`_reject_dtd`）、:109-130（`parse_title`）
- テスト：sidecars/reviewer/tests/test_bookinfo.py::test_parse_valid_rss_and_whitespace_collapse；::test_parse_no_items_returns_none；::test_parse_rejects_dtd_and_entities；::test_parse_rejects_huge_payload_and_malformed；::test_parse_rejects_control_characters_and_truncates；::test_parse_rejects_dtd_in_any_encoding；::test_dtd_check_is_structural_not_byte_matching；::test_parse_rejects_format_characters；::test_clean_title_is_shared
- 状態：実装済み

### REV-31 手入力の書名は、自動取得で上書きしない
- 受け入れ条件：
  - `PUT /api/books/{isbn13}/title` に `{"title": "..."}` を送ると、その ISBN のすべての本の行に書名を `manual` として保存し、`{"title", "source": "manual"}` を返す。書名が空、200 文字を超える、使えない文字を含むときは 422「書名を入力してください（使えない文字が含まれています）」。
  - 手入力の書名がある本に対する自動取得は、通信せずに 409「書名は手入力済みです。変更するには書名を入力してください」を返し、書名は変わらない。
  - 自動取得は、取り込み時のマニフェストの書名を上書きできる（再実行も可）。
  - 自動取得で書名が取れると、その ISBN のすべての本の行に `lookup` として保存し、`{"title", "source": "lookup"}` を返す。
  - ごみ箱に入っているページしか持たない ISBN、または存在しない ISBN は 404「本が見つかりません」。
  - CSRF トークンなしのとき、変更は実行されない。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/app.py:138-141（`BookTitleUpdate`）、:418-450；sidecars/reviewer/src/marginalia_reviewer/db.py:322-343（`book_title_state`・`set_book_title`）
- テスト：sidecars/reviewer/tests/test_bookinfo.py::test_lookup_fills_all_pages_of_the_isbn；::test_manual_title_wins_over_lookup；::test_lookup_can_rerun_over_manifest_title；::test_put_validation；::test_put_rejects_format_and_control_characters；::test_csrf_required；::test_trashed_only_book_404；::test_migration_adds_title_source_and_backfills；::test_importer_marks_manifest_titles
- 状態：実装済み

### REV-32 書名の自動取得の失敗は、内部情報を出さない日本語の応答にする
- 受け入れ条件：
  - 接続できない・タイムアウト・HTTP エラー・リダイレクトのとき 503「国立国会図書館サーチに接続できませんでした。書名を入力できます」。
  - 応答が大きすぎる・XML として不正・DTD を含む・書名に使えない文字を含むとき 502「国立国会図書館サーチから書名を読み取れませんでした。書名を入力できます」。
  - 該当の書名が無いとき 404「書名が見つかりませんでした。書名を入力できます」。このとき、表示中の書名は変わらない。
  - どのエラーでも 500 にならず、応答に URL・例外メッセージ・内部のパスを含まない。
  - 「すべての書名を取得」は、途中で接続できないとき、そこで止めて残りの件数を示す。
  - 実機確認：NOT VERIFIED
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/app.py:418-438；sidecars/reviewer/src/marginalia_reviewer/bookinfo.py:27-37（例外の種類）、:133-144；sidecars/reviewer/src/marginalia_reviewer/ui.py:105（`friendlyError` の `bookTitle`）、:126（まとめて調べる）
- テスト：sidecars/reviewer/tests/test_bookinfo.py::test_lookup_wraps_fetcher_failures；::test_lookup_not_found_is_404_and_label_unchanged；::test_lookup_failures_never_500_or_leak；::test_default_fetcher_oversize_maps_to_502；::test_default_fetcher_errors_map_to_503
- 状態：実装済み

### REV-33 Reviewer の Shelf 書き込み調整は、Shelf 表示と同じルート比較を使う
- 受け入れ条件：
  - `sameShelfRootPath(left, right, platform)` は、Windows ではパスを解決して小文字にそろえて比較する（ドライブ文字・フォルダ名の大文字小文字の違いは同じルートとみなす）。Windows 以外では大文字小文字を区別する。まったく別のルートは、どちらでも別とみなす。
  - Reviewer の承認から Shelf へ書く前の確認（設定済みのルートと、要求されたルートが、有効な Private Shelf のルートと同じか）は、この関数だけを使う。ドライブ文字の大文字小文字が違っても、承認の同期は失敗しない。
  - 有効な Shelf の判定（`ConfiguredPrivateShelf` の登録先との比較）も、同じ関数を使う。
  - 実機確認：NOT VERIFIED
- 関連コード：apps/desktop/src/configured-private-shelf.ts:15-34（`sameShelfRootPath`）、:36（`samePath`）；apps/desktop/src/main.ts:109（取り込み）、:553-580（`getReviewerShelfWriteCoordination`）
- テスト：apps/desktop/src/configured-private-shelf.test.ts（`same Shelf root comparator` の 3 件）；apps/desktop/src/reviewer-approval-shelf-roundtrip.test.ts（Reviewer が書いた記録を Desktop の Shelf 読み取りで読む）
- 状態：実装済み
- 備考：`getReviewerShelfWriteCoordination` を実 Electron で通した記録は無い（要確認）。

### REV-34 承認後の Shelf 同期結果をログに残す（本文・パス・ISBN を含めない）
- 受け入れ条件：
  - Reviewer で引用が承認されると、Desktop のメインプロセスは同期結果を 1 行のログに残す。コードは `MAGINALIA_REVIEWER_APPROVAL_MATERIALIZED`（有効な Shelf が無いときは `..._NO_ACTIVE_SHELF`、ウィンドウが無いときは `..._NO_WINDOW`、例外のときは `..._MATERIALIZATION_FAILED`）。
  - ログの内容は、注釈 ID の先頭 8 文字、結果の種類、`materialized`・`unchanged`・`conflicts`・`failed`・`pending` の件数、保留コードごとの件数、短いエラーコードだけ。引用の本文・パス・書名・ISBN・注釈 ID の全体・例外のメッセージを含まない。
  - コードとして記録するのは、英数字・`_`・`-` で 40 文字以内の文字列だけ。それ以外の保留コードは `other` に数え、エラーコードは記録しない。保留コードの種類は 20 までで、超えた数は `pendingCodesOmitted` に入る。
  - 要確認が残る（`kind` が `completed` でない、または `pending`・`conflicts`・`failed` が 1 以上）ときは `warn`、問題がなければ `info`、例外のときは `error` のレベル。
  - ログの組み立てや出力に失敗しても、承認の処理は失敗しない。
  - 実機確認：NOT VERIFIED
- 関連コード：apps/desktop/src/reviewer-approval-materializer.ts:26-103；apps/desktop/src/main.ts:1010-1041（`handleReviewerCaptureApproved`・`logReviewerApprovalMaterialization`）
- テスト：apps/desktop/src/reviewer-approval-materializer.test.ts::approval materialization diagnostics（6 件：先頭 8 文字・完了時の info・保留コードの集計と上限・コードのような文字列だけを記録・有効な Shelf が無い場合・例外は名前とコードだけ）
- 状態：実装済み
- 備考：ログ出力そのもの（`console[entry.level]`）と、IPC から呼ぶ経路は、実機で確認していない。

## 未解決の判断
1. **結合した引用は、開始ページだけが Shelf に届く（終わりのページが失われる）。** Desktop の Shelf 橋渡しは正の整数の `pageLabel` だけを受け付けるため、REV-12 で `pageLabel` に開始ページを入れ、`pageLabelDisplay`・`pageStart`・`pageEnd` を追加の項目にした。これらの追加項目を Shelf が保存・表示するかは、Shelf の契約（ページ範囲を持てるか）の判断が要る。判断先：Product Owner と MAGINALIA_IDE の Shelf 契約。選択肢：(a) 現状維持（開始ページのみ。推奨は、契約を決めるまでこれ）、(b) Shelf にページ範囲を追加する。
2. **Shelf に同期済みの結合引用を解除しても、Shelf に結合後の内容が残る。** REV-11 の解除は Reviewer 内で完結し、Shelf へ取り消しを伝える経路が無い（REV-22 の削除でも、Shelf からは消えない）。Shelf 側の取り下げの契約が要る。当面は、承認済みの結合引用の解除を拒否している（承認を取り消してから解除する）が、承認を取り消しても Shelf の記録は残る。要確認：承認の取り消しが Shelf に及ぶかどうか。
3. **引用・ページの画面操作に、Command Registry のコマンド ID が無い。** `AGENTS.md` の「Command surface principle」では、人が実行する操作は安定した名前空間つきのコマンド ID を持ち、メニュー・ボタン・パレット・ショートカットで同じ実装に集約するのが基本。Reviewer の画面は sidecar の単一 HTML で、これらの操作が Desktop のコマンドとして公開されていない。後続の作業で ID を決める必要がある操作は次のとおり（実装していない）：ページ画像を回転する（左・右）、引用を結合する、結合を解除する、引用・ページ・取り込みを削除する、ゴミ箱から元に戻す、ゴミ箱から完全に削除する、書名を調べる（個別・まとめて）、書名を入力する。判断先：Product Owner。推奨：Reviewer の内側の画面操作を Desktop のコマンドに出す範囲を決めてから、ID を命名する。
4. **正本の計画（`MAGINALIA_IDE/plan`）への書き戻しが未了。** そのリポジトリはこの worktree の外にあるため、変更していない。貼り付け用の案を次に示す（配置先は要確認：`17_CAPTURE_REVIEW_UX_SPEC.md`、`31_V0_2_X_RELEASE_SEQUENCE.md`、`09_DECISION_LOG.md` のうち、該当する項目）。

   ```markdown
   ### Reviewer 0.2.1: page rotation / combine / columns / trash / book title (implemented, NOT VERIFIED on real Electron)
   - Result: branch `feat/reviewer-rotate-combine-0.2.1`, HEAD `9aa6f66`. Spec: `MAGINALIA_ALPHA/specs/reviewer.md` (REV-01..REV-34, all "implemented", none "verified").
   - Rotation: page image rotated clockwise into `.rotated/` (original kept); regions, selected_region and strokes are transformed; OCR results are cleared; refused (409) for approved / running / OCR-locked pages.
   - Combine: Reviewer suggests, a person confirms; consecutive numeric pages of one book; merged row `page_label` "12–13"; sources hidden; un-combine allowed while not approved.
   - Columns: 1-3 columns, spanning (>=70% width) regions excluded; single column is identical to the previous order.
   - Trash: soft delete for quote / page / import; purge only from the trash; approved content needs `confirmApproved`; files only inside the own import dir; orphan sweep moves to `.orphaned`.
   - Book title: explicit button only; fixed NDL host; validated ISBN-13 only; manual title is never overwritten.
   - Desktop: Reviewer write coordination and Shelf display share `sameShelfRootPath`; approval sync results are logged without quote text, paths or ISBNs.
   - Open: Shelf receives only the start page of a combined quote (pageEnd lost); no Shelf withdraw path for un-combine; no Command Registry IDs for these actions yet.
   ```

   ```markdown
   ### Decision proposal (for Product Owner acceptance): Reviewer-side deletion does not withdraw Shelf records
   - Deleting or un-combining a quote that was already synced to the Shelf does not remove it from the Shelf (the Shelf is a separate authority). The delete confirmation warns about this. A Shelf withdraw contract is deferred.
   ```

## 実機確認の一覧（まとめ）
- 実 Electron と実 sidecar を通した確認：REV-01〜REV-34 のすべて NOT VERIFIED。
- 自動テストだけが根拠の要件：全 34 件。ただし画面（REV-01、REV-07、REV-13、REV-17、REV-27）は、画面ソースの文字列検査が主で、操作の挙動は確かめていない。
