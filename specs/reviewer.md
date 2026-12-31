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
- Desktop 側（`apps/desktop/src/`）は 3 点を変えた。Reviewer の書き込み調整で使う Shelf ルートの比較を、Shelf 表示と同じ 1 つの関数にした。承認後の Shelf 同期結果を、本文・パス・ISBN を含まない形でログに残すようにした。Private Shelf の登録先を確認・変更する機能（REV-35〜REV-39）を足した。メインプロセスの 1 つの実装を、Command Registry のコマンドと Reviewer の設定ダイアログの両方から呼ぶ。
- 「実機確認」欄：REV-40・41・52 と REV-42〜51 の一部は、PO が 2026-12-03 にビルド 3ae45e8 の実機で PASS を確認した（各要件の欄を参照）。それ以外の「実機確認：NOT VERIFIED」は、pytest / vitest などの自動テストだけが根拠という意味。ui.py の画面要件のテストは、多くが文字列の存在確認（`INDEX_HTML` に文言があること）で、操作の挙動を確かめていない。
- 既存の Reviewer 機能（取り込み・OCR・承認・公開）の要件は、この文書の対象外。必要なら別の機能ファイルに分ける。

## 要件

### REV-01 取り込み画面の文言は「スマホ」と書く
- 受け入れ条件：
  - `GET /` が返す画面の HTML に、取り込み画面の見出し「スマホから引用を取り込む」、説明文「スマホで集めた引用を取り込み、本文を画像と照らして確認します。」、ラベル「スマホからPCへ」が含まれる。
  - 同じ HTML の画面文言に「Android」「ANDROID」が含まれない（コード中の識別子・`.magicap` の形式名を除く）。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`INDEX_HTML`、`renderReview`）、`sidecars/reviewer/README.md`
- テスト：`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_01_screen_says_sumaho_and_never_android`）
- 状態：実装済み
- 備考：`37963d9` の差分では ui.py 12 行と README 1 行の置換のみ。

### REV-02 ページ画像の回転 API
- 受け入れ条件：
  - `POST /api/pages/{page_id}/rotate` に `{"degrees": 90}`、`180`、`270`、`-90` のいずれかを送ると 200 を返し、本文に `rotated: true`、`ocrInvalidated: true`、回転後の `width`・`height`・`status` が入る。
  - `-90` は `270`（時計回り）と同じ結果になる。
  - `degrees` が上記以外（例：`45`、`0`、文字列）、または余分なキーを含む本文のとき 422 を返し、ページは変わらない。
  - CSRF トークンなし、または許可されない Host のとき、回転は実行されない。
  - 存在しない `page_id` のとき 404 を返す。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/app.py`（`RotateRequest`、`rotate_page`）、`sidecars/reviewer/src/marginalia_reviewer/rotate.py`（`normalize_degrees`）
- テスト：`sidecars/reviewer/tests/test_rotate.py`（`test_minus_90_is_counter_clockwise`、`test_rotation_invalidates_ocr_and_keeps_status_flow_valid`、`test_unknown_page_csrf_and_host_are_enforced`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_02_response_reports_size_and_status_and_bad_bodies_are_422`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/rotate.py`（`COORDINATE_DECIMALS`、`_point`、`rotate_geometry`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`rotate_page`）
- テスト：`sidecars/reviewer/tests/test_rotate.py`（`test_selected_region_transform`、`test_pure_geometry_transform`、`test_four_quarter_turns_restore_page_and_region`、`test_stroke_and_mobile_geometry_are_rotated`、`test_coordinates_are_rounded_to_nine_decimals`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/rotate.py`（`ROTATED_DIRNAME`、`is_rotated_copy`、`rotate_image_file`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`rotate_page`、`original_image_path`）
- テスト：`sidecars/reviewer/tests/test_rotate.py`（`test_dimensions_follow_rotation`、`test_pixels_rotate_clockwise`、`test_only_latest_rotated_copy_is_kept`、`test_original_named_like_a_rotated_copy_is_never_deleted`、`test_failure_to_delete_old_file_is_swallowed`、`test_database_failure_removes_new_file`、`test_image_url_changes_with_file_and_image_is_not_cached`、`test_icc_profile_is_preserved`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_04_original_bytes_stay_and_the_copy_has_no_exif`、`test_rev_04_failed_write_keeps_the_referenced_file`、`test_rev_04_original_in_a_folder_named_rotated_is_never_deleted`）
- 状態：実装済み
- 備考：`original_image_path` には最初の元画像のパスだけが入る（`COALESCE`）。削除するのは、`original_image_path` が記録済みで、それとは別の `.rotated/` 内のファイルだけ。元画像が `.rotated/` 内にある場合、複製は同じフォルダに作る。

### REV-05 回転すると文字認識の結果を無効にする
- 受け入れ条件：
  - 回転が成功すると、そのページの文字認識結果（`ocr_regions_json`）は空の `[]` になり、`ocr_provenance_json` は消え、`ocr_orientation_override` は `AUTO` に戻る。
  - そのページの各引用の `capture_ocr_json` は `{}` になる（隠された結合元の引用も含む）。
  - ページの状態が `FAILED` だったときは `PENDING` に戻り、文字認識をやり直せる。それ以外の状態（`PENDING`・`NEEDS_REVIEW`）はそのまま。
  - 削除されていない引用の `reviewed_at_ms` は消える。
  - 回転後のページで Page OCR を再実行できる。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`rotate_page`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`rotate_page`）
- テスト：`sidecars/reviewer/tests/test_rotate.py`（`test_rotation_invalidates_ocr_and_keeps_status_flow_valid`、`test_failed_page_returns_to_pending_for_ocr_retry`）、`sidecars/reviewer/tests/test_combine.py`（`test_rotation_clears_ocr_evidence_even_for_hidden_sources`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_05_override_returns_to_auto_and_page_ocr_can_run_again`、`test_rev_05_rotation_clears_the_review_stamp`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`PageRotationConflict`、`rotate_page`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`rotate_page`）
- テスト：`sidecars/reviewer/tests/test_rotate.py`（`test_approved_and_running_pages_are_rejected_without_changes`、`test_page_with_an_approved_capture_is_rejected`、`test_rotation_refuses_while_ocr_lock_is_held`、`test_concurrent_change_returns_conflict_and_removes_new_file`、`test_unknown_page_csrf_and_host_are_enforced`）、`sidecars/reviewer/tests/test_trash.py`（`test_trashed_approved_quote_blocks_rotation_and_page_edits_clear_its_review_stamp`、`test_actions_on_trashed_pages_and_quotes_return_404`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_06_unreadable_image_is_422_and_changes_nothing`）
- 状態：実装済み

### REV-07 回転の画面（ボタン・通知）
- 受け入れ条件：
  - 確認画面のページ画像の下に「左へ回転」「右へ回転」のボタンが出る（アクセシブルな名前は「ページ画像を左へ回転」「ページ画像を右へ回転」）。
  - ページの状態が `APPROVED` か `RUNNING` のとき、または承認済みの引用があるとき、または処理中のとき、2 つのボタンは無効になる。
  - 未保存の入力がある状態で押すと、「未保存の入力と OCR 領域の編集は破棄されます。回転しますか？」の確認が出る。
  - 成功すると、通知「回転しました。必要なら Page OCR をやり直してください」が出て、押したボタンに焦点が戻る。
  - 失敗すると、サーバーの状態コードに応じた日本語の通知が出る（承認済み・実行中・変更あり・画像を回転できない）。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`renderReview`、`bindReviewEvents`、`rotateBlocked`、`rotatePage`、`friendlyError`）
- テスト：`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_07_rotate_buttons_disable_confirm_notify_and_keep_focus`）、`sidecars/reviewer/tests/test_rotate.py`（`test_ui_has_rotate_buttons_and_cache_busting`）。NOT VERIFIED：ブラウザー上の表示（ボタンがページ画像の下に出る）とクリック。確認画面を開いて左右の回転ボタンを押し、確認・通知・焦点を見る
- 状態：実装済み

### REV-08 結合候補の規則
- 受け入れ条件：
  - `GET /api/combine-candidates` は、次の条件をすべて満たす引用だけを候補にする：承認済みでない、結合元として隠されていない、すでに結合された引用でない、本文（実効の本文）が空でない、本を特定できる（ISBN-13、なければスマホ側の本 ID）。
  - ページ番号は、全角数字を半角にそろえた 1〜99999 の整数だけを数える。ローマ数字・範囲（`12–13`）・空・数字以外のラベルは候補にならない。
  - 同じ本のうち、ページ番号が 1 ずつ増えて並ぶ 2 件以上を 1 つのグループにする（例：12、13、14）。12 と 14 のように飛ぶと別のグループになる。
  - 同じページに候補が 2 件以上あるとき、そのページは候補から外れ、そこでグループが切れる。
  - グループは書名、先頭ページ、取り込み順の順に並ぶ。ごみ箱の引用は候補にならない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`parse_page_number`、`is_consecutive`、`book_key`、`_eligible`、`find_combine_candidates`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_capture_rows`、`combine_candidates`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`combine_candidates`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_parse_page_number_and_range`、`test_candidates_consecutive_gap_unknown_books_approved_single`、`test_candidates_split_runs_and_ambiguous_pages`、`test_candidates_order_follows_page_then_capture_order`、`test_candidates_endpoint_requires_quotes_and_lists_group`、`test_candidates_exclude_unknown_pages_and_other_books`、`test_combine_result_hides_sources_and_exposes_merged_row`）、`sidecars/reviewer/tests/test_trash.py`（`test_deleted_quotes_are_not_combine_candidates_or_combinable`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_08_page_number_limits_book_identity_and_group_order`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`MAX_COMBINE_ITEMS`、`MAX_QUOTE_CHARS`、`MAX_COMMENT_CHARS`、`plan_combination`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`combine_captures`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`CombineRequest`、`combine_captures`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_combine_rejections`、`test_combine_rejects_different_books_and_unknown_pages`、`test_combine_rejects_blank_quote`、`test_combine_rejects_overlong_quote_and_comment`）、`sidecars/reviewer/tests/test_trash.py`（`test_deleted_quotes_are_not_combine_candidates_or_combinable`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_09_count_and_memo_limits_leave_data_unchanged`、`test_rev_11_trashed_merged_row_is_404_and_the_answer_names_the_page`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`join_quotes`、`join_text`、`plan_combination`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`combine_captures`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_join_quotes`、`test_combine_result_hides_sources_and_exposes_merged_row`、`test_combine_two_of_three_keeps_comment_and_context`、`test_hidden_source_keeps_ocr_evidence_across_page_reocr_and_uncombine`、`test_hidden_sources_cannot_be_edited_or_approved`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_10_merged_row_takes_first_chapter_and_first_source_place`）
