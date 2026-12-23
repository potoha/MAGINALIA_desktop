# OCR の読み順と品質の改善（ocr-reading-quality）

- 機能の略称：ORQ（要件 ID の接頭辞）
- 追加バージョン：未定（作業ブランチ `feat/ocr-reading-quality`、土台は `release/0.2.20` f0d36c7）
- 状態：PO 承認済み（2026-12-20。ORQ-01〜07 と D-ORQ-04〜06）。ORQ-08 は同日に追加した下書き。
- 計画：PO 依頼 2026-12-20「ちょっと改善したいよね」（縦書き・2 段組みの書籍ページ p.67〜70 の写真 4 枚で、Reviewer のページ OCR ボタンの結果が Gemini より大きく崩れた）。続けて PO 指示「A〜D を先に Reviewer で直す。エンジンの切り替えは別機能」「OCR の結果をデバッグ・開発のために OCR 詳細から見られるようにする」「Python による前処理で、ページを分割したりするのもひとつ」。
- 計画の正本（`MAGINALIA_IDE/plan`）：LAY・OCR 詳細に当たる行は無い。`10_MAINTENANCE_AND_EXTENSION.md` §3.3（OCR の出力は小さな result contract。エンジン固有の生 JSON にしない）、`02_ARCHITECTURE.md:305`（raw OCR は public projection に入れない）、`17_CAPTURE_REVIEW_UX_SPEC.md` §17.4（「段組みの自動判定: 未着手」は ALPHA の LAY と食い違う古い記述）に反しない範囲で進める。plan への書き戻しは、完了後に最小限で行う。
- 範囲外：NDLOCR と NDLOCR-Lite の選択（別機能。配布方式・出力形式・サイズの調査から始める）、Desktop の knowledge importer への段分割の適用（Reviewer で確立してから）、LLM による補正、見開きの左右 2 面を 1 枚に撮ったページを 2 ページに割ること（ORQ-04 は「隣の面の文字を除く」までで、割らない）。

## 実装方針

- 症状の原因は、まだ確定していない。仮説は「指・湾曲で判別の確からしさが 0.5 を下回り、全体読みに落ちた」。全体読みは行を x 座標で並べるため、上段と下段の行が混ざる（出力はそのとおりに見える）。実データで確かめるまで、直す方針を固定しない（ORQ-01・03 を先に行う）。
- 順序は ORQ-01（見えるようにする）→ ORQ-02 → ORQ-03（測れるようにする）→ ORQ-04〜07。測る前に判別のしきい値を動かさない。
- 前処理は Python（Pillow・numpy。既に同梱）。OCR 入力には、元画像から段ごとに切り出した画像を渡す。元画像と保存済みの OCR 結果の座標系は変えない（ページ座標に戻す `crop_box_to_page` を保つ）。
- OCR 詳細は読み取り専用。保存済みの `ocr_provenance_json` と `ocr_regions_json` から作る。新しい保存先は作らない。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-ORQ-01 順序 | 読み順の改善を先に直す。エンジン切り替えは別の機能として後で設計する。 | 2026-12-20（PO） |
| D-ORQ-02 OCR 詳細 | 開発・デバッグ用の読み取り専用表示。通常の画面を作り込まない（D-LAY の UI 方針と同じ）。 | 2026-12-20（PO 依頼、範囲はエージェント案） |
| D-ORQ-04 土台 | `release/0.2.20` から新しい作業ブランチを切る（`main` は #135 時点で大きく遅れている）。 | 2026-12-20（PO 承認） |
| D-ORQ-05 コマンド ID | OCR 詳細にコマンド ID は付けず、通常の導線にも出さない（Reviewer の画面は sidecar の HTML で、Desktop のコマンドレジストリの外。開発・デバッグ用）。 | 2026-12-20（PO 承認） |
| D-ORQ-06 改行と引用 | 文字起こしに入れる改行は、引用にコピーされる本文に影響させない。 | 2026-12-20（PO 承認） |
| D-ORQ-03 写真は入れない | PO の写真は書籍のページなのでコミットしない。写真を使う確認は環境変数で指す（D-LAY-04 と同じ）。 | 2026-12-20（D-LAY-04 を準用） |

## 要件

