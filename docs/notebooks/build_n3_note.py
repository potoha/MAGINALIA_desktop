"""Generate docs/notebooks/n3-natural-dock-check.ipynb (N3 natural dock, Windows check).

Run:  python docs/notebooks/build_n3_note.py
The notebook is written with json.dump (nbformat 4, Python kernel) and carries no outputs.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "n3-natural-dock-check.ipynb"

cells = []


def md(text):
    cells.append({"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)})


def code(text):
    cells.append({"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [],
                  "source": text.strip("\n").splitlines(keepends=True)})


md("""
# N3 natural ドック: Windows 実機確認 (PR #198)

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルを実行したら
そこで止めて、アプリを目で確認してから先に進みます。(誤って Run All しても、`answers` がすべて NOT VERIFIED の間は
最後の「閉じて後始末」セルは何もせず、アプリと一時フォルダを残します。)

自動のセルは、ビルド・スモーク・vitest を実行し、**使い捨ての隔離プロファイル** (このノートが作る一時フォルダ。
本物の MAGINALIA のデータには触れません) でアプリを起動します。**HUMAN** の表を **マウスだけ** で確認し、
結果を `answers` に書いてください。最後のセルが PASS / FAIL / NOT VERIFIED を表示し、
`n3-natural-dock-check.result.json` をこのノートの隣に保存します。

- worktree や `node_modules` を削除するコードはありません。後始末は、このノートが作った一時フォルダの削除と、このノートが起動したアプリの停止だけです。
- 自動セルの所要時間は数分です。スモークは自分でウィンドウを開いて閉じます。その間はマウスに触れないでください。
  失敗したら 1 回だけ自動でやり直し、両方の終了コードを記録します。
- N3 の範囲外: 配置の保存 (N4。再起動すると初期配置)、取り込み・確認の画面 (N5)、一部のメニュー名とボタン名が英語のままなのは既知です。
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
RESULT_PATH = REPO / "docs" / "notebooks" / "n3-natural-dock-check.result.json"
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
#             --shots を付けないので docs/design/n3-screens の追跡中の画像は書き換わらない (前後の git status で確認する)。
# 戻し方: 不要。
def design_status():
    return run(["git", "status", "--porcelain", "--", "docs/design"], REPO, 60)[1].strip()
before = design_status()
run_smoke("smoke_exo_natural_dock", "test/exo-natural-dock-smoke.mjs", [])
after = design_status()
record("design_untouched", "PASS" if before == after else "FAIL", f"docs/design の git status 前後: {before!r} -> {after!r}")
''')

code(r'''
# 何をするか: 関連する vitest (exo/natural, exo-protocol, exo, cm6-editor, command-romaji, application-menu, theme) を実行する。読み取りのみ。
# 戻し方: 不要。
FILTERS = ["exo/natural", "exo-protocol", "exo", "cm6-editor", "command-romaji", "application-menu", "theme"]
code, out = run([NPX, "vitest", "run", "--config", "vitest.config.mts", *FILTERS], DESKTOP, 1200)
print(tail(out, 14))
summary = next((l.strip() for l in out.splitlines() if re.match(r"^\s*Tests\s", l)), "")
failed = [l.strip() for l in out.splitlines() if re.match(r"^\s*(FAIL|×)\s", l)][:4]
record("vitest", "PASS" if code == 0 else "FAIL", f"exit={code} {summary}" + (" | " + " | ".join(failed) if failed else ""))
''')

md('''
## HUMAN: アプリを開く (natural・隔離プロファイル)

次のセルは、一時フォルダを 1 つ作り、その中に見本の Project (`Documents/研究プロジェクト` の `本稿.md` と `メモ.md`。
`本稿.md` には未解決の引用が 1 つ入っています) を置き、natural を選んだ状態でアプリを起動して返ります。
見本 Project のパスは **クリップボードにコピー** します (今のクリップボードの中身は上書きされます)。
2 回実行しても、起動済みのアプリがあれば二重には起動しません。アプリを閉じてしまったら、このセルをもう一度実行します。