- 状態：実装済み

### REV-11 結合の解除
- 受け入れ条件：
  - `POST /api/captures/{annotation_id}/uncombine` は、結合行を削除し、隠れていた元の引用をすべて元に戻す。レスポンスは `restored`（元の ID の一覧）と `pageId`。
  - 結合行が承認済みのとき 409「承認済みの結合引用は解除できません。一度承認された結合引用は、Shelf に残っている可能性があります」。承認中の行は常に承認歴ありのため、承認を外してからでも解除できない（編集を促す案内は出さない）。
  - 結合された引用でないとき 409「この引用は結合された引用ではありません」。存在しない、またはごみ箱にあるとき 404。
  - 一度も承認されていない結合行は、編集しても解除できる。一度でも承認された結合行は、編集で承認が外れたあとも解除できない（REV-57）。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`uncombine_capture`）、`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`MSG_UNCOMBINE_APPROVED`、`MSG_UNCOMBINE_WAS_APPROVED`、`MSG_NOT_COMBINED`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`uncombine_capture`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_uncombine_restores_sources_and_removes_merged_row`、`test_uncombine_never_approved_row_still_works_after_edit`、`test_uncombine_refused_for_row_that_was_ever_approved`、`test_uncombine_rejects_plain_capture`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_11_trashed_merged_row_is_404_and_the_answer_names_the_page`）
- 状態：実装済み
- 備考：すでに Shelf に同期した結合引用の取り消しは、この要件の対象外。一度承認された結合行の解除は REV-57 で拒否する（「未解決の判断」の 2、解決）。

### REV-12 検索結果の結合引用（Shelf 互換のページ項目）
- 受け入れ条件：
  - `GET /api/search` は、結合元として隠れた引用を返さない。結合行は 1 件として返す。
  - 結合行の結果では、`pageLabel` に開始ページだけの整数文字列（例：`12`）が入り、`pageLabelDisplay` に `12–13`、`pageStart` に 12、`pageEnd` に 13 が入る。
  - 結合されていない引用の結果には `pageLabelDisplay`・`pageStart`・`pageEnd` が付かず、`pageLabel` は保存された値のまま。
  - 範囲として読めない `page_label` の結合行には、これらの追加項目は付かない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`search_quotes`、`_shelf_page_fields`、`merged_into_id`）、`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`parse_page_range`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_approved_merged_quote_search_output_for_shelf`、`test_combine_result_hides_sources_and_exposes_merged_row`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_12_unreadable_range_label_gets_no_page_fields`）
- 状態：実装済み
- 備考：Desktop の Shelf 橋渡しは正の整数の `pageLabel` だけを受け付けるため、開始ページだけを `pageLabel` に入れている。範囲の終わりは Shelf に届かない（「未解決の判断」の 1）。

### REV-13 結合の画面（候補の帯・確認ダイアログ・結合した引用の表示）
- 受け入れ条件：
  - 候補が 1 件以上あるとき、受信箱に「結合候補」の節が出て、件数と、グループごとの書名・ページ範囲・引用の冒頭が並ぶ。候補が 0 件のとき、節は隠れる。
  - 「結合する…」を押すと、確認ダイアログ「引用を結合しますか？」が出て、フォーカスは「キャンセル」に置かれる。ダイアログを開いた時点の ID だけが送られる。
  - 結合中は、ダイアログを閉じられない。成功するとダイアログが閉じ、候補を再取得する。入力の誤り（422）以外のエラーでは、再送できない状態になる。
  - 結合された引用の確認画面に「結合した引用」の説明と「結合を解除」のボタンが出る。承認済みのときは、一度承認されたため Shelf に残っている可能性があり解除できない旨の説明が出て、ボタンは無効になる。一度承認されたあとで承認が外れた行では、「結合を解除」のボタンが無効になり、Shelf に残っている可能性があるため解除できない旨の説明が出る（REV-57）。
  - 解除の前に未保存の入力があるとき、破棄の確認が出る。
  - 画面に埋め込む文字列（書名・本文）はエスケープされる。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`INDEX_HTML`、`combineDialog`、`loadCombineCandidates`、`renderCombineCandidates`、`openCombineDialog`、`closeCombineDialog`、`confirmCombine`、`combinedPanel`、`uncombineCurrent`、`friendlyError`）
- テスト：`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_13_candidate_list_dialog_and_combined_notice`）、`sidecars/reviewer/tests/test_combine.py`（`test_ui_has_combine_strings_and_escapes`、`test_ui_combine_submits_ids_captured_at_open_and_blocks_close_while_busy`、`test_ui_disables_uncombine_for_rows_approved_once`）。NOT VERIFIED：ブラウザー上のクリック、実際の焦点移動、結合中に Esc で閉じられないこと、成功後の候補の再取得。受信箱で結合と解除を操作して見る
- 状態：実装済み

### REV-14 段組みの検出（1〜3 段）
- 受け入れ条件：
  - 横書きでは x 方向、縦書きでは y 方向に領域を投影し、幅が `0.04`（ページ幅の 4%）以上の隙間で区切られた領域の集まりを 1 つの段（縦書きでは 段）とする。
  - 段の数は最大 3。4 つ以上に分かれたときは、隙間が小さいところから順に結合して 3 に減らす。
  - 領域が 1 つだけの段は、本文の領域が 7 件以上あるとき（1 件が全体の 15% 未満になるとき）、近いほうの段にまとめる。ページ番号のような孤立した領域が段をつくらない。
  - 本文の領域が 4 件未満（全体で 4 件未満を含む）のときは 1 段とする。
  - 横書きの 2 段は左の段を先に、縦書きの 2 段は上の段を先に読む。段の中は、横書きは上から下、縦書きは右から左。
  - 入力の並び順が変わっても、結果は同じ。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/columns.py`（`MIN_GAP`、`SPAN_RATIO`、`MIN_REGIONS`、`MIN_SHARE`、`MAX_COLUMNS`、`_groups`、`order_regions`、`detect_columns`）
- テスト：`sidecars/reviewer/tests/test_columns.py`（`test_two_column_horizontal_reads_left_column_first`、`test_three_column_horizontal`、`test_two_dan_vertical_reads_upper_dan_right_to_left_then_lower`、`test_tiny_gap_is_single_column`、`test_lone_outlier_does_not_make_a_column`、`test_outlier_page_number_does_not_merge_real_columns`、`test_empty_and_single_region`、`test_input_permutation_is_deterministic`、`test_gap_threshold_margins`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_14_four_groups_become_three_and_three_regions_stay_one_column`）
- 状態：実装済み

### REV-15 ページ幅の 70% 以上の領域は段をつくらない
- 受け入れ条件：
  - 幅（横書き・縦書きとも x 方向の幅）が `0.70` 以上の領域は、タイトル・ヘッダー・フッターとして段の判定から外す。幅 0.80 の領域は外れ、幅 0.60 の領域は本文として扱われ、隙間をまたいで 1 段にする。
  - 外した領域は、本文の上下の中央より上にあるものを先頭に、下にあるものを末尾に、読み順で置く。
  - 領域に座標が欠けているなど、読み取れないときは、従来どおりの並びに戻り 1 段になる。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/columns.py`（`SPAN_RATIO`、`order_regions`）
- テスト：`sidecars/reviewer/tests/test_columns.py`（`test_spanning_title_first_and_footer_last`、`test_spanning_width_threshold_margins`、`test_vertical_spanning_head_and_tail`、`test_column_kind_regions_mixed_in`、`test_missing_field_falls_back_to_old_order`）
- 状態：実装済み

### REV-16 1 段のときは従来と同じ読み順
- 受け入れ条件：
  - 1 段と判定されたページの読み順は、段組み機能の追加前の順序と同じ（横書きは上端、次に左端の昇順。縦書きは右端の降順、次に上端の昇順）。
  - 領域をランダムに置いた 1 段のページでも、従来の順序と一致する。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/columns.py`（`_line_order`、`order_regions`）、`sidecars/reviewer/src/marginalia_reviewer/candidates.py`（`_ordered`、`ocr_columns`、`ocr_transcription`）
- テスト：`sidecars/reviewer/tests/test_columns.py`（`test_single_column_pages_match_old_order`、`test_random_single_column_layouts_match_old_order`、`test_single_column_horizontal_is_plain_top_to_bottom`、`test_vertical_full_height_lines_stay_single_dan`）
- 状態：実装済み

### REV-17 段組みの表示
- 受け入れ条件：
  - ページ全体の OCR 結果が 2 段以上のとき、確認画面に「段組み：N段を自動判定」が出る。
  - 引用ごとの OCR の結果が 2 段以上のとき、「選択範囲の段組み：N段を自動判定」が出る。
  - ページ JSON の `page_ocr_columns` と、各引用の `candidates.columns` に検出した段数が入る（文字がある領域だけで数える）。
  - 向きが不明なとき、段数は 1。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/candidates.py`（`ocr_columns`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`get_page`、`page_ocr_columns`）、`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`reviewForm`）
- テスト：`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_17_page_json_counts_columns_of_regions_with_text`、`test_rev_17_review_screen_shows_the_column_count_from_two`）
- 状態：実装済み

