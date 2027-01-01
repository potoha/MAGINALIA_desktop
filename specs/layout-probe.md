# 段組み・縦横の自動判別（layout-probe）

- 機能の略称：LAY（要件 ID の接頭辞）
- 追加バージョン：v0.2.19（仮）
- 計画：PO 指示 2026-12-08「段組みテキストの OCR のためのハーネスを作成してください。NDLOCR にかける前に縦書き、横書き、何段組かを機械的に自動判別するシステムです」「画像を加工して、1 段ずつ画像を渡せば段組みのエラーが減るはずです」。テスト画像は PO が撮った人名事典の 1 ページ（正解：縦書き・4 段、斜め撮り、手の影あり）。MAGINALIA_IDE `plan/31` に行は無い（plan への書き戻しは PC で）。
- 実装ブランチ：`claude/project-thread-988c8n`（PR #169 の上に積む）
- 範囲外：段ごとに読んだかどうかを画面に出す UI（PO 方針：UI は作り込まない。`ocr_provenance.layout` にだけ残す）、選んだ矩形（キャプチャ）の OCR への適用、1 ページの中で縦書きと横書きが混ざるページ、縦書きの段がさらに左右に分かれるページ（ページの左右 2 面を 1 枚に撮った見開きを含む）、図版・表の切り分け、LLM による判断。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-LAY-01 機械的に | 判別は画像処理だけで行う（影の平坦化、二値化、太い塊と長い直線の除去、傾き補正、窓ごとの向きの投票、細い帯ごとの空白をつないで段の境目を探す）。OCR も LLM も使わない。判別結果には根拠（傾き、向きの票と一致率、行の間隔、境目の数とつながった帯の数、捨てた帯とその理由）を必ず付ける。 | 2026-12-08（PO 指示） |
| D-LAY-02 読み順 | 段ごとの画像は読み順に番号を付ける（band-01, band-02, …）。縦書きは上の段から下の段へ（段の中は右の行から左の行へ）、横書きは左の段から右の段へ（段の中は上から下へ）。NDLOCR-Lite の結果は段の中では NDLOCR の順のまま、段をこの順につなぐ。 | 2026-12-08（エージェント案） |
| D-LAY-03 捨てる帯 | 段の境目で切った帯のうち、低すぎるもの（行の間隔の 2 倍未満）、文字の量が一番多い段の 12% 未満のもの（柱・ノンブル）、向きが逆のもの（カメラの透かし文字、キャプション）は段に数えない。ページ全体にわたらない柱は段 1 に含めて切り出す。 | 2026-12-08（エージェント案） |
| D-LAY-05 OCR ボタンに組み込む | Reviewer の「Run NDLOCR-Lite」（`/api/pages/{id}/ocr`）は、判別で 2 段以上・確からしさ 0.5 以上なら自動で段ごとに NDLOCR-Lite へ渡す。読み取った行はページの座標に戻し、段の番号（`band`）を付ける。文字起こし（`columns.order_regions`）は `band` があれば段の順、段の中は行の順（縦書きは右から、横書きは上から）。手で足した行は、中心が入る段（無ければ一番近い段）に入れる。1 段・確からしさ不足・判別の失敗・numpy が無いときはページ全体のまま。どちらで読んだかは `ocr_provenance.layout` に残す。配布版の Reviewer に numpy を同梱する。 | 2026-12-10（PO「おすすめでいいよ」、0.2.19 実機ノートの d1） |
| D-LAY-04 写真は入れない | リポジトリは公開なので、PO の写真はコミットしない。写真を使うテストは環境変数 `MAGINALIA_LAYOUT_PHOTO` があるときだけ動く。合成画像は乱数のかな・漢字で作る（実在の文章を使わない）。 | 2026-12-08（エージェント案） |

## 要件

### LAY-01 縦書き・横書きの判別
- 受け入れ条件：`python -m marginalia_reviewer.layout_probe probe <画像>` が `orientation`（VERTICAL / HORIZONTAL / UNKNOWN）と `confidence`、根拠を JSON で出す。±10° 程度の傾き、手の影、台形のゆがみ、ぼけ、縮小に耐える。
- 関連コード：`layout_probe.py`（`probe`、`orientation_votes`、`estimate_skew`、`main`）
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`（合成画像の向き、傾き・影・台形、根拠）。NOT VERIFIED：ぼけと縮小への耐性、コマンドの JSON 出力（合成画像は日本語のフォントがある環境でだけ動く。`eval` と `probe` を手で実行する）

### LAY-02 段の数
- 受け入れ条件：`columns` に段の数を出す。境目が斜めでも（写真の台形）、細い帯ごとにつなげて数える。柱・ノンブル・カメラの透かし文字を段に数えない（D-LAY-03）。
- 関連コード：`layout_probe.py`（`find_bands`）
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`。NOT VERIFIED：柱・ノンブル・カメラの透かし文字を段に数えないこと（写真のテストは `MAGINALIA_LAYOUT_PHOTO` があるときだけ動く。写真を指定して実行する）

