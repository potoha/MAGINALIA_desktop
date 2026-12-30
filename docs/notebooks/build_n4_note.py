"""Generate docs/notebooks/n4-natural-layout-check.ipynb (N4 natural layouts, Windows check).

Run:  python docs/notebooks/build_n4_note.py
The notebook is written with json.dump (nbformat 4, Python kernel) and carries no outputs.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "n4-natural-layout-check.ipynb"

cells = []


def md(text):
    cells.append({"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)})


def code(text):
    cells.append({"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [],
                  "source": text.strip("\n").splitlines(keepends=True)})


md("""
# N4 配置の保存: Windows 実機確認

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルを実行したら
そこで止めて、アプリを目で確認してから先に進みます。(誤って Run All しても、`answers` がすべて NOT VERIFIED の間は
最後の「閉じて後始末」セルは何もせず、アプリと一時フォルダを残します。)

自動のセルは、ビルド・スモーク・vitest を実行し、**使い捨ての隔離プロファイル** (このノートが作る一時フォルダ。
本物の MAGINALIA のデータには触れません) でアプリを起動します。**HUMAN** の表を **マウスだけ** で確認し、
結果を `answers` に書いてください。最後のセルが PASS / FAIL / NOT VERIFIED を表示し、
`n4-natural-layout-check.result.json` をこのノートの隣に保存します。

- worktree や `node_modules` を削除するコードはありません。後始末は、このノートが作った一時フォルダの削除と、このノートが起動したアプリの停止だけです。
- 自動セルの所要時間は数分です。スモークは自分でウィンドウを開いて閉じます。その間はマウスに触れないでください。
  失敗したら 1 回だけ自動でやり直し、両方の終了コードを記録します。