### REV-18 向きの手動指定は段組みの自動判定より優先する
- 受け入れ条件：
  - ページの向きの手動指定（`ocr_orientation_override`）が `VERTICAL` か `HORIZONTAL` のとき、段組みの検出と読み順は、その向きで行う。`AUTO` のときは、本の向き、なければ OCR 領域からの自動判定の順に決める。
  - `PUT /api/pages/{page_id}/ocr-orientation` で向きを変えると、本文候補は新しい向きの読み順で作り直される。OCR が終わっていないページでは 409 を返す。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/candidates.py`（`resolve_ocr_orientation`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`update_ocr_orientation_override`、`get_page`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`update_ocr_orientation`）
- テスト：`sidecars/reviewer/tests/test_candidates.py`（`test_ocr_orientation_auto_detects_columns_and_does_not_default_unknown_to_horizontal`）、`sidecars/reviewer/tests/test_magicap.py`（`test_capture_orientation_override_is_stored_and_replaces_auto_detection`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_18_changing_orientation_rebuilds_the_candidates`）
- 状態：実装済み
- 備考：`FAILED` のページへの向きの変更は 409 にならない（findings.md）。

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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/trash.py`（`TRASH_KINDS`、`MSG_NOT_FOUND`、`MSG_RUNNING`、`live_annotation_sql`、`live_page_sql`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`soft_delete`、`_resync_page_status`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`delete_annotation`、`delete_page`、`delete_import`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_quote_soft_delete_hides_it_everywhere_and_restore_brings_it_back`、`test_deleting_a_pending_capture_resyncs_the_page_status`、`test_page_delete_cascades_and_restore_does_not_resurrect_individually_deleted_quotes`、`test_running_page_cannot_be_deleted`、`test_import_delete_hides_all_children_and_restore_keeps_individual_marks`、`test_trash_endpoints_require_csrf`、`test_actions_on_trashed_pages_and_quotes_return_404`、`test_source_file_of_a_trashed_approved_capture_is_not_served`、`test_trashed_import_keeps_blocking_a_duplicate_import_until_purged`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_19_soft_delete_keeps_rows_and_files_and_explains_a_running_page`）
- 状態：実装済み

### REV-20 ごみ箱の一覧と元に戻す
- 受け入れ条件：
  - `GET /api/trash` は、自分で削除の印を持つ項目のうち、親がごみ箱に入っていないものを、新しい順に返す。各項目に種別・ID・削除時刻・件数（`counts`）が入り、引用は本文の先頭 200 文字まで。
  - `POST /api/trash/{kind}/{id}/restore` は、その項目の削除の印だけを外し、`restored: true` を返す。引用を戻したときは、ページの状態を再計算する。
  - ごみ箱にない項目は 409「この項目はゴミ箱にありません」。親（ページ・取り込み）がごみ箱にある引用・ページは 409「このページまたは取り込みがゴミ箱にあります。先にそちらを元に戻してください」。存在しない項目は 404。`kind` が `annotation`・`page`・`import` 以外のとき 404。
  - 編集で承認の印が外れた引用を戻しても、ページは自動では承認済みにならない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`list_trash`、`_trashed_row`、`_require_live_parent`、`restore_trash`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`trash`、`restore_trash`、`trash_kind_or_404`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_quote_soft_delete_hides_it_everywhere_and_restore_brings_it_back`、`test_page_delete_cascades_and_restore_does_not_resurrect_individually_deleted_quotes`、`test_import_delete_hides_all_children_and_restore_keeps_individual_marks`、`test_trashed_approved_quote_blocks_rotation_and_page_edits_clear_its_review_stamp`、`test_purge_is_only_possible_from_the_trash`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_20_trash_list_is_newest_first_and_refusals_say_why`）
- 状態：実装済み
- 備考：一覧の並び・件数・引用の 200 文字は `test_rev_20_trash_list_is_newest_first_and_refusals_say_why` で固定した。

### REV-21 完全削除はゴミ箱の中の項目だけ
- 受け入れ条件：
  - `DELETE /api/trash/{kind}/{id}` は、すでにごみ箱にある項目だけを完全に削除する。ごみ箱にない項目は 409「ゴミ箱にない項目は完全に削除できません」。親がごみ箱にある項目の完全削除も、同じ 409。
  - 成功すると、`purged: true`、`counts`、`filesRemoved`、`filesFailed` を返す。絶対パスは返さない。
  - 引用の完全削除では、ページの画像を消さない。ページの完全削除では、そのページの画像（回転した複製と元画像）を消す。取り込みの完全削除では、その取り込みのフォルダごと消す。
  - 行の削除を確定したあとにファイルを消し、ファイル削除の失敗は記録するだけで、API はエラーにしない（`filesFailed` に数える）。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`purge_trash`、`_remove_page_files`、`_remove_import_dir`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`purge_trash`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_purge_is_only_possible_from_the_trash`、`test_purge_removes_rows_and_files_for_a_page_including_rotated_copies`、`test_purge_import_removes_rows_and_the_extracted_directory`、`test_purge_of_a_quote_keeps_the_page_image`、`test_purge_swallows_file_errors_after_commit`、`test_purge_reports_counts_without_absolute_paths_and_ui_warns_on_failures`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_21_item_under_a_trashed_parent_cannot_be_purged`）
- 状態：実装済み

### REV-22 承認済みの引用を含む削除は確認が要る
- 受け入れ条件：
  - 承認済みの引用を 1 件でも含む引用・ページ・取り込みの削除は、`confirmApproved: true`（本文）または `?confirmApproved=true`（クエリ）がないと 409「承認済みの引用を含みます。削除するには確認が必要です。すでにShelfへ同期した内容は、ここで削除してもShelfからは消えません」を返し、何も変えない。
  - 確認つきで削除に成功し、承認済みの引用を含むときは、レスポンスの `shelfNotice` に「すでにShelfへ同期した内容はShelfから削除されません。」が入る。含まないときは `null`。
  - 承認済みかどうかは、検索と同じ判定（引用はその引用の状態、選択範囲を持たない旧データはページの状態）で決める。
  - ページの JSON の `import_counts`（`pages`・`annotations`・`approvedAnnotations`）で、削除の前に承認済みの件数を取得でき、画面が事前に警告できる。
  - ごみ箱にある承認済みの引用は、承認できない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/trash.py`（`MSG_APPROVED_CONFIRM`、`MSG_SHELF_NOTICE`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_approved`、`_scope_counts`、`soft_delete`、`approve_capture`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`DeleteRequest`、`soft_delete`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_approved_quote_needs_explicit_flag_and_warns_about_the_shelf`、`test_page_with_approved_quote_needs_the_flag`、`test_import_with_approved_quote_needs_the_flag`、`test_import_counts_include_approved_so_the_ui_can_warn_up_front`、`test_a_trashed_quote_cannot_be_approved`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_22_page_level_approval_of_old_data_needs_the_flag_and_messages_are_exact`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/trash.py`（`MSG_MERGE_SOURCE`、`MSG_MERGE_INVOLVED`、`MSG_MERGE_SOURCE_PURGE`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_merge_involved`、`soft_delete`、`purge_trash`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_merge_sources_and_containing_pages_cannot_be_deleted`、`test_deleting_a_merged_row_restores_nothing_and_purge_releases_the_sources`、`test_a_merge_source_cannot_be_purged`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_23_pages_and_imports_with_a_merge_cannot_be_purged`）
- 状態：実装済み

### REV-24 完全削除は自分の取り込みフォルダの中のファイルだけを消す
- 受け入れ条件：
  - ファイルを消すのは、`<imports>/<取り込み ID>` の直下にあるフォルダ（解決後の名前と親が一致し、シンボリックリンク・ジャンクションでない）の中にあるファイルだけ。
  - 取り込みフォルダの外にある画像パス、シンボリックリンク、取り込みフォルダのパスが規則に合わないものは、削除せず記録だけ残す。
  - 大文字小文字だけが違うパスも、同じフォルダとして扱う（Windows）。
  - ログとレスポンスには、ファイル名だけを使い、絶対パスを出さない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_resolve`、`_valid_import_root`、`_remove_page_files`、`_remove_import_dir`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_purge_never_deletes_files_outside_the_import_directory`、`test_purge_refuses_a_symlinked_page_file`、`test_purge_refuses_a_symlinked_or_junction_import_root`、`test_purge_handles_paths_that_differ_only_in_case`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_24_refused_file_is_logged_by_name_only`、`test_rev_24_failed_removal_is_logged_without_the_absolute_path`）。NOT VERIFIED：シンボリックリンクのファイルを消さないこと（この PC ではリンクを作れず、`test_purge_refuses_a_symlinked_page_file` はスキップされる。リンクを作れる権限で実行する）。NOT VERIFIED：ログに絶対パスを出さないことは満たしていない（ファイルの削除に失敗したとき。対応するテスト `test_rev_24_failed_removal_is_logged_without_the_absolute_path` が失敗。findings に記載）
- 状態：実装済み
- 備考：シンボリックリンク・ジャンクションの試験は、実行環境で作れる場合だけ有効（作れないときはスキップする）。

### REV-25 他から参照されているファイルは残す
- 受け入れ条件：
  - ページの完全削除でも、次のファイルは削除しない：マニフェストが正本として宣言したファイル（`source.files[].path`）、他のページが画像または元画像として参照しているファイル。
  - 他のページの元画像は、そのページの完全削除では消えず、そのページ自身の画像だけが消える。
  - 取り込みの完全削除は、その取り込みのフォルダ全体を消す（他の取り込みのフォルダには触れない）。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_declared_source_paths`、`purge_trash`、`_remove_import_dir`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_purging_a_page_never_removes_a_declared_source_file`、`test_purging_a_page_keeps_files_that_other_pages_still_reference`、`test_purge_of_a_page_keeps_the_unrotated_original_of_other_pages_and_removes_its_own`、`test_purging_a_page_keeps_a_file_that_another_page_references_as_its_original`、`test_purge_import_removes_rows_and_the_extracted_directory`）
- 状態：実装済み

### REV-26 起動時の孤児フォルダの整理は移動だけで、削除しない
- 受け入れ条件：
  - 起動時に、取り込みの ID 形式の名前のフォルダのうち、`imports` の行が無いものを `<imports>/.orphaned/<名前>` に移す（同名があれば `.1`、`.2` と番号を付ける）。何も削除しない。
  - 次のものは移さない：24 時間以内に更新されたフォルダ（またはその直下の子）、シンボリックリンク・ジャンクション、ファイル、ID 形式でない名前、`imports` が空なのに ID 形式のフォルダがあるとき（全部）。
  - 移した件数をログに残す。移動に失敗しても起動は止まらない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`sweep_orphan_imports`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`create_app`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_sweep_never_touches_young_orphans`、`test_sweep_moves_old_orphans_into_dot_orphaned_and_never_deletes`、`test_sweep_does_nothing_when_the_imports_table_is_empty`、`test_sweep_skips_files_odd_names_symlinks_and_junctions`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_26_a_failed_move_does_not_stop_startup`）。NOT VERIFIED：移した件数をログに残すこと（今のコードはフォルダーごとに 1 行を残し、件数は出さない。findings に記録）