### ORQ-01 OCR 詳細（読み取り専用の確認）
- 受け入れ条件：OCR 済みのページについて、判別の結果（`layout.mode`、全体読みなら `reason`、`confidence`、向き、傾き、段数）と、段ごとの領域（段の番号、行ごとの座標と生テキスト）を、アプリの画面から読み取り専用で見られる。画面の取得には OCR 結果をそのまま返す GET API を使い、新しい保存先は作らない。応答に端末の絶対パスを含めない。OCR 前のページでは「未実行」と出る。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ocr_details.py（ocr_details、scrub_paths）、app.py の GET /api/pages/{page_id}/ocr-details、ui.py の「OCR結果の詳細（読み取り専用）」パネル（ocrReadoutHtml / bindOcrReadout）
- テスト：sidecars/reviewer/tests/test_ocr_details.py（API 経由：NOT_RUN・全体読み・段ごと・壊れた保存データ・パスの漏れなし）
- 状態：実装済み
- 実機：画面（Electron・ブラウザ）の目視は NOT VERIFIED。pytest 全件 464 PASS・4 SKIP・1 FAIL（既知の test_magicap_bundle_contract.py::test_deep_json_string_validation_is_reported_as_bundle_error。変更前から失敗）
- 備考：現状は OCR 専用の GET が無く、`ocr_provenance` を描く画面も無い（`ui.py`、`app.py` の GET 一覧）。`/api/pages/{id}` は結果を含む。コマンド ID は付けない（D-ORQ-05）。
- 画面の確認（PO、2026-12-23）：OCR 詳細の表示は PASS。

### ORQ-02 段ごとの OCR の出所を全段分残す
- 受け入れ条件：段ごとに読んだページの `ocr_provenance` から、全段のエンジン情報と生テキストを復元できる。現状は段 1 の出所だけがトップレベルに残り、段 2 以降は `raw` にしか残らない。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/layout_probe.py の recognize_page（layout.bands[] に engine・lineCount・text）
- テスト：sidecars/reviewer/tests/test_ocr_details.py（test_per_band_provenance_keeps_every_band と、フォント無しで走る版）
- 状態：実装済み
- 実機：画面（Electron・ブラウザ）の目視は NOT VERIFIED。pytest 全件 464 PASS・4 SKIP・1 FAIL（既知の test_magicap_bundle_contract.py::test_deep_json_string_validation_is_reported_as_bundle_error。変更前から失敗）
- 備考：既存のページの保存形式を壊さない（読み込み側は旧形式を受ける）。

### ORQ-03 評価データ（実写 4 枚）
- 受け入れ条件：PO の写真 4 枚（p.67〜70）の正解の読み順（段ごとの行の並び）を、リポジトリ外のファイルとして用意し、環境変数で指して Reviewer の OCR 経路を実行すると、段の数・全体読みか段ごとか・行の並びの一致率を PASS／FAIL で出す。環境変数が無いときは SKIP し、リポジトリに写真を含めない。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/orq_eval.py（`python -m marginalia_reviewer.orq_eval <評価フォルダ>`。結果は評価フォルダの result.json。NDLOCR は MARGINALIA_NDLOCR_CONFIG、無ければ配布版の manifest から一時設定を作る）
- テスト：sidecars/reviewer/tests/test_orq_eval.py（単体 8 件。実写の 1 件は環境変数 MAGINALIA_ORQ_EVAL_DIR があるときだけ）
- 状態：実装済み
- 基準値（2026-12-21、配布版 NDLOCR-Lite 1.3.1、閾値 recall ≥ 0.90・extra ≤ 0.05）：4 枚すべて・ページ全体と選択範囲の両方で layout.mode = per-band（columns 2、band 2、confidence 0.913〜1.000、最低は p.67 の 0.913）。recall は 0.975〜1.000。extra（出力のうち正解に無い文字の割合）は、ページ全体で 0.19〜0.29、選択範囲で 0.00〜0.21。全体判定は FAIL（原因は extra）。extra の出所（可視化、2026-12-21）：隣の面の行、指の下の本文の断片、注・ノンブル。後の二つは正解の文字列に無いため、extra に数えられる。隣の面の混入は、評価フォルダの `pages.json`（手で付けた境目）で直接数える（ORQ-04 の評価）。1 ページの所要は 30〜35 秒（NDLOCR を段ごとに 2 回呼ぶ）。
- 備考：4 枚の撮影条件は、p.67 が指の写り込み、p.68 が湾曲とクリップ、p.69 がほぼ正面、p.70 が指と斜め。どれも縦書き・上下 2 段組み・行頭に太字の話者名。合成画像は乱数の文字で作る（実在の文章を使わない）。