**ここで Run All をやめてください。** 下の表を確認してから、`answers` のセルに進みます。
''')

code(r'''
# 何をするか: 一時フォルダを作り、natural を選んで見本の Project を置き、アプリを起動する。PID を覚え、Project のパスをクリップボードに入れる。
# 戻し方: 最後の「閉じて後始末」セルが、この PID だけを止め、この一時フォルダだけを消す。
if STATE["root"] is None:
    STATE["root"] = tempfile.mkdtemp(prefix="n3-natural-check-")
    STATE["seeded"] = False
root = STATE["root"]
project = Path(root).resolve() / "Documents" / "研究プロジェクト"
if not STATE["seeded"]:
    code, out = run([NODE, str(HELPER), "seed", root], REPO, 300)
    print(tail(out, 8))
    try:
        seed = json.loads(out.strip().splitlines()[-1])
    except Exception:
        seed = {}
    STATE["seeded"] = code == 0 and bool(seed.get("naturalUp"))
    if STATE["seeded"]:
        project.mkdir(parents=True, exist_ok=True)
        (project / "本稿.md").write_text(
            "# 本稿\n\n## はじめに\n\n本文の一行目です。ここは引用ではないふつうの段落です。\n\n## 引用\n\n"
            '<!-- maginalia:quote-ref v1 {"quoteId":"n3-sample","mode":"normal"} -->\n\n'
            "## 方法\n\n二つ目の節。\n", encoding="utf-8", newline="\n")
        (project / "メモ.md").write_text("# メモ\n\n走り書き。\n", encoding="utf-8", newline="\n")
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
    clip = subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:N3_CLIP"],
                          env={**child_env(), "N3_CLIP": str(project)}, capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    print("見本の Project のパス (クリップボードにコピー" + ("済み" if clip.returncode == 0 else "に失敗。下の行を選んでコピー") + "):")
    print(project)
''')

md('''
### HUMAN: H1 から H10 (マウスだけ。上のセルが開いたアプリで、上から順に)

ウィンドウは **最大化** して見てください。パネルの題の左の「⠿」付きのタブが、ドラッグできる「パネルのタブ」です。

| id | 手順 | 完了条件 |
|---|---|---|
| H1 | 左の「ファイル」パネルの「Project を開く」を押す。フォルダーを選ぶ窓の「フォルダー:」の欄を右クリック →「貼り付け」→「フォルダーの選択」。「ファイル」パネルに出た `本稿.md` を押す | 中央に原稿が開き、左に「見出し」が出る |
| H2 | 原稿の「〔引用：未解決〕」を押す。次に「本文の一行目です。」の行を押す | 原稿の上に浮く操作の帯が出る。引用の上では「この引用を使っている文書を探す」など引用向けの操作に、ふつうの行では「頭注を入れる」などに変わる。帯が邪魔になりすぎない |
| H3 | 原稿を右クリック →「右に並べて開く」。次に、文字だけが出ている側 (読み取り専用) を押す | 原稿が左右に並ぶ。押した側で編集できるようになり (カーソルが出る)、反対側が読み取り専用になる |
| H4 | 「執筆の記録」のタブを押し、同じ枠の「操作 ▾」→「浮かせる」。続けて「操作 ▾」→「ペインに戻す」。続けて「操作 ▾」→「下ペインへ移す」 | 浮いた窓になる → 右のペインに戻る → 下の「書き出し前のチェック」の枠へ移る |
| H5 | 「見出し」のタブを中央の原稿の上へドラッグして、離さずに少し待ってから離す | 「パネルは中央の原稿の場所には置けません」と出て、離しても「見出し」は中央に入らない |
| H6 | 下ペインの上の仕切り線を、上へ大きくドラッグする | 下ペインは原稿の高さの 1/3 くらいで止まる |
| H7 | 右下の「配置を初期に戻す」を押す | 最初の配置に戻る (「執筆の記録」が右の下段、原稿は開いたまま) |
| H8 | 「見出し」のタブを「執筆の記録」の枠の下の端へドラッグして離す (右ペインが 3 段になる)。次に「注と引用」のタブを「執筆の記録」の枠の下の端へドラッグする。左ペインでも同じように 3 段まで試せれば試す。終わったら「配置を初期に戻す」 | 1 回目は 3 段目ができる。2 回目は「ここには並べられません（左右のペインは 3 段まで）。タブとしてまとめてください」と出て 4 段にならない (説明が出ないときは、もう少し下の端へ) |
| H9 | 原稿の枠の右上の「▤」(組版ビュー) を押して見る →「✎」(エディタ) に戻す。上の右端の「設定」を押して見る → 設定のタブを閉じる | natural で、組版ビュー (書き出しプレビュー) が空白にならず表示される。設定のタブが表示され、閉じると原稿に戻る |
| H10 | 「設定」の「画面の形」を classic にする (確認が出たら進める)。classic で原稿を開いて見る。確認できたら、同じ設定で natural に戻す | classic の見た目と使い勝手が以前と同じ |
| H11 | ほかに気づいたこと (自由記述) | 変なところがなければ PASS |
''')

md('''
### HUMAN: `answers` を書く