- 状態：実装済み
- 備考：`.orphaned` を空にする機能は無い（人または将来の機能が決める）。

### REV-27 ごみ箱の画面
- 受け入れ条件：
  - ナビゲーションに「ゴミ箱」があり、開くと削除した項目（引用・ページ・取り込み）の一覧、件数の概要、項目ごとの「元に戻す」と「完全に削除」が出る。
  - 引用・ページ・取り込みの削除の入口として「この引用を削除」「このページを削除」「この取り込みごと削除」があり、「ゴミ箱へ移動」の確認ダイアログ（取り消しにフォーカス）を経る。承認済みを含むときは、Shelf に同期した内容が消えない旨を示し、`confirmApproved` つきで送る。
  - 完全に削除するダイアログは、「この操作は元に戻せません。」を示す。ファイル削除の失敗があったとき（`filesFailed` が 1 以上）は、その旨を表示する。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`INDEX_HTML`、`deleteMenu`、`openDeleteDialog`、`confirmDelete`、`renderTrash`、`trashCountText`、`openPurgeDialog`、`confirmPurge`、`showView`）
- テスト：`sidecars/reviewer/tests/test_trash.py`（`test_ui_has_delete_trash_and_purge_surfaces`、`test_inline_script_is_syntactically_valid`、`test_purge_reports_counts_without_absolute_paths_and_ui_warns_on_failures`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_27_trash_list_delete_dialogs_and_purge_warning`）。NOT VERIFIED：実ブラウザーでのダイアログの開閉とフォーカス（画面を開いて削除・完全削除する）
- 状態：実装済み
- 備考：ダイアログと一覧の関数は node と代用の画面で実行して確かめている。実ブラウザーでは確かめていない。

### REV-28 書名の自動取得は、ボタンを押したときだけ行う
- 受け入れ条件：
  - アプリの起動、一覧の表示、ページの表示では、書名のための通信をしない（通信する関数が呼ばれない）。
  - 通信するのは、`POST /api/books/{isbn13}/title/lookup` だけ。画面では、「書名を取得」または「すべての書名を取得」のボタンを人が押したときだけ呼ぶ（ボタンの説明に「ボタンを押したときだけ通信します」と出る）。
  - 既定の設定のまま起動しても、ネットワークは使われない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/bookinfo.py`（`lookup_title`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`lookup_book_title`）、`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`lookupTitle`、`runTitleLookup`、`lookupAllTitles`）
- テスト：`sidecars/reviewer/tests/test_bookinfo.py`（`test_app_start_and_listing_never_use_the_network`、`test_default_settings_never_touch_the_network`、`test_ui_has_title_lookup_surfaces`、`test_ui_round2_behaviors_present`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_28_only_the_two_buttons_call_the_lookup`）。NOT VERIFIED：実ブラウザーでボタンを押す操作（呼び出し元は画面のソースの検査）
- 状態：実装済み
- 備考：`bookinfo.py` の取得関数（`default_fetcher`）は `app.state.book_title_fetcher` として差し替えられる（テスト用）。

### REV-29 通信先は国立国会図書館サーチに固定し、送るのは検証済みの ISBN-13 だけ
- 受け入れ条件：
  - 要求の URL は `https://ndlsearch.ndl.go.jp/api/opensearch?isbn=<13 桁>&cnt=1` の形で、ホストが `ndlsearch.ndl.go.jp` 以外、または `https` 以外の URL は、取得せずに「想定外のホスト」として失敗する。
  - URL に入る値は、13 桁の数字でチェックディジットが合う ISBN-13 だけ。それ以外は URL を作らない（API は 404）。
  - リダイレクトは辿らず、失敗として扱う。タイムアウトは 5 秒。システムのプロキシ設定は使う。
  - 書名・本文・著者名・パスは送らない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/bookinfo.py`（`NDL_OPENSEARCH_URL`、`NDL_HOST`、`LOOKUP_TIMEOUT_SECONDS`、`valid_isbn13`、`build_lookup_url`、`_NoRedirect`、`default_fetcher`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`book_title_state_or_404`）
- テスト：`sidecars/reviewer/tests/test_bookinfo.py`（`test_lookup_url_only_carries_validated_isbn`、`test_default_fetcher_refuses_other_hosts`、`test_default_fetcher_success_and_user_agent`、`test_default_fetcher_redirect_maps_to_503_and_closes`、`test_unknown_and_invalid_isbn_404`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_29_redirects_are_not_followed_and_the_proxy_is_left_alone`）。NOT VERIFIED：システムのプロキシを通る実際の通信と、実サーバーの応答（プロキシを設定した PC で「書名を取得」を押す）
- 状態：実装済み

### REV-30 応答の XML は安全に読み、書名は整形して 200 文字までにする
- 受け入れ条件：
  - 応答が 512 KiB を超えるときは失敗として扱う。
  - DTD・エンティティ宣言を含む XML（UTF-16 など別のエンコーディングで隠したものも含む）は拒否する。XML として壊れているものも拒否する。
  - 先頭の `item` の `title` を書名にする。項目が無いときは「見つからない」として扱う。
  - 書名は、連続する空白を 1 つの半角空白にまとめ、前後を削り、200 文字で切る。制御文字・書式文字・サロゲート・私用領域の文字（Unicode カテゴリ `Cc`・`Cf`・`Cs`・`Co`）を含むときは拒否する。
  - 手入力（`PUT`）でも同じ整形規則を使う。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/bookinfo.py`（`MAX_RESPONSE_BYTES`、`MAX_TITLE_LENGTH`、`clean_title`、`_reject_dtd`、`parse_title`）
- テスト：`sidecars/reviewer/tests/test_bookinfo.py`（`test_parse_valid_rss_and_whitespace_collapse`、`test_parse_no_items_returns_none`、`test_parse_rejects_dtd_and_entities`、`test_parse_rejects_huge_payload_and_malformed`、`test_parse_rejects_control_characters_and_truncates`、`test_parse_rejects_dtd_in_any_encoding`、`test_dtd_check_is_structural_not_byte_matching`、`test_parse_rejects_format_characters`、`test_put_rejects_format_and_control_characters`、`test_clean_title_is_shared`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_30_first_item_wins_and_private_use_characters_are_refused`）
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
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/app.py`（`BookTitleUpdate`、`lookup_book_title`、`put_book_title`、`book_title_state_or_404`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`book_title_state`、`set_book_title`）
- テスト：`sidecars/reviewer/tests/test_bookinfo.py`（`test_lookup_fills_all_pages_of_the_isbn`、`test_manual_title_wins_over_lookup`、`test_lookup_can_rerun_over_manifest_title`、`test_put_validation`、`test_put_rejects_format_and_control_characters`、`test_csrf_required`、`test_unknown_and_invalid_isbn_404`、`test_trashed_only_book_404`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_31_manual_title_reaches_every_row_and_refusals_say_why`）
- 状態：実装済み

### REV-32 書名の自動取得の失敗は、内部情報を出さない日本語の応答にする
- 受け入れ条件：
  - 接続できない・タイムアウト・HTTP エラー・リダイレクトのとき 503「国立国会図書館サーチに接続できませんでした。書名を入力できます」。
  - 応答が大きすぎる・XML として不正・DTD を含む・書名に使えない文字を含むとき 502「国立国会図書館サーチから書名を読み取れませんでした。書名を入力できます」。
  - 該当の書名が無いとき 404「書名が見つかりませんでした。書名を入力できます」。このとき、表示中の書名は変わらない。
  - どのエラーでも 500 にならず、応答に URL・例外メッセージ・内部のパスを含まない。
  - 「すべての書名を取得」は、途中で接続できないとき、そこで止めて残りの件数を示す。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/app.py`（`lookup_book_title`）、`sidecars/reviewer/src/marginalia_reviewer/bookinfo.py`（`BookInfoNetworkError`、`BookInfoFormatError`、`lookup_title`）、`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`friendlyError`、`lookupAllTitles`）