### ORQ-04 見開きの隣の面の文字を、OCR の入力から除く（Python の前処理）
- 受け入れ条件：ORQ-03 の 4 枚（隣の面が左右どちらかに写る）で、ページ全体の OCR の出力に、隣の面の行が含まれない。評価は、評価フォルダの `pages.json`（写真ごとの隣の面の側と境目の位置。手で付けた正解）に対して、行の中心が境目の向こう側にある行の数が 0 になること。判別の根拠に、除いた領域の位置と理由（境目の検出結果）を残す。境目が検出できない写真（隣の面が写らない・単ページ）では、何も除かず、従来と同じ読みになる。既存の合成 133 枚＋乱数 89 枚の正解率は下がらない（向き 100%、段数 100%）。選んだ矩形の OCR（ORQ-08）は、矩形が引用の範囲を決めるので、この要件の対象外。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/layout_probe.py（綴じ目＝crease の検出 `_crease_valley` ほか、段の切り出しでの隣の面の白塗り、`provenance.layout.neighbor`）、ocr.py（選択範囲は exclude_neighbor=False）、orq_eval.py（pages.json と neighborLines）
- テスト：sidecars/reviewer/tests/test_layout_probe.py（合成の見開き・罫線／折り目の偽陽性・傾き±5°・細すぎる段の破棄・split 失敗の記録ほか）、tests/test_orq_eval.py、tests/layout_testdata.py（spread）
- 状態：実装済み
- 実機：実写 4 枚（p.67〜70、配布版 NDLOCR-Lite 1.3.1）で、隣の面の行が 11/15/9/10 → 0/0/0/0、recall 0.991/0.998/1.000/0.9965、1 ページ 30〜34 秒 → 約 26 秒。単ページ・折りたたんだ紙・横書きの実写、実機の画面（OCR 詳細に neighbor は未表示）は NOT VERIFIED。pytest 521 PASS・5 SKIP・1 FAIL（既知の test_magicap_bundle_contract.py::test_deep_json_string_validation_is_reported_as_bundle_error）。
- 検出の方法と安全策：薄い暗い線（綴じ目）の検出。採用の条件は、線の強さ・両側に自ページと同じ向きの文字・小さい側が幅の 30% 以下・両側の紙の明るさの差・次点の 1.6 倍・除外側の ink 割合 0.40 以下・傾き 0.08 以下。どれかが外れたら何も除かない。しきい値の余裕は実写で薄い（p.67 の score 0.161／基準 0.15、窓数 12／基準 12、p.68 の側の明るさの差 0.079／基準 0.05）。物理的な折り目は、綴じ目と同じ明るさの差を持つので、幅の上限と ink 割合だけが守る（弱点）。1 段・低 confidence で全体読みに落ちたページでは、綴じ目が見つかっても除かない（excluded: false を記録）。
- 備考：D-LAY-01（画像処理だけで判別する。OCR も LLM も使わない）を守る。ページ全体を 2 ページに割る処理は範囲外。**2026-12-21 の見直し（根拠：ORQ-03 の可視化）**：指の写り込みは除く対象にしない。指の下にある行は本当の本文の断片で、ゴミではない（断片の扱いは ORQ-06）。除く対象は隣の面だけ。観測：4 枚とも、傾き補正と段の切り出しに使う領域（可視化の水色の枠）が見開きの全幅に広がり、隣の面の行が全て段の中に入って読まれていた。正解の文字列（Gemini 由来）は、指の下の行・注・ノンブルを落としているので、extra（余分な文字）の割合には、隣の面ではない分が混ざる。隣の面の混入は、`pages.json` の境目で直接数える。
- 画面の確認（PO、2026-12-23）：ページ全体の OCR は PASS（隣の面の混入なしと解釈）。1 ページ約 30 秒、OCR の失敗 0/6。