- N4 の範囲外: 別のウィンドウ (N5)、設定の「バージョン情報」(core の準備待ち)、狭い枠で設定の中身がつぶれること (N5 の専用ウィンドウで解消予定)。
""")

code(r'''
# 何をするか: 環境確認 (node/npm、worktree のパス、git のブランチと HEAD) と、以降のセルで使う共通の道具を用意する。何も変更しない。
# 戻し方: 不要。もう一度実行すると、ノート内の自動結果が初期化される。
import json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

NB_DIR = Path.cwd().resolve()
REPO = next((p for p in [NB_DIR, *NB_DIR.parents] if (p / "AGENTS.md").exists() and (p / "apps" / "desktop").is_dir()), None)
assert REPO is not None, "worktree の中 (docs/notebooks) からこのノートを開いてください"
DESKTOP = REPO / "apps" / "desktop"
HELPER = REPO / "docs" / "notebooks" / "n2-isolated-launch.mjs"
RESULT_PATH = REPO / "docs" / "notebooks" / "n4-natural-layout-check.result.json"
STATUSES = ("PASS", "FAIL", "NOT VERIFIED")

RESULTS = {}      # item id -> {"status", "detail"}
STATE = globals().get("STATE") or {"root": None, "seeded": False, "pid": None}  # 再実行しても起動中のアプリを忘れない


def record(item, status, detail=""):
    assert status in STATUSES
    RESULTS[item] = {"status": status, "detail": detail}
    print(f"[{status}] {item}: {detail}")


ANSI = re.compile(r"\x1b\[[0-9;]*m")


def child_env():
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    return env


def run(cmd, cwd, timeout):
    """Run a command, return (exit code, combined output). Never raises on a non-zero exit."""
    try:
        p = subprocess.run(cmd, cwd=str(cwd), env=child_env(), capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=timeout, stdin=subprocess.DEVNULL)
        return p.returncode, ANSI.sub("", (p.stdout or "") + (p.stderr or ""))
    except subprocess.TimeoutExpired as e:
        partial = e.stdout.decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        return None, f"TIMEOUT after {timeout}s\n{partial}"


def tail(text, n=25):
    lines = text.strip().splitlines()
    return "\n".join(lines[-n:])


def pid_is_electron(pid):
    """True only if this pid is alive and is an electron.exe process."""
    code, out = run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], REPO, 30)
    return code == 0 and "electron.exe" in out.lower() and f'"{pid}"' in out


def stop_pid(pid):
    """Stop ONLY the electron process this notebook started (checked by name before killing)."""
    if not pid:
        return "no pid"
    if not pid_is_electron(pid):
        return f"pid {pid} is not running (already closed)"
    code, out = run(["taskkill", "/PID", str(pid), "/T", "/F"], REPO, 60)
    return f"taskkill pid {pid} exit={code}"


def run_with_retry(cmd, cwd, timeout, ok):
    """Run up to twice; retry once only when the first attempt is not ok. Returns (code, out, [exit codes])."""
    codes = []
    for _ in range(2):
        code, out = run(cmd, cwd, timeout)
        codes.append(code)
        if ok(code, out):
            break
    return code, out, codes


def count_lines(out):
    lines = [l for l in out.splitlines() if re.match(r"^(PASS|FAIL|NOT VERIFIED) ", l)]
    n = {s: sum(1 for l in lines if l.startswith(s + " ")) for s in STATUSES}
    return lines, n


def run_smoke(item, script, extra):
    """Run one Electron smoke (it makes and removes its own temp profile). One automatic retry; both exit codes are recorded."""
    def ok(code, out):
        _, n = count_lines(out)
        return code == 0 and n["FAIL"] == 0 and n["PASS"] > 0
    code, out, codes = run_with_retry([NODE, script, *extra], DESKTOP, 1500, ok)
    lines, n = count_lines(out)
    print(tail(out, 12))
    nv = [l for l in lines if l.startswith("NOT VERIFIED ")]
    print("NOT VERIFIED lines:", *nv, sep="\n  ")
    fails = [l for l in lines if l.startswith("FAIL ")][:4]
    status = "PASS" if ok(code, out) else "FAIL"
    detail = (f"exit codes by attempt={codes} (last attempt) PASS={n['PASS']} FAIL={n['FAIL']} NOT VERIFIED={n['NOT VERIFIED']}"
              " (NOT VERIFIED lines are listed above, not counted as failure)")
    if fails:
        detail += " | " + " | ".join(f[:200] for f in fails)
    if status == "FAIL" and not fails:
        detail += " | last output: " + " / ".join(tail(out, 3).splitlines())[:300]
    record(item, status, detail)


NODE = shutil.which("node")
NPM = shutil.which("npm")
NPX = shutil.which("npx")
print("repo     :", REPO)
print("node     :", NODE, run([NODE, "-v"], REPO, 30)[1].strip() if NODE else "MISSING")
print("npm      :", NPM, run([NPM, "-v"], REPO, 60)[1].strip() if NPM else "MISSING")
_, branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], REPO, 30)
_, head = run(["git", "log", "-1", "--format=%h %s"], REPO, 30)
print("branch   :", branch.strip())
print("HEAD     :", head.strip())
has_pw = (REPO / "node_modules" / "playwright-core").exists() or (REPO / "node_modules" / "playwright").exists()
ok = bool(NODE and NPM and NPX and has_pw and (REPO / "node_modules" / "electron").exists())
record("env", "PASS" if ok else "FAIL",
       f"node={bool(NODE)} npm={bool(NPM)} playwright-core={has_pw} electron={(REPO / 'node_modules' / 'electron').exists()} "
       f"branch={branch.strip()} head={head.strip()}  (playwright が無いとき: npm install --no-save playwright-core)")
''')

code(r'''
# 何をするか: worktree で npm run build (main + renderer + vivliostyle)。書き込み先は git 管理外の apps/desktop/dist だけ。1 回失敗したら 1 回だけやり直す。
# 戻し方: 不要 (もう一度実行すれば dist を作り直す)。
code, out, codes = run_with_retry([NPM, "run", "build"], REPO, 900, lambda c, o: c == 0)
print(tail(out, 40))
record("build", "PASS" if code == 0 else "FAIL", f"npm run build exit codes by attempt={codes}")
''')

code(r'''
# 何をするか: smoke:exo-natural (node test/exo-natural-smoke.mjs) を、ビルド済みアプリに対して実行する。
#             スモーク自身が一時プロファイルを作って最後に消す。本物のプロファイルは使わない。
# 戻し方: 不要。
run_smoke("smoke_exo_natural", "test/exo-natural-smoke.mjs", [])
''')

code(r'''
# 何をするか: smoke:exo-natural-theme を実行する。--no-shots を付けるので docs/design の追跡中スクリーンショットは書き換わらない。
#             自前の一時プロファイルで隔離起動し、自分で消す。
# 戻し方: 不要。
run_smoke("smoke_exo_natural_theme", "test/exo-natural-theme-smoke.mjs", ["--no-shots"])
''')

code(r'''
# 何をするか: smoke:exo-natural-export (classic と natural の書き出しプレビューが一致するか) を実行する。自前の一時プロファイルで隔離起動。
# 戻し方: 不要。
run_smoke("smoke_exo_natural_export", "test/exo-natural-export-smoke.mjs", [])
''')

code(r'''
# 何をするか: smoke:exo-natural-dock (パネル、分割、浮かせる、置けない場所、下ペインの高さ) を実行する。
#             --shots を付けないので docs/design の追跡中の画像は書き換わらない (前後の git status で確認する)。
# 戻し方: 不要。
def design_status():
    return run(["git", "status", "--porcelain", "--", "docs/design"], REPO, 60)[1].strip()
before = design_status()
run_smoke("smoke_exo_natural_dock", "test/exo-natural-dock-smoke.mjs", [])
after = design_status()
record("design_untouched", "PASS" if before == after else "FAIL", f"docs/design の git status 前後: {before!r} -> {after!r}")
''')

code(r'''
# 何をするか: 配置のスモーク 2 本 (Project ごとの保存・再起動・壊れたファイル、名前つきの配置・設定・書き出しと読み込み) を続けて実行する。
#             自前の一時プロファイルで隔離起動し、自分で消す。
# 戻し方: 不要。
run_smoke("smoke_exo_natural_layout", "test/exo-natural-layout-smoke.mjs", [])
run_smoke("smoke_exo_natural_workspaces", "test/exo-natural-workspaces-smoke.mjs", [])
''')

code(r'''
# 何をするか: 関連する vitest (exo/natural, exo-protocol, exo, exo-storage, settings-panel, command-romaji, application-menu, theme) を実行する。読み取りのみ。
# 戻し方: 不要。
FILTERS = ["exo/natural", "exo-protocol", "exo", "exo-storage", "settings-panel", "command-romaji", "application-menu", "theme"]
code, out = run([NPX, "vitest", "run", "--config", "vitest.config.mts", *FILTERS], DESKTOP, 1200)
print(tail(out, 14))
summary = next((l.strip() for l in out.splitlines() if re.match(r"^\s*Tests\s", l)), "")
failed = [l.strip() for l in out.splitlines() if re.match(r"^\s*(FAIL|×)\s", l)][:4]
record("vitest", "PASS" if code == 0 else "FAIL", f"exit={code} {summary}" + (" | " + " | ".join(failed) if failed else ""))
''')

md('''
## HUMAN: アプリを開く (natural・隔離プロファイル)

次のセルは、一時フォルダを 1 つ作り、その中に見本の Project を 3 つ (`Documents` の `研究A`・`研究B`・`研究C`) 置き、
natural を選んだ状態でアプリを起動して返ります。`研究A` のパスは **クリップボードにコピー** します (今の中身は上書きされます)。
起動済みのアプリがあれば二重には起動しません。**アプリを閉じたあとでこのセルをもう一度実行すると、同じデータのまま起動し直します** (L2 で使います)。

**ここで Run All をやめてください。** 下の表を確認してから、`answers` のセルに進みます。
''')

code(r'''
# 何をするか: 一時フォルダを作り、natural を選んで見本の Project を置き、アプリを起動する。PID を覚え、Project のパスをクリップボードに入れる。
# 戻し方: 最後の「閉じて後始末」セルが、この PID だけを止め、この一時フォルダだけを消す。
if STATE["root"] is None:
    STATE["root"] = tempfile.mkdtemp(prefix="n4-natural-check-")
    STATE["seeded"] = False
root = STATE["root"]
projects = {n: Path(root).resolve() / "Documents" / n for n in ("研究A", "研究B", "研究C")}
project = projects["研究A"]
if not STATE["seeded"]:
    code, out = run([NODE, str(HELPER), "seed", root], REPO, 300)
    print(tail(out, 8))
    try:
        seed = json.loads(out.strip().splitlines()[-1])
    except Exception:
        seed = {}
    STATE["seeded"] = code == 0 and bool(seed.get("naturalUp"))
    if STATE["seeded"]:
        for n, folder in projects.items():
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{n}の原稿.md").write_text(f"# {n}\n\n## はじめに\n\n{n} の本文です。\n", encoding="utf-8", newline="\n")
    record("seed_natural", "PASS" if STATE["seeded"] else "FAIL", f"exit={code} seed={seed} (隔離プロファイルで natural を選び、見本の Project を置く)")
if STATE["seeded"] and not (STATE["pid"] and pid_is_electron(STATE["pid"])):
    code, out = run([NODE, str(HELPER), "spawn", root], REPO, 120)
    try:
        STATE["pid"] = json.loads(out.strip().splitlines()[-1])["pid"]
    except Exception:
        STATE["pid"] = None
    time.sleep(8)
    alive = bool(STATE["pid"]) and pid_is_electron(STATE["pid"])
    record("launch_alive", "PASS" if alive else "FAIL", f"pid={STATE['pid']} 起動 8 秒後に electron のプロセスが生きている={alive}; profile={root}")
elif STATE["seeded"]:
    print("起動済みのアプリがあります (pid", STATE["pid"], ")。そのまま確認してください。")
if STATE["seeded"]:
    clip = subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:N4_CLIP"],
                          env={**child_env(), "N4_CLIP": str(project)}, capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    print("見本の Project のパス (クリップボードにコピー" + ("済み" if clip.returncode == 0 else "に失敗。下の行を選んでコピー") + "):")
    print(project)
    print("ほかの見本:", projects["研究B"], "/", projects["研究C"])
''')

md('''
### HUMAN: L1 から L7 (マウスだけ。上から順に)

ウィンドウは **最大化** して見てください。Project は、左の「ファイル」パネルの「Project を開く」で開きます
(1 回目は「フォルダー:」の欄に貼り付け。2 回目からは同じ場所に `研究B`・`研究C` が並んでいます)。
「配置」は、上の「表示 ▾」→「配置」に重ねると横に開きます。

| id | 手順 | 完了条件 |
|---|---|---|
| L1 | `研究A` を開き、「執筆の記録」の枠の「操作 ▾」→「このパネルを閉じる」。次に `研究B` を開き、「見出し」を同じように閉じる。もう一度 `研究A` を開く | A では「執筆の記録」だけ、B では「見出し」だけが無い。互いに混ざらない |
| L2 | 右上の × でアプリを閉じ、上の「アプリを開く」のセルをもう一度実行する。`研究A` と `研究B` を開く | 閉じる前と同じ配置で開く |
| L3 | 「表示 ▾」→「配置」→「原稿だけ」。次に同じ場所の「執筆」 | 1 回ずつ選ぶだけで行き来できる。今の配置に ✓ が付く。原稿は開いたまま |
| L4 | 枠の幅を変えるなど好きに並べ、「配置」→「今の配置を保存…」で名前を付ける。「配置」→「配置を管理…」で名前を変え、最後に削除する | 一覧に出て、切り替えられる。名前の変更と削除 (確認が出る) ができる。同梱の 4 つには名前の変更と削除が無い |
| L5 | 「配置」→「引用集め」→ もう一度「配置」→「今の配置を既定にする」。`研究C` を開く | まだ開いたことのない `研究C` が「引用集め」の並びで開く |
| L6 | 「設定」→ 左の「配置」→「JSON で書き出す…」でデスクトップなどに保存。「配置」→「原稿だけ」に切り替え、設定の「JSON から読み込む…」で保存したファイルを選ぶ。最後に画面の下の「元に戻す」を押す (保存したファイルはあとで消してかまいません) | 読み込む前に「今の配置を置き換えます」と確認が出る。読み込むと書き出したときの並びになり、「元に戻す」で「原稿だけ」に戻る |
| L7 | `研究C` を開いたままで、下の「壊れたファイルを置く」のセルを実行してから、`研究B` を開く。押すと消える知らせを消し、`研究A` → `研究B` と開き直す | 既定の配置で開き、下に「配置のファイルが読めなかったので…」と 1 回だけ出る。開き直しても、もう出ない |
| L8 | ほかに気づいたこと (自由記述) | 変なところがなければ PASS |
''')

code(r'''
# 何をするか: L7 用。見本の `研究B` の配置のファイルを、わざと壊れた中身に置き換える (このノートの一時フォルダの中だけ)。
# 戻し方: 不要 (アプリが元のファイルを layout.broken-日時.json に残し、既定の配置で開く)。
assert STATE["root"], "先に「アプリを開く」のセルを実行してください"
target = Path(STATE["root"]).resolve() / "Documents" / "研究B" / ".maginalia" / "exo" / "natural" / "layout.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text("{ こわれた", encoding="utf-8")
print("壊れたファイルを置きました。アプリで 研究B を開いてください。")
''')

code(r'''
# 何をするか: L7 の後に実行。壊れたファイルが別の名前で残っているかを調べる (読むだけ)。
# 戻し方: 不要。
folder = Path(STATE["root"]).resolve() / "Documents" / "研究B" / ".maginalia" / "exo" / "natural" if STATE["root"] else None
kept = sorted(p.name for p in folder.glob("layout.broken-*.json")) if folder and folder.exists() else []
record("broken_kept", "PASS" if len(kept) == 1 else ("NOT VERIFIED" if not kept else "FAIL"), f"残ったファイル: {kept}")
''')

md('''
### HUMAN: 結果を書く

`"NOT VERIFIED"` を `"PASS"` か `"FAIL"` に書き換えて、このセルを実行します。見たことは `comments` に書けます (空のままでかまいません)。
''')

code(r'''
# 何をするか: 人間が確認結果を書く欄。右側の言葉だけを書き換えて実行する。ノートの外には何も変更しない。
# 戻し方: 値を "NOT VERIFIED" に戻す。
answers = {
    "L1": "NOT VERIFIED",  # Project ごとに別の配置になる
    "L2": "NOT VERIFIED",  # 閉じて開き直しても同じ配置
    "L3": "NOT VERIFIED",  # 「原稿だけ」と「執筆」を行き来できる
    "L4": "NOT VERIFIED",  # 名前を付けて保存・変更・削除
    "L5": "NOT VERIFIED",  # 既定にすると、新しい Project がその配置で開く
    "L6": "NOT VERIFIED",  # JSON の書き出し・読み込み・元に戻す
    "L7": "NOT VERIFIED",  # 壊れたファイルでも開き、知らせは 1 回
    "L8": "NOT VERIFIED",  # ほかに気づいたこと
}
comments = {
    "L1": "", "L2": "", "L3": "", "L4": "", "L5": "", "L6": "", "L7": "", "L8": "",
}
print({k: v for k, v in answers.items()})
''')

code(r'''
# 何をするか: このノートが起動したアプリ (PID を覚えていて electron.exe のもの) を止め、このノートが作った一時フォルダだけを消す。
#             `answers` がすべて NOT VERIFIED の間は何もしない (Run All でアプリが閉じないための安全策)。
#             確認せずに片付けたいときだけ FORCE_CLOSE = True にする。
# 戻し方: なし (使い捨てのプロファイル)。もう一度起動セルを実行すれば、新しいものができる。
FORCE_CLOSE = False
if not FORCE_CLOSE and all(v == "NOT VERIFIED" for v in answers.values()):
    print("answers がまだ書かれていないので、閉じません。アプリを確認して answers を書いてから、もう一度このセルを実行してください。")
else:
    print("pid", stop_pid(STATE["pid"]))
    time.sleep(3)
    root = STATE["root"]
    if root:
        rp = Path(root).resolve()
        tmp = Path(tempfile.gettempdir()).resolve()
        if rp.parent == tmp and rp.name.startswith("n4-natural-check-") and rp != REPO and REPO not in rp.parents:
            shutil.rmtree(rp, ignore_errors=True)
            print("removed temp dir:", rp, "| exists now:", rp.exists())
            if not rp.exists():
                STATE.update(root=None, seeded=False, pid=None)
        else:
            print("消さずに止めました (このノートの一時フォルダではない):", rp)
    else:
        print("このノートが作った一時フォルダはありません")
''')

code(r'''
# 何をするか: 自動の結果と `answers` をまとめ、項目ごとに PASS / FAIL / NOT VERIFIED を表示して、JSON
#             (UTF-8、ensure_ascii=False、NUL なし) を docs/notebooks/n4-natural-layout-check.result.json に保存する (git 管理外)。
# 戻し方: その JSON ファイルを消して、もう一度実行すれば作り直せる。
AUTO_ITEMS = ["env", "build", "smoke_exo_natural", "smoke_exo_natural_theme", "smoke_exo_natural_export",
              "smoke_exo_natural_dock", "smoke_exo_natural_layout", "smoke_exo_natural_workspaces", "design_untouched", "vitest",
              "seed_natural", "launch_alive", "broken_kept"]
items = []
for k in AUTO_ITEMS:
    r = RESULTS.get(k)
    items.append({"id": k, "kind": "auto", "status": r["status"] if r else "NOT VERIFIED",
                  "detail": r["detail"] if r else "cell not run"})
for k, v in answers.items():
    st = str(v).strip().upper()
    note = comments.get(k, "")
    if st not in STATUSES:
        st, note = "NOT VERIFIED", f"invalid status {v!r}; {note}"
    entry = {"id": k, "kind": "human", "status": st, "detail": note}
    items.append(entry)
for it in items:
    print(f"{it['status']:<13} {it['id']:<26} {it.get('title', '')} {it['detail'][:110]}")
counts = {s: sum(1 for i in items if i["status"] == s) for s in STATUSES}
print("TOTAL", counts)
payload = {"schemaVersion": 1, "note": "N4 natural layout check", "repo_head": head.strip(), "counts": counts, "items": items}
text = json.dumps(payload, ensure_ascii=False, indent=2)
assert "\x00" not in text
RESULT_PATH.write_text(text + "\n", encoding="utf-8", newline="\n")
print("saved:", RESULT_PATH)
''')

nb = {
    "cells": cells,
    "metadata": {
        "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
        "language_info": {"name": "python"},
    },
    "nbformat": 4,
    "nbformat_minor": 5,
}
for i, c in enumerate(nb["cells"]):
    c["id"] = f"n4-{i:02d}"
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump(nb, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("wrote", OUT)