- テスト：`sidecars/reviewer/tests/test_bookinfo.py`（`test_lookup_wraps_fetcher_failures`、`test_lookup_not_found_is_404_and_label_unchanged`、`test_lookup_failures_never_500_or_leak`、`test_default_fetcher_oversize_maps_to_502`、`test_default_fetcher_errors_map_to_503`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_32_messages_are_fixed`、`test_rev_32_looking_up_all_titles_stops_when_offline_and_says_how_many_are_left`）
- 状態：実装済み

### REV-33 Reviewer の Shelf 書き込み調整は、Shelf 表示と同じルート比較を使う
- 受け入れ条件：
  - `sameShelfRootPath(left, right, platform)` は、Windows ではパスを解決して小文字にそろえて比較する（ドライブ文字・フォルダ名の大文字小文字の違いは同じルートとみなす）。Windows 以外では大文字小文字を区別する。まったく別のルートは、どちらでも別とみなす。
  - Reviewer の承認から Shelf へ書く前の確認（設定済みのルートと、要求されたルートが、有効な Private Shelf のルートと同じか）は、この関数だけを使う。ドライブ文字の大文字小文字が違っても、承認の同期は失敗しない。
  - 有効な Shelf の判定（`ConfiguredPrivateShelf` の登録先との比較）も、同じ関数を使う。
  - 実機確認：NOT VERIFIED
- 関連コード：`apps/desktop/src/configured-private-shelf.ts`（`sameShelfRootPath`）、`apps/desktop/src/main.ts`（`getReviewerShelfWriteCoordination`）
- テスト：`apps/desktop/src/configured-private-shelf.test.ts`。NOT VERIFIED：実 Electron で、ドライブ文字の大文字小文字が違うルートの承認を同期すること（書き込み前の確認は、ソースの検査だけ）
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
- 関連コード：`apps/desktop/src/reviewer-approval-materializer.ts`（`materializeApprovedReviewerRecords`、`describeReviewerApprovalMaterialization`、`describeReviewerApprovalMaterializationFailure`、`SAFE_CODE`、`MAX_LOGGED_PENDING_CODES`）、`apps/desktop/src/main.ts`（`handleReviewerCaptureApproved`、`logReviewerApprovalMaterialization`）
- テスト：`apps/desktop/src/reviewer-approval-materializer.test.ts`。NOT VERIFIED：実機でのログの出力と、ログの失敗が承認を失敗させないこと（メインプロセスの処理。Desktop で承認してログを見る）
- 状態：実装済み
- 備考：ログ出力そのもの（`console[entry.level]`）と、IPC から呼ぶ経路は、実機で確認していない。

### REV-35 Private Shelf の登録状態を、読み取りだけで返す
- 受け入れ条件：
  - `ConfiguredPrivateShelf.getPrivateShelfStatus(owner)` は、`state`（`configured`／`unconfigured`／`unavailable`／`identity-problem`）、Shelf の名前（`library.json` の `name`）、登録されている場所（`private_shelf.registry` の値そのまま）、Desktop が実際に開いている場所、両者が同じフォルダーかどうか（`matches`）を返す。パスの比較は `sameShelfRootPath`（REV-33）を使う。
  - `shelf_location.yml` の `private_shelf.registry` が null のとき `unconfigured`。設定ファイルを読めないとき、登録先のフォルダーが無いとき、`library.json` が正しくないときは `unavailable`。フォルダーに型が `shelf` の識別マーカー（`.magi`）が無い・競合するときは `identity-problem`。
  - Desktop がまだ Shelf を開いていないとき、`matches` と `activeRoot` は含まれない（「一致しない」とは扱わない）。
  - この読み取りは、Shelf を開かず、所有者の読み込み済みの内容を変えず、Shelf のフォルダー・`shelf_location.yml`・マーカーを作らず、書き換えない（実行の前後でフォルダーのファイルの内容と更新時刻が同じ）。
  - 返す値は、状態・名前・登録されている場所・開いている場所・一致の有無だけ。秘密の値を含まない。場所は画面に見せるためだけの値で、保存しない。名前と場所を人に見せるときの整形は REV-36・REV-38 に従う。
  - 実機確認：NOT VERIFIED
- 関連コード：`apps/desktop/src/configured-private-shelf.ts`（`getPrivateShelfStatus`、`PrivateShelfStatusProbes`、`sameShelfRootPath`）、`apps/desktop/src/private-shelf-status.ts`（`PRIVATE_SHELF_STATES`）
- テスト：`apps/desktop/src/private-shelf-status.test.ts`
- 状態：実装済み

### REV-36 Shelf の登録先の変更は、フォルダー選択・検査・確認・書き込みの順で、メインプロセスだけが行う
- 受け入れ条件：
  - フォルダーのパスは、メインプロセスが開く OS のフォルダー選択ダイアログからだけ得る。IPC・Reviewer の画面・Desktop の画面からはパスを受け取らない。
  - 選んだフォルダーを、書き込まずに検査する。実在するフォルダーで、型が `shelf` の識別マーカーが 1 つに決まり、`library.json` が正しいときだけ進む。そうでないとき、日本語のエラーを出し、登録先を変えない。マーカーや `library.json` の作成・修復はしない。
  - 検査に通ったあと、現在の Shelf（名前・状態・場所）と変更後の Shelf（名前・フォルダー）を示す確認ダイアログを出す。ボタンは「変更する」「キャンセル」で、初期の選択は「キャンセル」。「キャンセル」を選ぶ・ダイアログを閉じる・フォルダー選択を取り消すと、何も変わらない。
  - 確認ダイアログと完了の通知に出す名前・場所は、すべて 1 つの整形関数（`sanitizeDisplayName`・`sanitizeDisplayPath`）を通す。制御文字（Cc）・書式文字（Cf。U+202E などの双方向制御を含む）・U+2028/2029 を取り除き、改行や連続する空白は 1 つの空白にまとめる。名前は 80 文字、場所は 120 文字までで、超えたぶんは省略記号「…」にする（名前は先頭を、場所は末尾を残す）。整形のあと空になる名前は「（名前なし）」と示す。改行を含む名前でも、ダイアログの行は決まった 7 行のままで、「変更後:」などの偽の行は作れない。
  - 登録されている Shelf をもう一度選び、Desktop が別の Shelf を開いていると分かっている（`matches` が false）とき以外は（まだ開いていないときも）、「すでにこの Shelf が登録されています。」と伝え、変更しない（`unchanged`）。`matches` が false のときは、不一致を直すため、通常の確認に進む。
  - 確認で「変更する」を選んだあと、書き込みの直前に、選んだフォルダーをもう一度検査する。正規化したフォルダー・マーカー ID・Shelf の名前が確認したものと同じでなければ、何も書かず、「選んだフォルダーが、確認している間に変わりました。」を示す（`changed-during-confirm`）。
  - 確認が済んだときだけ、`ConfiguredPrivateShelf.configureAndOpen` が Shelf を開いたうえで `private_shelf.registry` を書く。開いた Shelf の正規化したフォルダー（とマーカー ID）が確認したものと違うときは、変更前の登録先を書き戻し（できる範囲で）、読み込み済みの内容を登録先に合わせ直し、失敗として扱う（変更の通知は出さない）。`configureAndOpen` が失敗したときも、登録先を変えない旨を伝え、読み込み済みの内容を登録先に合わせ直す。
  - メッセージボックスの表示が失敗（reject）しても、すでに決まった結果は変わらない。書き込みが成功したあとに完了の通知が失敗しても `{ changed: true, outcome: "changed" }` を返す。エラー・変更なしの通知とログの失敗も、結果に影響しない。
  - 実行中にもう一度呼ぶと、何も開かずに `busy` を返す。例外のあとも実行中の印が残らない。
  - 結果は `{ changed, outcome, status }`（`outcome`：`changed`／`unchanged`／`cancelled`／`declined`／`invalid-folder`／`failed`／`changed-during-confirm`／`busy`／`unavailable`）。ログは `MAGINALIA_SHELF_CHANGE {"outcome":…}` で、結果の種類だけを出し、パスを含まない。
  - 変更に成功したとき、完了の通知「Shelf を「<名前>」に変更しました。」を出す。変更しただけでは、承認済みの引用は新しい Shelf へ書かれない（変更の直後に Shelf の更新を自動で実行しない）。Desktop の「Shelfを更新」（`maginalia.shelf.refresh`）は、Reviewer の承認済みの引用をすべて走査し、新しい Shelf に無いものを書く。旧い Shelf の内容は変わらない（コードを読んで確かめた。実行では確かめていない）。
  - 登録先を変えたあと最初の Reviewer の書き込み（承認の同期）では、保存されている接続の場所が新しい登録先と違うため、書き込み先の確認（`reviewer-shelf-write-binding` の再確認）が出る（コードを読んで確かめた。実行では確かめていない）。この確認ダイアログの文面を日本語にした（文面だけの変更で、検証の意味は変えない。Shelf の名前は上の整形関数を通す）。
  - 実機確認：NOT VERIFIED
- 関連コード：`apps/desktop/src/private-shelf-change.ts`（`createPrivateShelfChanger`、`inspectPrivateShelfCandidate`、`privateShelfChangeConfirmationText`、`sameConfirmedShelf`、`openedConfirmedShelf`、`displayNameOrPlaceholder`）、`apps/desktop/src/private-shelf-status.ts`（`sanitizeDisplayName`、`sanitizeDisplayPath`、`PRIVATE_SHELF_CHANGE_OUTCOMES`）、`apps/desktop/src/main.ts`（`changePrivateShelf`、`showPrivateShelfSettingsDialog`）
- テスト：`apps/desktop/src/private-shelf-change.test.ts`、`apps/desktop/src/private-shelf-status.test.ts`、`apps/desktop/src/private-shelf-settings-ipc.test.ts`。NOT VERIFIED：実機のフォルダー選択と確認ダイアログの操作（Desktop で Shelf を変更する）
- 状態：実装済み
- 備考：Shelf の更新（承認済みの引用の再同期）を変更の直後に自動で実行するかは決めていない。いまは、利用者が「Shelfを更新」を押す。型付きマーカーが無い古い Shelf は、この操作で選べない（Reviewer の書き込みにも型付きマーカーが要るため）。登録先がもともと未設定のときは、開いた Shelf が違っていても書き戻す前の値が無いため、登録先は書き戻せない（確認した Shelf と異なる場所が登録される可能性が、ごくまれに残る）。

### REV-37 Desktop のコマンド `maginalia.shelf.changePrivateShelf`
- 受け入れ条件：
  - Command Registry に `maginalia.shelf.changePrivateShelf`（カテゴリ「Shelf」、題名「Shelf の登録先を変更…」）が公開コマンドとして登録され、コマンドパレットに出る。実行は、`window.maginalia.changePrivateShelf()` を引数なしで 1 回呼ぶ。
  - preload の `changePrivateShelf` は引数を取らず、IPC チャンネル `maginalia:change-private-shelf` を引数なしで呼び、結果を許可リストで複製して返す（余計な項目・不正な値は捨て、不正な応答は `{ kind: "error", code: "unavailable" }`）。
  - メインプロセスは、呼び出し元が生きている Desktop のメインウィンドウでないとき `forbidden`、引数があるとき `invalid-request` を返し、何も実行しない。実行するのは REV-36 と同じ関数。
  - 変更に成功すると、メインプロセスが Desktop の画面へ `maginalia:private-shelf-changed` を送り、Desktop は Shelf の表示を再読み込みする（どの画面から変更しても同じ）。preload の `onPrivateShelfChanged` は、値が `"changed"` のときだけコールバックを呼ぶ。
  - 変更に成功したとき、Shelf の通知欄に「Shelf の登録先を変更しました。」を示す（直前の通知を消してから出すので、同じ文面でも繰り返し読み上げられる）。取り消し・確認の拒否・変更なし・フォルダー不正では、Desktop の画面に何も出さない（ネイティブのダイアログが説明する）。失敗・実行中・IPC エラーのときは、短い日本語（「Shelf の登録先を変更できませんでした。」など）を出す。
  - アプリケーションメニューには、この操作の項目を追加しない（Shelf に近い既存の項目が無いため）。
  - 実機確認：NOT VERIFIED
- 関連コード：`apps/desktop/src/renderer/private-shelf-commands.ts`（`CHANGE_PRIVATE_SHELF_COMMAND_ID`、`registerPrivateShelfCommands`）、`apps/desktop/src/renderer/main.ts`（`clearShelfRefreshFeedback`）、`apps/desktop/src/preload-api.ts`（`changePrivateShelf`、`onPrivateShelfChanged`）、`apps/desktop/src/private-shelf-settings-ipc.ts`（`createRendererPrivateShelfHandlers`）、`apps/desktop/src/main.ts`（`rendererPrivateShelfHandlers`、`registerMarkdownIpc`）
- テスト：`apps/desktop/src/renderer/private-shelf-commands.test.ts`、`apps/desktop/src/preload-api.test.ts`、`apps/desktop/src/private-shelf-settings-ipc.test.ts`、`apps/desktop/src/renderer/shelf-refresh-feedback.test.ts`。NOT VERIFIED：実機で、コマンドパレットから実行し、変更後に Desktop の Shelf の表示が再読み込みされること
- 状態：実装済み

### REV-38 Reviewer の画面から Shelf の状態を読み、変更を依頼するための橋渡し
- 受け入れ条件：
  - Reviewer の preload は `window.maginaliaReviewer.getShelfStatus()` と `requestShelfChange()` を公開する。どちらも引数を取らず、呼び出し側が渡した引数を IPC に送らない。メインプロセスのチャンネルは `maginalia:reviewer-get-shelf-status`・`maginalia:reviewer-request-shelf-change`。
  - `requestShelfChange()` は、ユーザー操作（クリックなど）の直後でないとき（`navigator.userActivation.isActive` が false）、メインプロセスを呼ばずに `{ kind: "error", code: "forbidden" }` を返す。User Activation API が無い環境では、この確認を行わない（ネイティブの確認ダイアログが残る）。状態の読み取りには、この制限を付けない。
  - メインプロセスは、先に呼び出し元が所有する Reviewer ビューか（`ownsWebContents`）を確かめ、続けて、送信元のフレームがそのビューの最上位のフレーム（`webContents.mainFrame`）であることを確かめる（Electron の `senderFrame`。確認が例外になる・フレームが無いときは拒否）。どちらかが違うとき `forbidden` を返して何も実行しない。そのあと、引数があるとき `invalid-request`、頻度の上限（状態は 1 秒に 10 回、変更の依頼は 10 秒に 5 回）を超えたとき `rate-limited` を返す。変更の依頼は、REV-36 の実行中の印でも二重に実行されない。
  - 画面へ返す応答は、許可リストで複製する（状態・名前・場所・一致・結果の種類だけ。メインプロセスの結果に余計な項目があっても渡らない）。名前と場所は、REV-36 と同じ整形（制御文字・双方向制御文字の除去、空白のまとめ）をしたうえで、名前は 80 文字（先頭を残す）、場所は 260 文字（末尾を残す）に切り詰める。長すぎても落とさず、省略記号「…」で切り詰める。失敗・不正な応答・例外は、パスやメッセージを含まない `{ kind: "error", code }` にする。
  - preload のチャンネル名の文字列は、メインプロセスの定数（`reviewer-view-controller.ts`）と同じ値で、テストで照合する（サンドボックスの preload が共有ファイルを読めないため、文字列と整形の処理を複製している。整形の結果が共有の整形関数と一致することも、テストで照合する）。
  - Reviewer の sidecar には、新しいエンドポイント・保存項目を追加しない。
  - 実機確認：NOT VERIFIED
- 関連コード：`apps/desktop/src/reviewer-preload.ts`（`SHELF_STATES`、`CHANGE_OUTCOMES`、`ERROR_CODES`、`NAME_MAX_CHARS`）、`apps/desktop/src/reviewer-view-controller.ts`（`REVIEWER_SHELF_STATUS_CHANNEL`、`REVIEWER_SHELF_CHANGE_CHANNEL`）、`apps/desktop/src/private-shelf-settings-ipc.ts`（`createReviewerShelfSettingsHandlers`、`createRateLimiter`）、`apps/desktop/src/main.ts`（`reviewerShelfSettingsHandlers`、`registerMarkdownIpc`）
- テスト：`apps/desktop/src/private-shelf-settings-ipc.test.ts`、`apps/desktop/src/reviewer-preload.test.ts`、`sidecars/reviewer/tests/test_shelf_settings_ui.py`（`test_the_sidecar_gets_no_new_shelf_endpoint`）。NOT VERIFIED：実 Electron の Reviewer ビューからの呼び出し
- 状態：実装済み

### REV-39 Reviewer の「Shelf 設定」ダイアログ
- 受け入れ条件：
  - 設定画面に「Shelf の登録先」の欄と、ボタン「Shelf 設定…」がある。押すと `<dialog>`（モーダル）が開き、次の行を読み取り専用で示す：「Shelf の名前」「状態」「登録されている場所」「実際に開いている場所」「一致／不一致」。一致のとき「一致しています」、不一致のとき「一致していません。変更してください」、確認できないとき「まだ確認できません」。
  - 「状態」は、`configured` のとき「利用できます」、`unconfigured` のとき「まだ設定されていません」、`identity-problem` のとき「識別マーカーを確認できません」、`unavailable` のとき「Shelf の設定を確認できません」と示す（`unavailable` は、フォルダーが開けない場合も設定を読めない場合も含むため、理由を言い切らない）。
  - ボタンは「Shelf を変更…」（`requestShelfChange` を呼び、フォルダー選択・確認はネイティブのダイアログで行う）と「閉じる」。「閉じる」が初期のフォーカスで、Esc で閉じ、閉じたあとは開いたボタンへフォーカスが戻る。変更の実行中は、閉じる操作と Esc を無効にする。
  - 画面に出す値（名前・場所）は、すべて `esc()` を通してから HTML に入れる。
  - 橋渡し（`window.maginaliaReviewer.getShelfStatus` と `requestShelfChange`）が無いとき（ふつうのブラウザー・テスト）は、「Desktop から開いたときだけ設定できます」を示し、「Shelf を変更…」を無効にする。
  - 注記「Reviewer で承認済みの引用は、Desktop の「Shelfを更新」で新しい Shelf に反映されます（旧 Shelf の内容は変わりません）。」を示す（根拠：REV-36）。
  - 変更が `failed`・`unavailable`・`changed-during-confirm`・`busy` のとき、ダイアログに短い日本語のエラーを示す。
  - 場所（絶対パス）は、この画面に表示するだけで、`localStorage` などに保存せず、sidecar へも送らない。sidecar に新しい通信・保存項目はない。
  - エラーの文言は `friendlyError('shelfSettings', …)` の 1 か所にあり、内部の情報を含まない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`INDEX_HTML`、`shelfBridge`、`shelfRow`、`renderShelfStatus`、`showShelfError`、`loadShelfStatus`、`changeShelf`、`friendlyError`）
- テスト：`sidecars/reviewer/tests/test_shelf_settings_ui.py`（`test_ui_has_the_shelf_settings_surface`、`test_the_change_goes_only_through_the_argument_less_desktop_bridge`、`test_absolute_paths_are_display_only_and_never_persisted_or_sent`、`test_every_interpolation_in_the_dialog_rows_is_escaped`、`test_the_sidecar_gets_no_new_shelf_endpoint`、`test_inline_script_is_syntactically_valid_with_the_shelf_dialog`、`test_row_builder_escapes_hostile_names_and_paths`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_39_shelf_dialog_states_matches_busy_and_errors`）。NOT VERIFIED：実ブラウザー・実 Electron でのダイアログの開閉、Esc、閉じたあとのフォーカス
- 状態：実装済み
- 備考：画面の挙動（ダイアログの開閉・フォーカス）は、実 Electron でも実ブラウザーでも確かめていない。画面ソースの検査と、行の組み立て・変更の依頼の関数を node で実行した結果が根拠。