### ORQ-05 全体読みに落ちたときも段の境目で行を並べる
- 受け入れ条件：判別で 2 段以上が得られたが確からしさが足りず全体読みになったページで、行を x 座標だけで並べず、判別が出した段の境目で上段・下段に振り分けてから、段の中の順に並べる。上段の行が下段の行の間に入らない。判別が 1 段のとき・失敗したときは従来どおり。
- 関連コード：
- テスト：
- 状態：廃止
- 基準値からの判断（2026-12-21）：実写 4 枚（指・湾曲・クリップあり）は全て per-band で、最低の confidence も 0.913。全体読みに落ちるケースがこの 4 枚には無く、この要件の出番は無い。PO の実機確認（実機ノート）でも出番が無ければ、「廃止」にする。
- 備考：PO の p.70 では、ページ全体の OCR は上段→下段の順で出ていて、段ごとの読みが働いたと見える（OCR 詳細で未確認）。p.67 など他のページの `layout.mode` を ORQ-01 で見てから、必要かを決める。ORQ-01・03 の結果、「確からしさ不足」が主因でないと分かった場合は、この要件を廃止にして、別の対応を ORQ-04 に足す。
- 廃止（PO、2026-12-23）：実写 4 枚で一度も全体読みにならず、出番が無い。

### ORQ-06 信頼度の低い行を、消さずに印を付けて除く
- 受け入れ条件：NDLOCR-Lite が行ごとの信頼度を返す場合、しきい値を下回る行に「低信頼」の印を付け、既定の文字起こしからは除く。行そのものと生テキストは OCR 詳細に残り、手で戻せる。信頼度が返らない場合は、この要件を満たせないことを記録して廃止にする。
- 関連コード：
- テスト：
- 状態：廃止
- 分析の結論（2026-12-21、実写 4 枚 140 行、配布版 NDLOCR-Lite 1.3.1）：信頼度は全行に返る（0〜1）。ただし、しきい値で指の下の断片を区別できない。正解に対応する 131 行の最小は 0.828（湾曲とクリップのある p.68）。p.67 の余分な 8 行のうち 5 行は 0.79 以下だが、3 行（30 字）は 0.92〜0.94 で正しい行と同じ。recall を落とさない上限は 0.82 で、そこで除けるのは 22 字（p.67 の extra 0.107 → 0.069、目標 0.05 に届かない）。0.83 以上は p.68 の recall が下がる。短い行との組み合わせは悪化。採用すると、選択範囲の引用の文字が黙って欠けるリスクが残る。**不採用を推奨（PO 判断待ち）**。製品のコードは変更していない。採用する場合の最小案は、しきい値 0.80、region に confidence を保存、低信頼を文字起こしから除く（編集した行は除かない）、OCR 詳細に表示。
- 備考：NDLOCR-Lite の出力に信頼度があるかは未確認。しきい値は ORQ-03 の 4 枚で決める（指で隠れた行が除かれ、読める行が除かれない値）。
- 廃止（PO、2026-12-23）：不採用。上の分析のとおり。

### ORQ-07 文字起こしで話者の行と段の切れ目を残す
- 受け入れ条件：段をまたぐ位置・行頭の太字の話者名（領域の大きさと位置で判別できる場合）では改行が入り、同じ発言の途中の行送りでは改行が入らない。引用本文（選んだ範囲の文字）は、これまでどおり行送りでは改行を入れない。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/candidates.py（ocr_transcription の breaks）、columns.py（order_regions_with_bands）、db.py（page_ocr_transcription）
- テスト：sidecars/reviewer/tests/test_candidates.py（test_transcription_breaks_* 系、test_quote_candidates_never_contain_a_line_break_even_on_a_banded_page）、test_magicap.py::test_page_transcription_breaks_between_dan_but_capture_quote_stays_joined
- 状態：実装済み（段の切れ目のみ。話者名の行の改行は行わない）
- 範囲：ORQ-09 のオプションが無効のとき、改行（空行）が入るのは、段ごとに読んだページ（行に band がある）の段の切れ目だけ。全体読み・旧形式のページは、画面の段数の判定が 2 以上でも改行しない。全ページの文字起こし欄から手で引用欄へ貼ると空行も一緒に入る（D-ORQ-06 の対象に含めるかは PO 判断待ち）。
- 実機：画面の表示と実写 4 枚での確認は NOT VERIFIED。
- 備考：太字は OCR の出力に無い。話者名の判別は、行頭の短い領域＋後ろの余白という形（位置情報）に頼るため、足りなければ段の切れ目の改行だけにする。引用本文への影響は D-ORQ-06 で禁止している。
- PO の判断（2026-12-23）：手で貼ると空行が入るのはそのままでよい（D-ORQ-06 の対象外）。同日の後の指示で、話者名の自動判別は行わないことにした。上の受け入れ条件のうち「行頭の太字の話者名」は実装せず、代わりに行ごとに改行するオプション（ORQ-09）を置く。
- 画面の確認（PO、2026-12-23）：段の空行は NOT VERIFIED。

