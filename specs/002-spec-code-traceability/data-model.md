# Data Model

## 要件
| 項目 | 規則 |
|---|---|
| ID | `ABC-01`。仕様書全体で 1 つ。再利用しない |
| 状態 | 索引の「未着手 / 実装済み / 検証済み / 廃止」。この作業では上げない |
| 関連コード | 1 件以上。`path`（`symbol`） |
| テスト | `path`（ID を名指しする）か `NOT VERIFIED（理由・確認方法）` |

## 書き方

見出し型：

```markdown
### ABC-01 題
- 受け入れ条件：…
- 関連コード：`renderer/foo.ts`（`doFoo`）
- テスト：`renderer/foo.test.ts`
```

一部だけ確かめる場合：`- テスト：`renderer/foo.test.ts`。NOT VERIFIED：Windows の実機の操作`

表型（末尾）：

```markdown
## 対応
| ID | 関連コード | テスト |
| --- | --- | --- |
| ABC-01 | `renderer/foo.ts`（`doFoo`） | `renderer/foo.test.ts` |
```

## パスの解決順
リポジトリ直下 → `apps/desktop/src/` → `apps/desktop/` → `sidecars/reviewer/` → `sidecars/reviewer/src/marginalia_reviewer/`。2 つ以上に当たる場合と、ワイルドカードは誤り。

## 検査の対象
- すべての仕様書：索引の漏れ、ID の重複、行番号の参照。
- `TRACED_SPECS` に入れた仕様書：欄の有無、ファイルと記号の実在、テストの名指し。一覧は増やすだけ。
- 除外：廃止した要件、MPJ。