### REV-40 schema 1 の取り込みは、出所を導出して Shelf に渡す
- 受け入れ条件：
  - `schema: 1` のパッケージ（`source` と `get` が無く、`book` がある）の引用は、検索結果（`/api/search`）に `sourceKind: "book"`、`getDate`（パッケージの `createdAt` をローカル時刻の日付にし、`YYYYMMDD0000` に整形した値。12 桁）、`provenanceDerived: true` を含む。
  - `createdAt` が無い・解釈できないときは、日付を作らず、3 項目とも付けない（従来どおり Desktop 側で保留になる）。
  - 明示された `source` または `get` があるパッケージ（schema 2・3）は変えない。`provenanceDerived` も付けない。
  - 取得日は、パッケージの作成日時による代用で、本当の取得時刻とは違う。日付はローカル時刻で決める（PO 決定 2026-12-02。タイムゾーン付きの時刻はローカルへ変換し、タイムゾーンのない時刻はローカル時刻として読む）。時刻部分は常に 0000 とする。後から補足する手続きは REV-45 以降。
  - 実機確認：PASS（2026-12-03、ビルド 3ae45e8）
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_derived_get_date`、`_manifest_provenance`）
- テスト：`sidecars/reviewer/tests/test_shelf_payload_compat.py`
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：根拠は handoff 2026-11-29 の「5a」。PO 決定（2026-11-30）：暫定の値でいったん Shelf に入れる。UTC かローカル時刻かは、2026-12-02 の PO 決定でローカル時刻に確定した。`MAGINALIA_IDE/plan` との突き合わせは未実施。Windows では 1970 年より前の aware な `createdAt` は、ローカル時刻への変換に失敗するため日付が派生されない（3 項目とも付かない）。

### REV-41 範囲のページ表記は、開始ページを Shelf に渡し、範囲を別項目に残す
- 受け入れ条件：
  - 結合していない引用の `pageLabel` が範囲（「110–112」「209-210」。区切りは `-` U+2010 から U+2015 の各種ダッシュ（`–` `—` を含む）、`−` `~` `〜` `～` `ー`（長音符。半角の `ｰ` も、NFKC で `ー` になるので同じ扱い）、全角数字可、開始≦終了、各 99999 以下）のとき、検索結果の `pageLabel` は開始ページ（"110"）、`pageLabelDisplay` は保存された表記、`pageStart`・`pageEnd` は数値になる。
  - 範囲でない表記（"12"、"42a"、"14-12"、"1-2-3"、100000 以上など）は変えず、上の 3 項目も付けない。
  - 終了ページは Shelf に届かない（Desktop の契約は整数のページだけ。REV-12 と同じ制約）。
  - 実機確認：PASS（2026-12-03、ビルド 3ae45e8）
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`parse_ordinary_page_range`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`_shelf_page_fields`）
- テスト：`sidecars/reviewer/tests/test_shelf_payload_compat.py`
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：2026-12-02 追記。実際の取り込みに、ページ表記が「110ｰ112」（U+FF70、半角の長音符）のものがあり、区切りとして認識されず、範囲にならずに Desktop で `pending-location` になっていた。区切りに U+2010〜2015 と `ー`（U+30FC。U+FF70 は NFKC で U+30FC になる）を追加した。数字に挟まれていない `ー`（`ーー`、`12ー`、`1ー2ー3`）は範囲にならない。Desktop 側は変更なし（整数のページだけを受ける契約のまま）。

### REV-52 引用ライブラリは、取り込んだすべての引用を一覧し、検索はその一覧を検索語で絞る
- 受け入れ条件：
  - 引用ライブラリを開くと、画面は `/api/search` に `status=ALL`（状態の選択の既定）を明示して送り、本文のある引用を状態にかかわらず一覧する。ゴミ箱にある引用・ページ・取り込みと、結合で隠れた元の引用は出ない（検索と同じ条件）。
  - 検索語・書名・ISBN は、同じ一覧を絞るだけである。どの検索語の結果も、検索語なしの一覧（同じ状態の絞り込み）に含まれる。
  - 「絞り込み」に状態（すべて／確認済み／確認待ち）があり、`ALL`／`APPROVED`／`NEEDS_REVIEW` を送る。
  - `status=ALL` は、本文のある引用を状態にかかわらず返す。`PENDING`／`RUNNING`／`FAILED` の引用（取り込み直後など）は「すべて」にだけ出て、「確認済み」「確認待ち」のどちらにも出ない。`/api/search` の既定（`APPROVED`）にも出ない。
  - 確認済みでない引用には、状態の表示（状態のラベル）と「確認済みになるまで Shelf には出ません。」を付ける。確認済みの引用には付けない。
  - `/api/search` の既定の状態は `APPROVED` のまま変えない（Desktop の呼び出しと Shelf 同期は、確認済みの引用だけを取得する）。
  - 実機確認：PASS（2026-12-03、ビルド 3ae45e8）
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`searchParams`、`renderSearchResults`、`loadLibrary`）、`sidecars/reviewer/src/marginalia_reviewer/db.py`（`search_quotes`）
- テスト：`sidecars/reviewer/tests/test_search.py`（`test_library_lists_every_quote_and_search_is_a_subset_of_it`、`test_library_hides_trashed_and_merged_quotes_like_search`、`test_api_search_default_is_still_approved_only_and_all_is_explicit`、`test_library_all_includes_pending_running_failed_quotes_but_state_filters_do_not`、`test_library_ui_sends_status_and_marks_unapproved_quotes`）。NOT VERIFIED：ライブラリ画面の描画（画面はソースの文字列の検査だけ）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：PO の要望（2026-12-02）「引用ライブラリはすべての引用が一覧できるようにする」による。従来は画面が `status=APPROVED` 固定で、本文はあるが未承認の引用が一覧にも検索にも出なかった。本文が空の引用（文字認識前など）は、一覧に含めない。

### REV-53 架空のテスト用 .magicap を、テストから再利用できる関数で生成する
- 受け入れ条件：
  - `build_all()` は、現行の単一書籍 v3 パッケージ、v3.1 Bundle（4 冊）、同じ本を 2 回取得した v3.1 Bundle（2 冊）、schema 1（`version: 1`）の旧形式パッケージを、実ユーザーデータなしで返す。
  - すべての ISBN-13 は、先頭 12 桁（`978400000` で始まる固定の桁）にチェックディジットを計算して付けたもので、書名・著者・引用は作り話の文字列、URL は `example.org` だけ、画像は小さなダミーの JPEG である。実在の書籍の ISBN と一致しないことの照合は行っていない。
  - v3 は `source` と `get` を明示し、手書き（`Handwritten`）・自費出版（`selfpublish`）・ISBN のない本（`bookwithoutisbn`）・書籍（`book`）の 4 種類を含む。単一 v3 と 4 冊 Bundle の各冊は、複数ページ・複数の引用を持ち、1 ページに 2 つの引用がある本を含む（旧形式の schema 1 と、同じ本を 2 回取得した Bundle は、この条件の対象外）。
  - `python tests/magicap_testdata.py <出力先>` で、同じ内容を `.magicap` ファイルとして書き出せる。
  - 実機確認：なし（自動テストのみ）
- 関連コード：`sidecars/reviewer/tests/magicap_testdata.py`（`build_all`、`write_all`、`isbn13_with_check`、`build_v3_package`、`build_bundle`）
- テスト：`sidecars/reviewer/tests/test_magicap_testdata_import.py`（`test_generated_isbns_have_correct_check_digits`、`test_rev_53_generates_the_four_fictional_datasets_and_the_cli_writes_them`）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：範囲のページ表記（「12–13」「110ｰ112」）は、Capture のパッケージ（`pageNumber` は正の整数）には入らない。レビュー時にページ表記を直す操作でつくるため、テストが `PUT /api/annotations/{id}` で設定する。

### REV-54 複数の本を含む Bundle と複数ページの v3 を、API から取り込んで承認・検索まで通せる
- 受け入れ条件：
  - 4 冊の v3.1 Bundle を `/api/import` に送ると 201 で `bookCount` が 4 になり、取り込み 4・本 4・ページ 8・引用 10 になる。各冊の ISBN-13、書名、種類（`sourceKind`）、取得日（`getDate`）、パッケージ ID、Capture の `bookId`（そのまま）、出版社・年・URL・サークル名・イベント名、原本ファイル（手書きは 2 件、ISBN のない本は 1 件、ほかは無し）が、承認後の `/api/search` で期待どおりに返る。
  - 同じ ISBN と同じ `bookId` で取得日が違う 2 つの子は、2 冊の別の本として取り込まれ、統合されない。
  - 単一書籍の v3（3 ページ・4 引用）は、承認後に引用本文・パッケージ ID・取得日・ISBN・書名・著者・出版社・年が返り、範囲のページ「12–13」「110ｰ112」は `pageLabel` が開始ページ（`12`、`110`）、`pageLabelDisplay` が元の表記、`pageStart`・`pageEnd` が数値になる（REV-41）。
  - schema 1 の旧形式は、引用が空で取り込まれ、本文を入力して承認すると `provenanceDerived` つきで返り、種類は `book`、取得日は 12 桁である（REV-40）。
  - 同じ Bundle を再送すると 409、Bundle の子を単独のパッケージとして送っても 409（`packageId` が既に取り込み済み）で、取り込み・ステージングの状態は変わらない。単独で取り込み済みの `packageId` を含む Bundle は 409 で、その Bundle の子は 1 つも取り込まれない。
  - 4 冊の最後の子だけが壊れている Bundle は 400（「何も取り込まれていません」と該当する子のパスを含む）で、何も取り込まれず、取り込みフォルダーにも何も残らない。その後、壊れていない同じ Bundle は取り込める。
  - 実機確認：なし。承認から Desktop の Shelf 同期（`createReviewerShelfSyncAdapter`）までは、一時スクリプト（コミットしない）で確かめた：検索結果 16 件が Shelf の本 5 冊・注釈 16 件になり（同じ ISBN の 3 つの取り込みは 1 冊に集約）、2 回目の同期は 16 件とも変更なし。範囲のページの終わりは Shelf に届かない（未解決の判断 1 のとおり）。実 Electron の確認は NOT VERIFIED。
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/importer_bundle.py`（`peek_is_bundle_v31`、`BundleV31ValidationError`）、`sidecars/reviewer/src/marginalia_reviewer/importer.py`（`MagicapImporter`）
- テスト：`sidecars/reviewer/tests/test_magicap_testdata_import.py`（`test_single_v3_with_range_pages_imports_reviews_and_searches`、`test_four_book_bundle_keeps_every_book_page_and_quote_apart`、`test_same_book_acquired_twice_stays_two_separate_books`、`test_schema1_package_is_imported_with_derived_provenance_for_comparison`、`test_replays_and_cross_path_duplicates_are_rejected_without_changes`、`test_a_broken_last_child_or_truncated_bundle_imports_nothing`）
- 状態：検証済み（最終チェック 2026-12-04（Opus 判定、HEAD da9e4ed）。条件 C2 は、PO が実 Collector 出力の .magicap を da9e4ed のビルドで取り込み、2026-12-04 に PASS）
- 備考：PO の依頼（2026-12-02）による。Bundle 取り込みは暫定（`docs/magicap-bundle-contract-v3.1.md`）のままである。

