# 資料の取り込み（Knowledge Importer：Markdown・DOCX・テキスト PDF・スキャン画像の OCR）

- 機能の略称：KNW（要件 ID の接頭辞）
- 追加バージョン：v0.2.4
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.4 = 書き出し設定の拡張 #127 と標準の Knowledge Importer #34）。Issue #47（Normalized Document の契約）と #48（Markdown・DOCX・テキスト PDF の取り込み）。スキャン PDF の文字認識（OCR）#49 は 0.2.11 で追加（下の「0.2.11 文字認識（OCR）」）。
- 範囲の決定（Product Owner、2026-12-06）：0.2.4 は #127 と #47・#48。
- 実装ブランチ：`claude/project-thread-22kgcb`（0.2.11 の OCR は `claude/project-thread-lzbn5w`、PR #165）

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-KNW-01 保存先 | 開いているプロジェクトの中の `.maginalia/knowledge/<文書 ID>/`。中身は `document.json`（Normalized Document v1）、`original.<拡張子>`（元のファイルのバイト単位の写し）、`assets/`（DOCX から取り出した画像）。元のファイルは読むだけで変更しない | 2026-12-06（エージェント案を Product Owner が承認 2026-12-07） |
| D-KNW-02 文書 ID | `doc-` ＋ 元ファイルの SHA-256 の先頭 16 桁。同じ中身を再び取り込むと「取り込み済み」と報告し、二重に保存しない | 2026-12-06（エージェント案を Product Owner が承認 2026-12-07） |
| D-KNW-03 検索 | データベースを持たない。検索の索引はメモリ上に作り直せる派生物で、`document.json` が正本。NFKC と大文字小文字を無視した部分一致 | 2026-12-06（エージェント案を Product Owner が承認 2026-12-07） |
| D-KNW-04 わからない値 | 題名・ページ番号・見出しの階層などが判定できないときは、推測で埋めず `"unknown"` と明示する（D064/D065 の方針） | 2026-12-06 |
| D-KNW-05 PDF の読み取り | `unpdf` 2.2.3（MIT、pdf.js を同梱、ネイティブコードなし、ネットワークなし）で文字の層だけを読む。文字の層が無い PDF は「一部だけ」として保存し、OCR（#49）で後から埋められるようにする | 2026-12-06 |

## 要件

| 要件ID | 概要 |
| --- | --- |
| KNW-01 | Normalized Document v1 の契約（`shared/normalized-document.ts`）。形式名・版・ID・題名・状態（complete / partial）・元ファイルの記録・来歴（adapter / importer / 日時）・本文の区切り（見出し・段落・箇条書き・引用・コード・表・図、読む順番の番号とページ）・図・表・画像・問題の一覧。保存した文書は読み込むたびに検査し、壊れた・新しい版のものは信用しない |
| KNW-02 | プロジェクトの中に保存する（D-KNW-01）。一時フォルダ `.staging-<uuid>` に書いてから名前を変えるので、途中で失敗しても中途半端な文書が残らない。壊れた記録は数えて知らせ、同じファイルを取り込み直すと `.corrupt-<日時>` に退避して置き換える |
| KNW-03 | Markdown：書き出しと同じ解析器で読む。前付けの `title`、最初の見出し 1 の順で題名を決める。画像は別のファイルなので取り込まず、図の位置だけを記録して問題として知らせる。MAGINALIA の印（HTML コメント）とタグは本文にしない |
| KNW-04 | DOCX：見出し（スタイル名・アウトラインレベル）、段落、箇条書き、表、埋め込み画像（説明文つき）、文書の題名を読む。削除された変更履歴は読まず、挿入は読む。脚注・コメント・テキストボックスはまだ読まず、あれば問題として知らせる。XML の DOCTYPE は拒否する（外部実体を展開しない） |
| KNW-05 | テキスト PDF：ページごとに文字の層を読み、段落にまとめてページ番号をつける。文字の無いページ・PDF 全体に文字が無いことを問題として知らせる。パスワード付き・壊れた PDF は取り込まない |
| KNW-06 | 取り込みの安全：拡張子と中身の不一致（PDF の印・ZIP の印）を拒否する。1 ファイル 100MB、1 回 50 ファイルまで。ファイルは main が OS の画面で選び、renderer はパスを送らず受け取らない |
| KNW-07 | 検索：取り込んだ全文書の本文を検索し、文書名・ページ・前後の抜粋を返す。新しく取り込むと索引を作り直す |
| KNW-08 | 画面とコマンド：「資料」ダイアログ（一覧・検索・取り込み）。コマンド `maginalia.knowledge.open` / `import` / `search`。IPC 4 本（import / list / search / get）は送り主を確かめ、確かめられないときはすべて拒否する |

