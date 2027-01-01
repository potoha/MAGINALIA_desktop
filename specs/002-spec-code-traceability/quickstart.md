# Quickstart: 確かめ方

## 準備
PowerShell で、一時フォルダを長い名前にする。

```powershell
$env:TEMP = "$env:USERPROFILE\AppData\Local\Temp"; $env:TMP = $env:TEMP
```

## 全テスト
```powershell
npm run typecheck
```
```powershell
npm test
```
```powershell
Set-Location sidecars/reviewer; uv run --frozen --extra test python -m pytest -q
```
期待：変更前の基準（research.md R6）より失敗が増えない。

## 検査が効くこと
次を 1 つずつ行い、毎回戻す。それぞれ要件 ID を挙げて失敗する。
1. 仕様書の記号名を 1 文字変える。
2. `specs/index.md` の要件の行を 1 つ消す。
3. 仕様書の参照に `:12` を足す。

```powershell
npm test --workspace @maginalia/desktop -- spec-command-coverage
```

## 逆引き
```powershell
node apps/desktop/scripts/spec-trace.mjs renderer/autosave-coordinator.ts
```
期待：そのファイルを挙げる要件 ID（例：PRJ-08）が出る。

## 使い勝手が変わらないこと
```powershell
git diff --stat main
```
期待：変更は仕様書、テスト、`apps/desktop/scripts/spec-trace.*` だけ。

## 結果（2027-01-01）
件数は `spec-trace.mjs` の `readRequirements` で数えた（廃止と MPJ を除く）。

- 有効な要件：421
- コードあり：421
- テストの名指しあり：415
- NOT VERIFIED を書いた要件：243（うちテストの名指しもある 237、NOT VERIFIED だけ 6）
- どちらも無い：0
- 行番号の参照：0。索引の漏れ：0。`checkRequirement` の指摘：0

| 基準 | 判定 | 根拠 |
| --- | --- | --- |
| SC-001 コードの場所がある要件が 100% | PASS | 421/421 |
| SC-002 テストの名指しか NOT VERIFIED の理由が 100% | PASS | 421/421。原稿の保存・引用・書架・同期で「自動で確かめられるものはすべてテストあり」の部分は、T014〜T033 の完了を根拠にし、今回は読み直していない。名指しのあるテストには失敗しているものがある（findings.md） |
| SC-003 行番号の参照が 0 件 | PASS | 0 件 |
| SC-004 索引の漏れが 0 件 | PASS | 0 件 |