### REV-55 ZIP として読めない・途中で切れた取り込みファイルは、400 と日本語の応答で断る
- 受け入れ条件：
  - `.magicap`／`.magicap.zip` の名前で、ZIP の終端が無い（途中で切れた）ファイルや、ZIP ではないファイルを `/api/import` に送ると、500 ではなく 400 を返し、本文に「何も取り込まれていません」を含む。
  - 取り込み・ステージングの状態は変わらない。
  - 実機確認：なし（自動テストのみ）
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/app.py`（`import_bundle`）
- テスト：`sidecars/reviewer/tests/test_magicap_testdata_import.py`（`test_a_broken_last_child_or_truncated_bundle_imports_nothing`）
- 状態：検証済み（最終チェック 2026-12-04、Opus 判定、HEAD da9e4ed）
- 備考：従来は `BadZipFile` が捕捉されず、サーバーの内部エラーになっていた。なお、ZIP の前後に余分なバイトがあるファイルは REV-56 で拒否する（未解決の判断 5、解決）。

### REV-56 ZIP の前後に余分なバイトがある .magicap は、Bundle か単独かを問わず 400 で断る
- 受け入れ条件：
  - `.magicap`／`.magicap.zip` の名前で、ZIP の先頭の局所ヘッダーが 0 でない（先頭に余分なデータがある）か、終端レコードの後ろにデータがある（末尾に余分なデータがある）ファイルを `/api/import` に送ると、400 を返し、本文に「何も取り込まれていません」を含む。
  - 途中で切れた v3.1 Bundle（末尾 10 バイトを欠く、4 分の 3 で切る）は、残った子の終端が外側の終端に見えても、単独パッケージとして取り込まれず、400 になる。
  - 取り込み・ステージングの状態は変わらない。
  - 余分なバイトのない単独 v3・v3.1 Bundle・v1・`docs/handoff/testdata/*.magicap` の 4 本は、従来どおり 201 で取り込める。
  - 旧 Android の `.zip`（`.magicap` ではない名前）の取り込みには、この検査を行わない。
  - 実機確認：なし（自動テストのみ）
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/importer.py`（`reject_extra_zip_bytes`、`ExtraZipBytesError`）、`sidecars/reviewer/src/marginalia_reviewer/app.py`（`import_bundle`）
- テスト：`sidecars/reviewer/tests/test_magicap_testdata_import.py`（`test_magicap_with_extra_bytes_around_the_zip_is_rejected`、`test_valid_zip_with_comment_containing_pk_is_not_rejected`、`test_handoff_testdata_files_still_import`、`test_extra_zip_bytes_check_applies_to_magicap_names_only`）
- 状態：検証済み（最終チェック 2026-12-04（Opus 判定、HEAD da9e4ed）。条件 C2 は、PO が実 Collector 出力の .magicap を da9e4ed のビルドで取り込み、2026-12-04 に PASS）
- 備考：PO 判断（2026-12-03、未解決の判断 5 の選択肢 b）による。v1〜v3 の取り込み挙動の変更：ZIP の前後に余分なバイトがあるファイル（自己展開形式など）は、以前は読めれば取り込まれたが、今後は拒否される。

### REV-57 一度でも承認された結合引用は、解除を拒否する
- 受け入れ条件：
  - 結合行は、承認された（`approve` で APPROVED になった）ことを `approved_once` として永続的に持つ。編集で承認が外れても `approved_once` は戻らない。承認されたことのない結合行では 0。
  - `POST /api/captures/{annotation_id}/uncombine` は、`approved_once` が立っている結合行を 409「この結合引用は一度承認されたため、Shelf に残っている可能性があります。解除できません」で断り、何も変更しない。現在承認中の結合行には従来どおり REV-11 の 409（「承認済みの結合引用は解除できません。一度承認された結合引用は、Shelf に残っている可能性があります」）を返す。
  - 一度も承認されていない結合行は、編集しても従来どおり解除できる。
  - 既存のデータベース（`approved_once` 列が無いもの）は、起動時の移行で列を追加し、その時点で APPROVED の行の `approved_once` を 1 にする。
  - 結合引用の確認画面で、`approved_once` が立っていて承認が外れている行は、「結合を解除」のボタンが無効になり、一度承認されたため Shelf に残っている可能性があり解除できない旨が表示される。確認ダイアログの文言は変えない。
  - 実機確認：NOT VERIFIED
- 関連コード：`sidecars/reviewer/src/marginalia_reviewer/db.py`（`approve_capture`、`uncombine_capture`、`approved_once`）、`sidecars/reviewer/src/marginalia_reviewer/combine.py`（`MSG_UNCOMBINE_WAS_APPROVED`）、`sidecars/reviewer/src/marginalia_reviewer/ui.py`（`combinedPanel`）
- テスト：`sidecars/reviewer/tests/test_combine.py`（`test_uncombine_refused_for_row_that_was_ever_approved`、`test_uncombine_never_approved_row_still_works_after_edit`、`test_migration_marks_currently_approved_combined_rows`、`test_ui_disables_uncombine_for_rows_approved_once`、`test_approved_once_survives_rotation_reocr_and_trash_restore`、`test_migration_keeps_unapproved_combined_row_unlockable_and_is_idempotent`、`test_migration_twice_keeps_approved_flag`）、`sidecars/reviewer/tests/test_reviewer_requirements.py`（`test_rev_13_candidate_list_dialog_and_combined_notice`）
- 状態：実装済み
- 備考：PO 決定（2026-12-04）。sidecar は Shelf への同期状態を知らず、Reviewer 画面から Desktop への問い合わせ経路も無いため、「一度でも承認された」ことを同期の代わりの目印にしている（承認から同期の間や、同期が失敗した場合も安全側に倒れる）。Shelf から取り下げる契約は別スライス。
  - 設計上の限界 1：移行前に「承認 → Shelf 同期 → 編集で承認が外れる」を経ていた旧データの結合行は、移行時点で APPROVED ではないため `approved_once` が 0 のままで、解除できてしまう。sidecar は Shelf の同期状態を知らないので検知できない。
  - 設計上の限界 2：ごみ箱からの完全削除は結合行そのものを消し、隠れていた元の引用を復活させる。これは「削除」という別の意図であり、解除の拒否では防がない。Shelf の取り下げ契約は別スライス（「未解決の判断」2 および下の貼り付け案「Reviewer 側の削除は Shelf の記録を取り下げない」と整合）。
  - ページ単位の承認 API（`approve_page`）は、取り込んだ引用の `review_state` を変えず、Shelf への同期の経路にも影響しない。

## 未解決の判断
1. **結合した引用は、開始ページだけが Shelf に届く（終わりのページが失われる）。** Desktop の Shelf 橋渡しは正の整数の `pageLabel` だけを受け付けるため、REV-12 で `pageLabel` に開始ページを入れ、`pageLabelDisplay`・`pageStart`・`pageEnd` を追加の項目にした。これらの追加項目を Shelf が保存・表示するかは、Shelf の契約（ページ範囲を持てるか）の判断が要る。判断先：Product Owner と MAGINALIA_IDE の Shelf 契約。選択肢：(a) 現状維持（開始ページのみ。推奨は、契約を決めるまでこれ）、(b) Shelf にページ範囲を追加する。
2. **解決（PO 決定 2026-12-04：承認歴のある結合引用は解除を拒否。Shelf の取り下げ契約は別スライス）。** 一度でも承認された結合引用の解除は、承認が外れたあとも拒否する（REV-57）。Reviewer 内で完結する解除が Shelf へ取り消しを伝えない問題（REV-22 の削除でも Shelf からは消えない）は、Shelf 側の取り下げの契約として別スライスで扱う。
3. **引用・ページの画面操作に、Command Registry のコマンド ID が無い。** `AGENTS.md` の「Command surface principle」では、人が実行する操作は安定した名前空間つきのコマンド ID を持ち、メニュー・ボタン・パレット・ショートカットで同じ実装に集約するのが基本。Reviewer の画面は sidecar の単一 HTML で、これらの操作が Desktop のコマンドとして公開されていない。後続の作業で ID を決める必要がある操作は次のとおり（実装していない）：ページ画像を回転する（左・右）、引用を結合する、結合を解除する、引用・ページ・取り込みを削除する、ゴミ箱から元に戻す、ゴミ箱から完全に削除する、書名を調べる（個別・まとめて）、書名を入力する。判断先：Product Owner。推奨：Reviewer の内側の画面操作を Desktop のコマンドに出す範囲を決めてから、ID を命名する。
4. **正本の計画（`MAGINALIA_IDE/plan`）への書き戻しが未了。** そのリポジトリはこの worktree の外にあるため、変更していない。貼り付け用の案を次に示す（配置先は要確認：`17_CAPTURE_REVIEW_UX_SPEC.md`、`31_V0_2_X_RELEASE_SEQUENCE.md`、`09_DECISION_LOG.md` のうち、該当する項目）。

   ```markdown
   ### Reviewer 0.2.1: page rotation / combine / columns / trash / book title (implemented, NOT VERIFIED on real Electron)
   - Result: branch `feat/reviewer-rotate-combine-0.2.1`, HEAD `9aa6f66`. Spec: `MAGINALIA_ALPHA/specs/reviewer.md` (REV-01..REV-34, all "implemented", none "verified"; REV-35..REV-39 were added after this HEAD).
   - Rotation: page image rotated clockwise into `.rotated/` (original kept); regions, selected_region and strokes are transformed; OCR results are cleared; refused (409) for approved / running / OCR-locked pages.
   - Combine: Reviewer suggests, a person confirms; consecutive numeric pages of one book; merged row `page_label` "12–13"; sources hidden; un-combine allowed while never approved.
   - Columns: 1-3 columns, spanning (>=70% width) regions excluded; single column is identical to the previous order.
   - Trash: soft delete for quote / page / import; purge only from the trash; approved content needs `confirmApproved`; files only inside the own import dir; orphan sweep moves to `.orphaned`.
   - Book title: explicit button only; fixed NDL host; validated ISBN-13 only; manual title is never overwritten.
   - Desktop: Reviewer write coordination and Shelf display share `sameShelfRootPath`; approval sync results are logged without quote text, paths or ISBNs.
   - Shelf registry settings (REV-35..REV-39): read-only status + change via native picker/confirmation in the main process; command `maginalia.shelf.changePrivateShelf`; Reviewer "Shelf 設定" dialog through an argument-less preload bridge. Implemented, NOT VERIFIED on real Electron.
   - Open: Shelf receives only the start page of a combined quote (pageEnd lost); no Shelf withdraw path for un-combine; no Command Registry IDs for these actions yet.
   ```

   ```markdown
   ### Decision proposal (for Product Owner acceptance): Reviewer-side deletion does not withdraw Shelf records
   - Deleting or un-combining a quote that was already synced to the Shelf does not remove it from the Shelf (the Shelf is a separate authority). The delete confirmation warns about this. A Shelf withdraw contract is deferred.
   ```

5. **解決（b）：途中で切れた Bundle が、子 1 冊だけの単独パッケージとして取り込まれる問題。** PO 判断（2026-12-03）で、ZIP の前後に余分なバイトがある `.magicap` を Bundle か単独かを問わず拒否することにした（REV-56）。単独 v3 の取り込み自体は引き続き可能。v1〜v3 の取り込み挙動が、余分なバイトを持つファイルについて変わる。

## 実機確認の一覧（まとめ）
- 実 Electron と実 sidecar を通した確認：REV-01〜REV-39 のすべて NOT VERIFIED。REV-40・41・52 は PASS（PO、2026-12-03、ビルド 3ae45e8）。REV-42〜51 は `specs/reviewer-supplement.md` を参照（native の実排他・2 プロセス・OneDrive/日本語パスの rename は NOT VERIFIED）。REV-53〜56 は自動テストのみ。
- 自動テストだけが根拠の要件：全 39 件。ただし画面（REV-01、REV-07、REV-13、REV-17、REV-27、REV-39）は、画面ソースの文字列検査が主で、操作の挙動は確かめていない。