## 設計

```
apps/desktop/src/features/knowledge/
  manifest.ts                  コマンド（データだけ）
  shared/normalized-document.ts 契約と検査（DOM・Node を使わない）
  shared/ipc-contract.ts       チャネルと結果の型
  shared/preload-api.ts        window.maginalia.knowledge
  main/adapters/*.ts           Markdown・DOCX・PDF の読み取り（Electron を使わない）
  main/knowledge-store.ts      保存・一覧・検索
  main/knowledge-main.ts       IPC と OS のファイル選択
  renderer/*.ts                ダイアログとコマンド登録
```

- アプリ本体への追加は登録の 1 行ずつ（`main.ts`、`preload-api.ts`、`renderer/main.ts`）。
- `unpdf` は ESM のみのため、CommonJS の main から `import()` で読む。配布版に入るよう `scripts/stage-windows-app.mjs` の実行時依存に加えた。NOTICE に記載。

## 確認

- 自動テスト：`src/features/knowledge/**/*.test.ts`（49 件。契約の検査、3 形式の読み取り、保存・冪等・壊れた記録・検索、IPC の拒否、モジュールの境界）。
- コンパイル済みの main（`dist/main`）を Electron の Node で動かし、PDF の取り込みと検索ができることを確認（2026-12-07）。
- Windows 実機：2026-12-07 の実機ノート（ビルド 1037d58）で、Markdown・DOCX・日本語 PDF の取り込み、検索（ページ番号つき）、二重取り込み、偽の PDF の拒否が PASS。手元の本物のファイルでの手動確認は未実施。

## 既知の制限

- スキャン PDF の文字認識（OCR）は 0.2.11 で追加。ただし Windows の実機で NDLOCR-Lite を動かした確認はまだ無い。
- 縦書きの PDF、段組の PDF は文字の層の順番どおりに読むため、読む順番が崩れることがある。
- 取り込んだ資料を原稿から引用する機能、資料の削除は、この版には無い（削除は手でフォルダを消す必要がある）。

## 0.2.11 文字認識（OCR）（#49）

- 機能の略称：OCR（要件 ID の接頭辞）
- 追加バージョン：v0.2.11（plan/31 との照合は未実施。コーディネーター指示で #71 の次に着手、2026-12-07）
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。UI/UX は機能が出揃ってから刷新する。

### 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-OCR-01 エンジン | Reviewer と同じ NDLOCR-Lite 1.3.1（コミット 6feccb2）を使う。設定は Reviewer と同じ `userData/ndlocr.json`（MAGINALIA が書いた管理された設定）を読み、Reviewer の `ocr.py` と同じ検査（設定の作り手・版、配布一覧の SHA-256 と配布元、実行ファイルの場所と SHA-256）を TypeScript で行ってから、シェルを通さずに起動する。新しい部品は同梱しない | 2026-12-07（エージェント案、要確認） |
| D-OCR-02 部品が無いとき | 取り込みは止めない。ページの画像を図と画像ファイルとして保存し、「文字認識を待っている」問題（`ocr-unavailable` / `ocr-failed`）をつけて「一部だけ」にする。部品を入れた後に「資料の文字認識をやり直す」で、取り込み直さずに文字にできる | 2026-12-07（エージェント案、要確認） |
| D-OCR-03 OCR するページ | 文字の層があるページは OCR しない（文字の層を正とする）。文字の層が無く、200×200 画素以上の画像を描いているページだけ、その中で一番大きい画像を OCR する | 2026-12-07（エージェント案、要確認） |
| D-OCR-04 段落のまとめ方 | エンジンが返す行の順番どおりに並べ、ページで一番長い行の 7 割より短く、句点・閉じ括弧などで終わる行で段落を閉じる。縦書き・段組の読む順番はエンジンに任せる | 2026-12-07（エージェント案、要確認） |
| D-OCR-05 やり直しの安全 | 保存してある元のファイルの SHA-256 が記録と違えばやり直さない。新しく読めた文字が無ければ今の内容を変えない。置き換えるときは今のフォルダを `.previous-` に退避してから入れ替え、失敗したら戻す | 2026-12-07（エージェント案、要確認） |

