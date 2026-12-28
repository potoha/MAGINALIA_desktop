"""Generate docs/notebooks/n2-natural-theme-check.ipynb (N2 natural theme, Windows check).

Run:  python docs/notebooks/build_n2_note.py
The notebook is written with json.dump (nbformat 4, Python kernel) and carries no outputs.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "n2-natural-theme-check.ipynb"

cells = []


def md(text):
    cells.append({"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)})


def code(text):
    cells.append({"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [],
                  "source": text.strip("\n").splitlines(keepends=True)})


md("""
# N2 natural テーマ: Windows 実機確認

上のセルから順に実行してください。自動のセルは、ビルド・スモーク・vitest を実行し、**使い捨ての隔離プロファイル**
(このノートが作る一時フォルダ。本物の MAGINALIA のデータには触れません) でアプリを起動します。
**HUMAN** と書いたところだけ、アプリを目で見て `answers` に書いてください。最後のセルが項目ごとに
PASS / FAIL / NOT VERIFIED を表示し、`n2-natural-theme-check.result.json` をこのノートの隣に保存します。

- worktree や `node_modules` を削除するコードはありません。後始末は、このノートが作った一時フォルダの削除と、このノートが起動したアプリの停止だけです。
- 自動セルの所要時間は、全部で約 2 分 (このマシンでの実測。環境により数分)。スモークの最初の起動で稀にウィンドウが閉じることがあるため、失敗したら 1 回だけ自動でやり直し、両方の終了コードを記録します。
- 人間操作のセルは待ちません (起動して返ります)。`answers` を書かずに最後まで実行すると、その項目は NOT VERIFIED のまま集計されます。
""")

code(r'''
# 何をするか: 環境確認 (node/npm、worktree のパス、git のブランチと HEAD) と、以降のセルで使う共通の道具を用意する。何も変更しない。
# 戻し方: 不要。もう一度実行すると、ノート内の結果が初期化される。
import json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

NB_DIR = Path.cwd().resolve()
REPO = next((p for p in [NB_DIR, *NB_DIR.parents] if (p / "AGENTS.md").exists() and (p / "apps" / "desktop").is_dir()), None)
assert REPO is not None, "worktree の中 (docs/notebooks) からこのノートを開いてください"
DESKTOP = REPO / "apps" / "desktop"
HELPER = REPO / "docs" / "notebooks" / "n2-isolated-launch.mjs"
RESULT_PATH = REPO / "docs" / "notebooks" / "n2-natural-theme-check.result.json"
STATUSES = ("PASS", "FAIL", "NOT VERIFIED")

RESULTS = {}      # item id -> {"status", "detail"}
STATE = {"root": None, "seeded": False, "pid": None, "restart_pid": None}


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
# 何をするか: 関連する vitest (exo/natural, exo-scale, theme, export-preview, export-pdf, cm6-editor, settings-panel,
#             command-romaji, application-menu) を実行する。読み取りのみ。
# 戻し方: 不要。
FILTERS = ["exo/natural", "exo-scale", "theme", "export-preview", "export-pdf", "cm6-editor", "settings-panel",
           "command-romaji", "application-menu"]
code, out = run([NPX, "vitest", "run", "--config", "vitest.config.mts", *FILTERS], DESKTOP, 1200)
print(tail(out, 14))
summary = next((l.strip() for l in out.splitlines() if re.match(r"^\s*Tests\s", l)), "")
failed = [l.strip() for l in out.splitlines() if re.match(r"^\s*(FAIL|×)\s", l)][:4]
record("vitest", "PASS" if code == 0 else "FAIL", f"exit={code} {summary}" + (" | " + " | ".join(failed) if failed else ""))
''')

md("""
## HUMAN: アプリを開く (natural・紙テーマ・隔離プロファイル)