`status` を `"PASS"`、`"FAIL"`、`"NOT VERIFIED"` (初期値) のどれかにし、見たことは `comment` に書いて、このセルを実行します。
''')

code(r'''
# 何をするか: 人間が確認結果を書く欄。値を書き換えて実行する。ノートの外には何も変更しない。
# 戻し方: 値を "NOT VERIFIED" に戻す。
def item(title):
    return {"title": title, "status": "NOT VERIFIED", "comment": ""}

answers = {
    "H1": item("ファイルパネルの「Project を開く」から原稿を開ける"),
    "H2": item("引用の上とふつうの行で、操作の帯が変わる"),
    "H3": item("「右に並べて開く」と、読み取り専用の側を押して編集を移す"),
    "H4": item("「操作」→ 浮かせる → ペインに戻す → 下ペインへ移す"),
    "H5": item("パネルを中央へ置けず、説明が出る"),
    "H6": item("下ペインの仕切りは 1/3 で止まる"),
    "H7": item("「配置を初期に戻す」"),
    "H8": item("左右のペインは 3 段まで"),
    "H9": item("natural の組版ビュー (書き出しプレビュー) と設定のタブが表示される"),
    "H10": item("classic に戻すと以前と同じ見た目"),
    "H11": item("ほかに気づいたこと (自由記述)"),
}
''')

code(r'''
# 何をするか: このノートが起動したアプリ (PID を覚えていて electron.exe のもの) を止め、このノートが作った一時フォルダだけを消す。
#             `answers` がすべて NOT VERIFIED の間は何もしない (Run All でアプリが閉じないための安全策)。
#             確認せずに片付けたいときだけ FORCE_CLOSE = True にする。
# 戻し方: なし (使い捨てのプロファイル)。もう一度起動セルを実行すれば、新しいものができる。
FORCE_CLOSE = False
if not FORCE_CLOSE and all(v.get("status") == "NOT VERIFIED" for v in answers.values()):
    print("answers がまだ書かれていないので、閉じません。アプリを確認して answers を書いてから、もう一度このセルを実行してください。")
else:
    print("pid", stop_pid(STATE["pid"]))
    time.sleep(3)
    root = STATE["root"]
    if root:
        rp = Path(root).resolve()
        tmp = Path(tempfile.gettempdir()).resolve()
        if rp.parent == tmp and rp.name.startswith("n3-natural-check-") and rp != REPO and REPO not in rp.parents:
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
#             (UTF-8、ensure_ascii=False、NUL なし) を docs/notebooks/n3-natural-dock-check.result.json に保存する (git 管理外)。
# 戻し方: その JSON ファイルを消して、もう一度実行すれば作り直せる。
AUTO_ITEMS = ["env", "build", "smoke_exo_natural", "smoke_exo_natural_theme", "smoke_exo_natural_export",
              "smoke_exo_natural_dock", "design_untouched", "vitest",
              "seed_natural", "launch_alive"]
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
    items.append(entry)
for it in items:
    print(f"{it['status']:<13} {it['id']:<26} {it.get('title', '')} {it['detail'][:110]}")
counts = {s: sum(1 for i in items if i["status"] == s) for s in STATUSES}
print("TOTAL", counts)
payload = {"schemaVersion": 1, "note": "N3 natural dock check", "repo_head": head.strip(), "counts": counts, "items": items}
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
    c["id"] = f"n3-{i:02d}"
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump(nb, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("wrote", OUT)