### 要件

| 要件ID | 概要 |
| --- | --- |
| OCR-01 | 画像（PNG・JPEG）を資料として取り込める。形式名 `image`。中身の印（PNG の署名・JPEG の SOI）と拡張子が合わなければ拒否する。画像は図と `assets/page-1.<拡張子>` として必ず残す |
| OCR-02 | 文字の層が無いスキャン PDF のページ（D-OCR-03）は、ページの画像を `assets/page-<n>.png` と図として残し、OCR の結果をそのページの段落にする |
| OCR-03 | NDLOCR-Lite の起動（D-OCR-01）。検査に通らなければ起動せず「使えない」と答える。時間切れ・異常終了・結果が読めない・画像の大きさと合わない・枠が画像の外、は「失敗」と答える。作業は自分の一時フォルダ `maginalia-knowledge-ocr-*` で行い、終わったらそのフォルダだけを消す |
| OCR-04 | OCR の結果は `origin: "ocr"` のついた段落として保存し、来歴に `provenance.ocr`（エンジン・版・コミット・実行日時）を残す。段落のまとめ方は D-OCR-04 |
| OCR-05 | 部品が無い・失敗したとき（D-OCR-02）、取り込みは止めずに画像を残し、ページごとに問題を知らせる |
| OCR-06 | コマンド「資料の文字認識をやり直す（OCR）」（`maginalia.knowledge.ocr`）。文字認識を待っている資料を、保存した元のファイルから読み直す（D-OCR-05）。結果（文字にした・変わらなかった・失敗）を状態欄に出す。IPC `maginalia:knowledge:ocr` は他の 4 本と同じく送り主を確かめる |
| OCR-07 | OCR した文字は他の資料と同じく検索できる。Normalized Document v1 の検査は `image` 形式・`origin`・`provenance.ocr` を受け入れ、形の違うものは信用しない |
| OCR-08 | 独立モジュール：OCR の部品（`main/ocr/`）は Electron を使わない。アプリ本体への追加は `main.ts` で設定のパスを渡す 1 か所だけ |

### 設計

```
apps/desktop/src/features/knowledge/
  main/ocr/ocr-engine.ts       OCR の境界（OcrEngine、画像の大きさ、行→段落）
  main/ocr/ndlocr-engine.ts    NDLOCR-Lite の検査と起動、結果の読み取り
  main/adapters/page-image.ts  ページ画像を図・画像ファイル・OCR 段落にする
  main/adapters/image-adapter.ts PNG・JPEG
  main/adapters/pdf-adapter.ts 文字の層の無いページの画像を取り出す（unpdf extractImages）
  main/knowledge-store.ts      runOcr（やり直し）、publish（退避して置き換え）
```

### 確認

- 自動テスト：`src/features/knowledge/**/*.test.ts` 56 件（うち OCR 15 件：画像の大きさ、段落のまとめ方、NDLOCR の結果の読み取りと拒否、画像・スキャン PDF の取り込み、部品が無い・失敗・例外、やり直しと元ファイルの改変、偽の NDLOCR 実行ファイルでの検査と起動・改変の拒否・異常終了）。
- 実 Electron スモーク `test/knowledge-ocr-smoke.mjs`（`npm run smoke:knowledge-ocr`）13/13 PASS（Linux、2026-12-07）：プロジェクトを開き、画像を取り込む（部品なし → 画像のまま・一部だけ）、やり直し（変わらない）、偽の検査済み NDLOCR を置いてやり直し（文字になり complete）、資料の検索で見つかる。
- Windows 実機で本物の NDLOCR-Lite を動かす確認：未実施（handoff-0.2.11 の実機ノート）。

### 既知の制限

- 本物の NDLOCR-Lite の出力形式は Reviewer の実装に合わせた推定で、Windows 実機では未確認。
- 1 ページに複数の写真がある PDF では、一番大きい画像だけを OCR する。
- 取り込みのたびに OCR を全ページ行うため、ページの多いスキャン PDF は時間がかかる（進み具合の表示はまだ無い）。