次のセルは、新しい一時フォルダを 1 つ作り、使い捨ての隔離ルート (userData・Documents・Downloads をすべてその中に置く) として用意します。
自動で一度起動して natural を選び、そのあと人間用にもう一度起動して返ります。アプリのウィンドウは自動で開きます。
このセルを 2 回実行しても、起動済みのアプリがあれば二重には起動しません。
下の A1 から A6 を **マウスだけ** で確認し、そのあとのセルを実行してください。
""")

code(r'''
# 何をするか: 一時フォルダを 1 つ作り (tempfile.mkdtemp)、natural を選んだ状態にして、アプリを起動する。起動したアプリの PID を覚える。
# 戻し方: 「閉じる」セルが、この PID だけを止める。「後始末」セルが、この一時フォルダだけを消す。
if STATE["root"] is None:
    STATE["root"] = tempfile.mkdtemp(prefix="n2-natural-check-")
root = STATE["root"]
if not STATE["seeded"]:
    code, out = run([NODE, str(HELPER), "seed", root], REPO, 300)
    print(tail(out, 8))
    try:
        seed = json.loads(out.strip().splitlines()[-1])
    except Exception:
        seed = {}
    STATE["seeded"] = code == 0 and bool(seed.get("naturalUp"))
    record("seed_natural", "PASS" if STATE["seeded"] else "FAIL",
           f"exit={code} seed={seed} (隔離プロファイルの初回起動で natural を選ぶ。テーマは builtin.paper のはず)")
if STATE["seeded"] and not (STATE["pid"] and pid_is_electron(STATE["pid"])):
    code, out = run([NODE, str(HELPER), "spawn", root], REPO, 120)
    try:
        STATE["pid"] = json.loads(out.strip().splitlines()[-1])["pid"]
    except Exception:
        STATE["pid"] = None
    time.sleep(8)
    alive = bool(STATE["pid"]) and pid_is_electron(STATE["pid"])
    record("launch_alive", "PASS" if alive else "FAIL", f"pid={STATE['pid']} 起動 8 秒後に electron のプロセスが生きている={alive}; profile={root}")
    print("アプリのウィンドウを見てください。")
elif STATE["seeded"]:
    print("起動済みのアプリがあります (pid", STATE["pid"], ")。そのまま確認してください。")
''')

md("""
### HUMAN: A1 から A6 (マウスだけ。確認するのは、上のセルが開いたアプリ)

| id | 手順 | 完了条件 | 戻し方 |
|---|---|---|---|
| A1 | ウィンドウを見る。natural の画面でなければ、設定の「画面」で natural を選ぶ | natural の画面 (上のバー、タブ) が出る | 「画面」で classic に戻す |
| A2 | メニュー「表示」の「文字とボタンの大きさを切り替える」を押す。もう一度押す | 上のバー・タブ・ボタンが大きくなり、2 回目で戻る | もう一度押して「ふつう」に戻す |
| A3 | 設定パネルの「画面」で「文字とボタンの大きさ」を「大きめ」、次に「ふつう」にする | 選んだとおりに大きさが変わり、戻る | 「ふつう」にしておく (A7 では一度「大きめ」にする) |
| A4 | 設定のテーマを 紙、古書、夜、墨 の順に変える | バー・パネル・タブ・ドラッグの案内線・ボタンがテーマと一緒に変わる。夜に白い部品が残らない | 紙に戻す |
| A5 | バー、タブ、ボタン、エディターの日本語を見る | 文字が崩れない。使われていると思う書体 (Noto Sans JP、游ゴシック など) を `font` に書く | なし |
| A6 | 「画面」で classic に戻して見た目を確認する。classic と natural のそれぞれで、原稿をエクスポートのプレビュー (「プレビュー」) で開く | classic は以前と同じ見た目。プレビューは classic と natural で同じ | 「画面」で natural に戻す |
""")

code(r'''
# 何をするか: このノートが起動したアプリだけを止める (PID を覚えていて、electron.exe であることを確認してから止める)。
#             すでに自分で閉じていれば何もしない。A1 から A6 のあとに実行する。
# 戻し方: 下の「再起動」セルが、同じ隔離プロファイルでもう一度開く。
print(stop_pid(STATE["pid"]))
time.sleep(3)
print("まだ生きている:", bool(STATE["pid"]) and pid_is_electron(STATE["pid"]))
''')

md("""
### HUMAN: A7 (完全に終了して起動し直したあとも大きさ設定が残る)

上の「閉じる」セルを実行する **前に**、アプリで「文字とボタンの大きさ」を「大きめ」にしてください。
そのあと「閉じる」セルを実行します (これが完全終了です。自分でウィンドウを閉じた場合は、タスクマネージャーに残っていないことも確認)。
続けて下の再起動セルを実行します。完了条件: 起動し直したアプリが、natural のままで、「大きめ」のままであること。
確認したら、好みで「ふつう」に戻してください。
""")

code(r'''
# 何をするか: 同じ隔離プロファイルでアプリをもう一度起動し (最初のアプリが終わっているときだけ)、新しい PID を覚える。
# 戻し方: 「後始末」セルが、この PID を止め、一時フォルダを消す。
if not STATE["seeded"]:
    record("restart_alive", "NOT VERIFIED", "起動セルが完了していないため再起動していない")
elif STATE["pid"] and pid_is_electron(STATE["pid"]):
    print("最初のアプリがまだ動いています。「閉じる」セルを実行するか、アプリを終了してからやり直してください。")
    record("restart_alive", "NOT VERIFIED", "最初のアプリが動いたままだったため、再起動していない")
else:
    code, out = run([NODE, str(HELPER), "spawn", STATE["root"]], REPO, 120)
    try:
        STATE["restart_pid"] = json.loads(out.strip().splitlines()[-1])["pid"]
    except Exception:
        STATE["restart_pid"] = None
    time.sleep(8)
    alive = bool(STATE["restart_pid"]) and pid_is_electron(STATE["restart_pid"])
    record("restart_alive", "PASS" if alive else "FAIL", f"pid={STATE['restart_pid']} alive={alive}")
    print("アプリのウィンドウで A7 を確認してください。")
''')

md("""
### HUMAN: `answers` を書く

