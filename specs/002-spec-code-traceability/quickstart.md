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
