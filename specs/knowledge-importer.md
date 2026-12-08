# 資料の取り込み（Knowledge Importer：Markdown・DOCX・テキスト PDF）

- 機能の略称：KNW（要件 ID の接頭辞）
- 追加バージョン：v0.2.4
- 計画：MAGINALIA_IDE `plan/31_V0_2_X_RELEASE_SEQUENCE.md`（0.2.4 = 書き出し設定の拡張 #127 と標準の Knowledge Importer #34）。Issue #47（Normalized Document の契約）と #48（Markdown・DOCX・テキスト PDF の取り込み）。スキャン PDF の文字認識（OCR）#49 は後の版。
- 範囲の決定（Product Owner、2026-12-06）：0.2.4 は #127 と #47・#48。
- 実装ブランチ：`claude/project-thread-22kgcb`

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

- スキャン PDF の文字認識（OCR）は #49（後の版）。
- 縦書きの PDF、段組の PDF は文字の層の順番どおりに読むため、読む順番が崩れることがある。
- 取り込んだ資料を原稿から引用する機能、資料の削除は、この版には無い（削除は手でフォルダを消す必要がある）。