値は `"PASS"`、`"FAIL"`、`"NOT VERIFIED"` (初期値) のどれか。見たことは `comment` に書きます。
A5 には `font` もあります。A8 は自由記述です (特に気づいたことがなければ `"NOT VERIFIED"` のまま、「変なところなし」なら `"PASS"`)。
辞書を書き換えて実行してください。変えたらもう一度実行します。
""")

code(r'''
# 何をするか: 人間が確認結果を書く欄。値を書き換えて実行する。ノートの外には何も変更しない。
# 戻し方: 値を "NOT VERIFIED" に戻す。
answers = {
    "A1": {"title": "natural の画面が出る", "status": "NOT VERIFIED", "comment": ""},
    "A2": {"title": "「表示」メニューの「文字とボタンの大きさを切り替える」で大きさが変わり、戻る", "status": "NOT VERIFIED", "comment": ""},
    "A3": {"title": "設定パネル「画面」で大きさを選べる", "status": "NOT VERIFIED", "comment": ""},
    "A4": {"title": "紙・古書・夜・墨でテーマが一緒に変わり、夜に白い部品が残らない", "status": "NOT VERIFIED", "comment": ""},
    "A5": {"title": "日本語が崩れず出る (使われた書体を font に)", "status": "NOT VERIFIED", "comment": "", "font": ""},
    "A6": {"title": "classic に戻すと以前と同じ見た目。natural と classic で書き出しプレビューが同じ", "status": "NOT VERIFIED", "comment": ""},
    "A7": {"title": "アプリを完全終了して起動し直したあとも大きさ設定が残る", "status": "NOT VERIFIED", "comment": ""},
    "A8": {"title": "ほかに気づいたこと (自由記述)", "status": "NOT VERIFIED", "comment": ""},
}
''')

code(r'''
# 何をするか: このノートが起動したアプリを止め、このノートが作った一時フォルダだけを消す。
#             消す前に、システムの一時フォルダ直下で名前が n2-natural-check- で始まることを確認する。worktree と node_modules には触れない。
# 戻し方: なし (使い捨てのプロファイル)。もう一度起動セルを実行すれば、新しいものができる。
for key in ("pid", "restart_pid"):
    print(key, stop_pid(STATE[key]))
time.sleep(3)
root = STATE["root"]
if root:
    rp = Path(root).resolve()
    tmp = Path(tempfile.gettempdir()).resolve()
    if rp.parent == tmp and rp.name.startswith("n2-natural-check-") and rp != REPO and REPO not in rp.parents:
        shutil.rmtree(rp, ignore_errors=True)
        print("removed temp dir:", rp, "| exists now:", rp.exists())
        STATE["root"] = None
        STATE["seeded"] = False
    else:
        print("消さずに止めました (このノートの一時フォルダではない):", rp)
else:
    print("このノートが作った一時フォルダはありません")
''')

code(r'''
# 何をするか: 自動の結果と `answers` をまとめ、項目ごとに PASS / FAIL / NOT VERIFIED を表示して、JSON
#             (UTF-8、ensure_ascii=False、NUL なし) を docs/notebooks/n2-natural-theme-check.result.json に保存する (git 管理外)。
# 戻し方: その JSON ファイルを消して、もう一度実行すれば作り直せる。
AUTO_ITEMS = ["env", "build", "smoke_exo_natural", "smoke_exo_natural_theme", "smoke_exo_natural_export", "vitest",
              "seed_natural", "launch_alive", "restart_alive"]
items = []
for k in AUTO_ITEMS:
    r = RESULTS.get(k)
    items.append({"id": k, "kind": "auto", "status": r["status"] if r else "NOT VERIFIED",
                  "detail": r["detail"] if r else "cell not run"})
for k, v in answers.items():
    st = v.get("status")
    note = v.get("comment", "")
    if st not in STATUSES:
        st, note = "NOT VERIFIED", f"invalid status {v.get('status')!r}; {note}"
    entry = {"id": k, "kind": "human", "title": v.get("title", ""), "status": st, "detail": note}
    if "font" in v:
        entry["font"] = v["font"]
    items.append(entry)
for it in items:
    print(f"{it['status']:<13} {it['id']:<26} {it.get('title', '')} {it['detail'][:110]}")
counts = {s: sum(1 for i in items if i["status"] == s) for s in STATUSES}
print("TOTAL", counts)
payload = {"schemaVersion": 1, "note": "N2 natural theme check", "repo_head": head.strip(), "counts": counts, "items": items}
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
    c["id"] = f"n2-{i:02d}"
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump(nb, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("wrote", OUT)