### ORQ-08 選んだ範囲（キャプチャ）の OCR も、ページ全体と同じ前処理と段分割を通す
- 受け入れ条件：選んだ矩形の OCR で、切り出した画像に傾き補正と段の判別をかけ、2 段以上なら段ごとに読む（ページ全体の ORQ-04・05 と同じ処理）。ORQ-03 の 4 枚の上下 2 段にまたがる選択で、上段の行が下段の行の間に入らない。選んだ矩形が引用の範囲を決める性質（矩形外の行を拾わない）は変えない。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/ocr.py（NdlocrLiteAdapter._recognize_crop、recognize_selected_region）、layout_probe.py の recognize_page（切り出し失敗時の1回読みへのフォールバック）
- テスト：sidecars/reviewer/tests/test_layout_probe.py（test_capture_ocr_* 系、test_split_failure_falls_back_to_one_read_for_page_and_capture、test_engine_failure_is_not_swallowed_or_retried ほか）
- 状態：実装済み
- 実機：実 NDLOCR・実写真（ORQ-03 の 4 枚）での確認は NOT VERIFIED。pytest 全件 475 PASS・4 SKIP・1 FAIL（既知の test_magicap_bundle_contract.py::test_deep_json_string_validation_is_reported_as_bundle_error）
- 備考：現状は `ocr.py` の `recognize_selected_region`（矩形をそのまま切って NDLOCR に渡す）→ `columns.order_regions`（幾何、最大 3 段）。ページ全体は `layout_probe.recognize_page`。この差が、ページ全体では読めて選択範囲は崩れる原因。PO の p.70 の出力で確認した（2026-12-20）：選択範囲は上段と下段の行が x 座標順に交互に混ざった。さらに、ページ全体では出ない誤読があり、切り抜いて JPEG に保存し直す経路の差かもしれない（未確認）。D-LAY（範囲外）にあった「選んだ矩形の OCR への適用」を、PO 依頼 2026-12-20 で範囲に入れる。ORQ-03 に、選択範囲の正解（矩形と文字列）を足す。
- 画面の確認（PO、2026-12-23）：2 段にまたがる選択範囲の順序は PASS。

### ORQ-09 行ごとに改行するオプション
- 受け入れ条件：Page OCR 欄の近くのチェックボックス「行ごとに改行する」が有効のとき、ページ全体の文字起こしは OCR の行ごとに改行し、段の境目は空行のままになる。段の番号が無いページ（全体読み・旧形式）でも行ごとに改行する。無効（既定）のときの出力は ORQ-07 と完全に同じ。選択は次の起動でも保たれる。引用本文（quote、contextBefore/After、保存・書き出し）には影響しない（D-ORQ-06）。
- 関連コード：sidecars/reviewer/src/marginalia_reviewer/candidates.py（ocr_transcription の line_breaks）、db.py（get_page の page_ocr_transcription_lines）、ui.py（pageOcrLineBreaks / pageOcrText / bindPageOcr）
- テスト：sidecars/reviewer/tests/test_candidates.py（test_line_breaks_* の 3 件）、test_magicap.py::test_page_transcription_breaks_between_dan_but_capture_quote_stays_joined、test_page_ocr_ui.py
- 状態：実装済み
- 実機：ブラウザー（乱数の文字の一時 workspace）で、切り替え、Enter で送信されないこと、Space での操作、未保存扱いにならないこと、ポートを変えても選択が残ることを確認した。Electron での確認（再起動後の保持を含む）と、PO の画面の目視は NOT VERIFIED。
- 備考：PO の指示（2026-12-23）。話者名の自動判別は行わない。サーバーに状態は持たず、API が両方の文字列を返し、画面が選ぶ。選択は cookie に覚える（Desktop は起動ごとに Reviewer のポートを変えるので、localStorage では残らない）。

## 未解決の判断

1. `specs/layout-probe.md` の LAY 各要件に状態行が無い。`specs/reviewer.md` の見出しと状態行が食い違う。`MAGINALIA_IDE` の §17.4 が古い。いずれも今回の範囲外で、別途直す。
2. ORQ-08 の実物の確認：p.70 の出力は受け取った（2026-12-20）。選んだ矩形そのものは未受領（正解データ ORQ-03 に必要）。