### LAY-03 段ごとの切り出し
- 受け入れ条件：`--out <フォルダー>` で、傾きを直した段ごとの画像を読み順の番号で書く（D-LAY-02）。斜めの境目の外は白く塗る。判別の様子を描いた `overlay.png` と `layout.json` も書く。
- 関連コード：`layout_probe.py`（`split_bands`、`draw_overlay`、`_cmd_probe`）
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`（段の画像の順と形）。NOT VERIFIED：`--out` の重ね描きの画像と判別結果のファイル、斜めの境目の外を白く塗ること（`probe --out` を実行して画像を見る）

### LAY-04 段ごとの OCR と連結
- 受け入れ条件：`--ndlocr-config <ndlocr.json>`（MAGINALIA が作った設定。`NdlocrLiteAdapter` で起動）で段ごとの画像を NDLOCR-Lite にかけ、読み順につないだ `ocr.txt` と `ocr.json` を書く。`--compare-whole-page` で比較用にページ全体の結果 `ocr-whole-page.txt` も書く。開発用に `--ndlocr-command` で公式の `ocr.py` を直接使える。
- 関連コード：`layout_probe.py`（`recognize_by_band`、`command_recognizer`、`_cmd_probe`）
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`（偽の OCR で連結の順番）。NOT VERIFIED：`--ndlocr-config`・`--ndlocr-command`・`--compare-whole-page` の実行と出力ファイル（本物の NDLOCR-Lite で `probe` を実行する）

### LAY-05 精度を測る仕組み
- 受け入れ条件：`tests/layout_testdata.py <フォルダー> [--photo <写真> --photo-label VERTICAL/4]` が正解ラベル付きの画像と `labels.json` を作り、`python -m marginalia_reviewer.layout_probe eval labels.json` が 1 枚ずつの正誤と、向き・段数・両方の正解率を出す。
- 関連コード：`tests/layout_testdata.py`；`layout_probe.py`（`evaluate`、`_cmd_eval`）
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`（正解率の計算）。NOT VERIFIED：テストデータの作成をコマンドとして実行して画像と正解ラベルが出ること

### LAY-06 Reviewer の OCR ボタンで段ごとに読む
- 受け入れ条件：D-LAY-05 のとおり。4 段のページでも文字起こしが段の順になる（従来の幾何の並べ替えは 3 段まで）。領域を編集して保存しても `band` が残る。
- 関連コード：`layout_probe.py`（`recognize_page`）；`columns.py`（`order_regions`）；`app.py`
- テスト：`sidecars/reviewer/tests/test_layout_probe.py`（`test_reviewer_ocr_button_reads_one_dan_at_a_time`、`test_band_tags_order_four_dan_and_place_manual_lines`、`test_recognize_page_reads_each_dan_and_tags_lines`）

## 確認の記録（2026-12-08、コンテナ）

- PO の写真：縦書き・4 段（正解）。傾き −0.6°、カメラの透かし文字は「向きが逆」として捨てた。
- 評価用 133 枚（合成 96 枚：縦横 × 1〜4 段 × 2 種 × 6 つの崩し方、乱数の崩し方 23 枚、写真から作った 14 枚：±4°・±8° の傾き、影を濃く、低コントラスト、ぼけ、縮小、台形、上を切って 3 段、下を切って 2 段・1 段、90° 回して横書き 4 段）：向き 100%、段数 100%。
- 調整に使っていない乱数の 89 枚（文字の大きさ 16〜38px、縦長・横長、±10°、影、台形、ぼけ）：89/89。
- 本物の NDLOCR-Lite 1.3.1：ページ全体を渡すと、段 1 の左半分が段 2 の途中に入り込み、カメラの透かし文字も読み、本文の一部（「理由を聞かれても」）が落ちた回があった（同じ写真でも JPEG の作り直しで順番が変わる）。段ごとに渡すと、段の順番は 4 段とも正しく、透かし文字も入らない。段ごとでも、見出しの二重読み（「〔昭和の精神史〕」「多胡羊歯」）と数文字の脱落は残る。

## 実機確認（2026-12-08、Windows、ビルド c9843e1）

0.2.19 の実機ノート：自動 4 項目（テスト 19 件、評価 133 枚すべて正解、写真が縦書き・4 段、インストール済みの NDLOCR-Lite で段ごとに読める）と、目視 3 項目（段の切り出し、手持ちの写真、段ごとの方が読みやすい）がすべて PASS。

## 未解決の判断

1. 解決：OCR ボタンへの組み込みは「2 段以上なら自動で段ごと」（PO 2026-12-10、D-LAY-05）。読み順（d2）は回答なし。今の「縦書きは上の段から」のまま。
2. 写真以外の実物のページ（横書きの 2 段組み、縦書きの 3 段組みの文庫など）での正解率は未確認。
