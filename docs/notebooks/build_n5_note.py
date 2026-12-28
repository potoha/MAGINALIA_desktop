"""Generate docs/notebooks/n5-natural-window-check.ipynb (N5 native windows, Windows real-machine check).

Run:  python docs/notebooks/build_n5_note.py
The notebook is written with json.dump (nbformat 4, Python kernel) and carries no outputs.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "n5-natural-window-check.ipynb"

cells = []


def md(text):
    cells.append({"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)})


def code(text):
    cells.append({"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [],
                  "source": text.strip("\n").splitlines(keepends=True)})


md("""
# N5 ネイティブウィンドウ: Windows 実機確認

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルを実行したら
そこで止めて、アプリを目で確認してから先に進みます。(誤って Run All しても、`answers` がすべて NOT VERIFIED の間は
「閉じて後始末」セルは何もせず、アプリと一時フォルダを残します。)

自動のセルは、ビルド・スモーク・vitest を実行し、**使い捨ての隔離プロファイル** (このノートが作る一時フォルダ。
本物の MAGINALIA のデータには触れません) でアプリを起動します。**HUMAN** の表を確認し (ことわりがなければマウスだけ)、
結果を `answers` に書いてください。最後のセルが PASS / FAIL / NOT VERIFIED を表示し、
`n5-natural-window-check.result.json` をこのノートの隣に保存します。

- worktree や `node_modules` を削除するコードはありません。後始末は、このノートが作った一時フォルダの削除と、このノートが起動したアプリの停止だけです。
- 自動セルは 10 分以上かかることがあります。スモークは自分でウィンドウを開いて閉じます。その間はマウスとキーボードに触れないでください。
  失敗したら 1 回だけ自動でやり直し、両方の終了コードを記録します。
- 画面が 2 枚あると全部を確認できます。2 枚必要なのは **W1b** だけです。1 枚のときは W1b を NOT VERIFIED のままにします。
- N5 の範囲外: 書き出しの仕上がりプレビュー (#118)、別ウィンドウの中の分割、窓どうしのドラッグ。
""")

code(r'''
# 何をするか: 環境確認 (node/npm、worktree のパス、git のブランチと HEAD) と、以降のセルで使う共通の道具を用意する。何も変更しない。
# 戻し方: 不要。もう一度実行すると、ノート内の自動結果が初期化される。
import base64, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

NB_DIR = Path.cwd().resolve()
REPO = next((p for p in [NB_DIR, *NB_DIR.parents] if (p / "AGENTS.md").exists() and (p / "apps" / "desktop").is_dir()), None)
assert REPO is not None, "worktree の中 (docs/notebooks) からこのノートを開いてください"
DESKTOP = REPO / "apps" / "desktop"
NOTEBOOKS = REPO / "docs" / "notebooks"
SEED_HELPER = NOTEBOOKS / "n5-isolated-launch.mjs"
SPAWN_HELPER = NOTEBOOKS / "n2-isolated-launch.mjs"
RESULT_PATH = NOTEBOOKS / "n5-natural-window-check.result.json"
STATUSES = ("PASS", "FAIL", "NOT VERIFIED")

RESULTS = {}      # item id -> {"status", "detail"}
# 再実行しても、起動中のアプリと一覧の記録を忘れない
STATE = globals().get("STATE") or {"root": None, "seeded": False, "pid": None, "launch": 0, "snapshots": []}
PW_DIR = globals().get("PW_DIR")  # playwright-core のある node_modules (リポジトリの外のときだけ使う)


def record(item, status, detail=""):
    assert status in STATUSES
    RESULTS[item] = {"status": status, "detail": detail}
    print(f"[{status}] {item}: {detail}")


ANSI = re.compile(r"\x1b\[[0-9;]*m")


def child_env():
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("SHOTS", None)  # スモークに画像を書かせない
    if PW_DIR:
        env["NODE_PATH"] = os.pathsep.join([PW_DIR, *[p for p in env.get("NODE_PATH", "").split(os.pathsep) if p and p != PW_DIR]])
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


def last_json(out):
    try:
        return json.loads(out.strip().splitlines()[-1])
    except Exception:
        return {}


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


def run_smoke(item, script, extra=()):
    """Run one Electron smoke (it makes and removes its own temp profile). One automatic retry; both exit codes are recorded."""
    def ok(code, out):
        _, n = count_lines(out)
        return code == 0 and n["FAIL"] == 0 and n["PASS"] > 0
    code, out, codes = run_with_retry([NODE, script, *extra], DESKTOP, 1500, ok)
    lines, n = count_lines(out)
    print(tail(out, 12))
    nv = [l for l in lines if l.startswith("NOT VERIFIED ")]
    if nv:
        print("NOT VERIFIED lines:", *nv, sep="\n  ")
    fails = [l for l in lines if l.startswith("FAIL ")]
    if fails:
        print("FAIL lines:", *fails, sep="\n  ")
    status = "PASS" if ok(code, out) else "FAIL"
    detail = f"exit codes by attempt={codes} (last attempt) PASS={n['PASS']} FAIL={n['FAIL']} NOT VERIFIED={n['NOT VERIFIED']}"
    if fails:
        detail += " | " + " | ".join(f[:200] for f in fails[:4])
    if status == "FAIL" and not fails:
        detail += " | last output: " + " / ".join(tail(out, 3).splitlines())[:300]
    record(item, status, detail)
    return out


def design_status():
    return run(["git", "status", "--porcelain", "--", "docs/design"], REPO, 60)[1].strip()


NODE = shutil.which("node")
NPM = shutil.which("npm")
NPX = shutil.which("npx")
DESIGN_BEFORE = globals().get("DESIGN_BEFORE")
if DESIGN_BEFORE is None:
    DESIGN_BEFORE = design_status()
print("repo     :", REPO)
print("node     :", NODE, run([NODE, "-v"], REPO, 30)[1].strip() if NODE else "MISSING")
print("npm      :", NPM, run([NPM, "-v"], REPO, 60)[1].strip() if NPM else "MISSING")
_, branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], REPO, 30)
_, head = run(["git", "log", "-1", "--format=%h %s"], REPO, 30)
_, changed = run(["git", "status", "--porcelain"], REPO, 60)
print("branch   :", branch.strip())
print("HEAD     :", head.strip())
print("未コミットの変更:", len(changed.strip().splitlines()), "件")
ok = bool(NODE and NPM and NPX and (REPO / "node_modules" / "electron" / "dist" / "electron.exe").exists())
record("env", "PASS" if ok else "FAIL",
       f"node={bool(NODE)} npm={bool(NPM)} electron={(REPO / 'node_modules' / 'electron').exists()} "
       f"branch={branch.strip()} head={head.strip()}")
''')

code(r'''
# 何をするか: playwright-core を探す (リポジトリの node_modules → NODE_PATH → npx のキャッシュ)。何もインストールしない。読むだけ。
# 戻し方: 不要。
def has_pw(folder):
    return any((Path(folder) / n / "package.json").exists() for n in ("playwright-core", "playwright"))

PW_DIR = None
found = None
if has_pw(REPO / "node_modules"):
    found = f"repo: {REPO / 'node_modules'}"
else:
    candidates = [p for p in os.environ.get("NODE_PATH", "").split(os.pathsep) if p]
    cache = Path(os.environ.get("LOCALAPPDATA", "")) / "npm-cache" / "_npx"
    if cache.is_dir():
        candidates += [str(p) for p in sorted(cache.glob("*/node_modules"), key=lambda p: p.stat().st_mtime, reverse=True)]
    PW_DIR = next((c for c in candidates if has_pw(c)), None)
    if PW_DIR:
        found = f"NODE_PATH に使う: {PW_DIR}"
record("playwright", "PASS" if found else "FAIL",
       found or "見つからない。worktree で npm install --no-save playwright-core を実行するか、環境変数 NODE_PATH を設定して、このセルからやり直す")
''')

code(r'''
# 何をするか: worktree で npm run build。書き込み先は git 管理外の apps/desktop/dist などだけ。1 回失敗したら 1 回だけやり直す。
# 戻し方: 不要 (もう一度実行すれば作り直す)。
code, out, codes = run_with_retry([NPM, "run", "build"], REPO, 900, lambda c, o: c == 0)
print(tail(out, 30))
record("build", "PASS" if code == 0 else "FAIL", f"npm run build exit codes by attempt={codes}")
''')

code(r'''
# 何をするか: smoke:exo-natural を実行する。自前の一時プロファイルで起動し、自分で消す。
# 戻し方: 不要。
_ = run_smoke("smoke_exo_natural", "test/exo-natural-smoke.mjs")
''')

code(r'''
# 何をするか: 別ウィンドウのスモーク (専用作業ウィンドウ、パネルの別ウィンドウ、引用の挿入、保存と復元) を実行し、
#             子ウィンドウ 3 枚のメモリの増えを出力から取り出して記録する (目安 +30MB。60MB を超えたら FAIL)。
# 戻し方: 不要。
window_out = run_smoke("smoke_exo_natural_window", "test/exo-natural-window-smoke.mjs")
m = re.search(r"INFO memory with 3 panel windows: ([\d.]+) MB -> ([\d.]+) MB \(delta (-?[\d.]+) MB", window_out)
if m:
    delta = float(m.group(3))
    record("memory_three_windows", "PASS" if delta <= 60 else "FAIL",
           f"{m.group(1)} MB -> {m.group(2)} MB, 増え {delta} MB (目安 +30MB: {'以内' if delta <= 30 else '超えた'}、FAIL の線 60MB)")
else:
    record("memory_three_windows", "NOT VERIFIED", "スモークの出力にメモリの行がない")
''')

code(r'''
# 何をするか: タイトルバーのスモーク (枠、右上のボタンの色と場所、画面の形の切り替え、非常用の画面) を実行する。
# 戻し方: 不要。
_ = run_smoke("smoke_exo_natural_titlebar", "test/exo-natural-titlebar-smoke.mjs")
''')

code(r'''
# 何をするか: smoke:exo-natural-dock と、配置のスモーク 2 本を続けて実行する。自前の一時プロファイルを使う。
# 戻し方: 不要。
_ = run_smoke("smoke_exo_natural_dock", "test/exo-natural-dock-smoke.mjs")
_ = run_smoke("smoke_exo_natural_layout", "test/exo-natural-layout-smoke.mjs")
_ = run_smoke("smoke_exo_natural_workspaces", "test/exo-natural-workspaces-smoke.mjs")
''')

code(r'''
# 何をするか: 書き出しのスモークと、テーマのスモーク (--no-shots) を実行する。そのあと docs/design が変わっていないかを調べる。
# 戻し方: 不要。
_ = run_smoke("smoke_exo_natural_export", "test/exo-natural-export-smoke.mjs")
_ = run_smoke("smoke_exo_natural_theme", "test/exo-natural-theme-smoke.mjs", ["--no-shots"])
after = design_status()
record("design_untouched", "PASS" if DESIGN_BEFORE == after else "FAIL",
       f"docs/design の git status 前後: {DESIGN_BEFORE!r} -> {after!r}")
''')

code(r'''
# 何をするか: 関連する vitest を実行する。読み取りのみ。
# 戻し方: 不要。
FILTERS = ["exo", "settings-panel", "mod-manager", "exo-protocol", "reviewer", "application-identity", "command"]
code, out = run([NPX, "vitest", "run", "--config", "vitest.config.mts", *FILTERS], DESKTOP, 1200)
print(tail(out, 14))
summary = next((l.strip() for l in out.splitlines() if re.match(r"^\s*Tests\s", l)), "")
failed = [l.strip() for l in out.splitlines() if re.match(r"^\s*(FAIL|×)\s", l)]
if failed:
    print("失敗:", *failed[:30], sep="\n  ")
record("vitest", "PASS" if code == 0 else "FAIL", f"exit={code} {summary}" + (" | " + " | ".join(failed[:4]) if failed else ""))
''')

md('''
## HUMAN: アプリを開く (natural・隔離プロファイル)

次のセルは、一時フォルダを 1 つ作り、その中に見本の Project (`研究A` と原稿) と、見本の Private Shelf
(本 1 冊「近代日本の思想」と引用 2 件) を置き、natural を選んだ状態でアプリを起動します。
`研究A` のパスは **クリップボードにコピー** します (今の中身は上書きされます)。
起動済みのアプリがあれば二重には起動しません。**アプリを閉じたあとでこのセルをもう一度実行すると、同じデータのまま起動し直します** (W4、W11 で使います)。

起動のときに「Open Workdesk」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください (毎回出ます)。
`研究A` が開いていなければ、左の「ファイル」パネルの「Project を開く」から、パスを貼り付けて開きます。

**ここで Run All をやめてください。** 下の表を確認してから、`answers` のセルに進みます。
''')

code(r'''
# 何をするか: 一時フォルダを作り、見本の Project と本棚を置いて natural を選び、アプリを起動する。PID を覚え、Project のパスをクリップボードに入れる。
#             準備のときに、アプリが 1 回自動で開いて閉じる (引用が引けることを確かめる)。触らないで待つ。
# 戻し方: 「閉じて後始末」セルが、この PID だけを止め、この一時フォルダだけを消す。
if STATE["root"] is None or not Path(STATE["root"]).exists():
    STATE.update(root=tempfile.mkdtemp(prefix="n5-natural-check-"), seeded=False, pid=None, launch=0, snapshots=[])
root = STATE["root"]
project = Path(root).resolve() / "Documents" / "研究A"
settings_file = Path(root).resolve() / "userData" / "settings" / "user-settings.json"


def stored_exo():
    try:
        return json.loads(settings_file.read_text(encoding="utf-8"))["values"].get("maginalia.exo.active")
    except Exception:
        return None


if not STATE["seeded"]:
    code, out = run([NODE, str(SEED_HELPER), "seed", root], REPO, 300)
    print(tail(out, 8))
    seed = last_json(out)
    STATE["seeded"] = code == 0 and bool(seed.get("naturalUp")) and seed.get("settingsValue") == "natural"
    good = STATE["seeded"] and seed.get("titleBarHidden") and seed.get("projectOpened") and seed.get("quotesFound") == 2
    record("seed_natural", "PASS" if good else "FAIL",
           f"exit={code} 枠なし={seed.get('titleBarHidden')} Project={seed.get('projectOpened')} "
           f"本棚の検索で出た引用={seed.get('quotesFound')}/2 設定ファイル={seed.get('settingsValue')}")
if STATE["seeded"] and not (STATE["pid"] and pid_is_electron(STATE["pid"])):
    print("起動前の設定ファイルの画面の形:", stored_exo())
    code, out = run([NODE, str(SPAWN_HELPER), "spawn", root], REPO, 120)
    STATE["pid"] = last_json(out).get("pid")
    STATE["launch"] += 1
    time.sleep(8)
    alive = bool(STATE["pid"]) and pid_is_electron(STATE["pid"])
    record("launch_alive", "PASS" if alive else "FAIL", f"起動 {STATE['launch']} 回目 pid={STATE['pid']} 8 秒後に生きている={alive}; profile={root}")
elif STATE["seeded"]:
    print("起動済みのアプリがあります (pid", STATE["pid"], ")。そのまま確認してください。")
if STATE["seeded"]:
    clip = subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:N5_CLIP"],
                          env={**child_env(), "N5_CLIP": str(project)}, capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    print("見本の Project のパス (クリップボードにコピー" + ("済み" if clip.returncode == 0 else "に失敗。下の行を選んでコピー") + "):")
    print(project)
''')

md('''
### HUMAN: ウィンドウの一覧を取る

下のセルは、アプリのウィンドウの題と位置を調べて記録します (読むだけ)。
**W1・W4・W5 の手順の中で、「一覧のセルを実行」と書いた所で実行してください。** ウィンドウを開いたまま、何回実行してもかまいません。
題、同じ窓が 2 枚ないか、画面の中にあるか、を自動で判定します。
''')

code(r'''
# 何をするか: このノートが起動したアプリ (PID とその子プロセス) の、見えているウィンドウの題と位置を一覧にして記録する。読むだけで何も操作しない。
# 戻し方: 不要。
PS = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class N5Win {
  public delegate bool Cb(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Cb cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static List<object[]> List(HashSet<uint> pids) {
    var found = new List<object[]>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!pids.Contains(pid) || !IsWindowVisible(h)) return true;
      var title = new StringBuilder(512); GetWindowText(h, title, 512);
      var cls = new StringBuilder(256); GetClassName(h, cls, 256);
      RECT r; GetWindowRect(h, out r);
      if (title.Length > 0 && cls.ToString().StartsWith("Chrome_WidgetWin"))
        found.Add(new object[] { title.ToString(), r.L, r.T, r.R - r.L, r.B - r.T, IsIconic(h) });
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
[void][N5Win]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
[void]$pids.Add([uint32]$env:N5_PID)
do { $added = $false; foreach ($p in $all) { if ($pids.Contains([uint32]$p.ParentProcessId) -and $pids.Add([uint32]$p.ProcessId)) { $added = $true } } } while ($added)
$windows = @([N5Win]::List($pids) | ForEach-Object { @{ title = $_[0]; x = $_[1]; y = $_[2]; w = $_[3]; h = $_[4]; minimized = $_[5] } })
$screens = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { $a = $_.WorkingArea; @{ x = $a.X; y = $a.Y; w = $a.Width; h = $a.Height; primary = $_.Primary } })
@{ windows = $windows; screens = $screens } | ConvertTo-Json -Depth 4 -Compress
"""
SUFFIX = " — MAGINALIA"


def on_screen(w, screens):
    """The top band (where the title bar is) overlaps some screen's work area by at least 60x20 pixels."""
    return any(min(w["x"] + w["w"], s["x"] + s["w"]) - max(w["x"], s["x"]) >= 60
               and min(w["y"] + 40, s["y"] + s["h"]) - max(w["y"], s["y"]) >= 20 for s in screens)


def judge_windows():
    snaps = STATE["snapshots"]
    children = lambda s: [w for w in s["windows"] if w["title"].endswith(SUFFIX)]
    seen = [s for s in snaps if children(s)]
    bad_title, double, outside = [], [], []
    for s in snaps:
        others = [w["title"] for w in s["windows"] if not w["title"].endswith(SUFFIX)]
        if len(others) > 1:  # メインのウィンドウ 1 枚だけが「 — MAGINALIA」で終わらない
            bad_title += others
        titles = [w["title"] for w in children(s)]
        keys = ["書き出し" if t.startswith("書き出し：") else t for t in titles]
        double += sorted({k for k in keys if keys.count(k) > 1})
        outside += [w["title"] for w in s["windows"] if not w["minimized"] and not on_screen(w, s["screens"])]
    for item, bad, label in (("win_titles", bad_title, "題が「… — MAGINALIA」でない窓"),
                             ("win_single", double, "2 枚ある窓"),
                             ("win_onscreen", outside, "画面の外の窓")):
        if bad:
            record(item, "FAIL", f"{label}: {bad}")
        elif seen:
            record(item, "PASS", f"一覧 {len(snaps)} 回 (子の窓が写った {len(seen)} 回)。{label}は無い")
        else:
            record(item, "NOT VERIFIED", "子の窓が写った一覧がまだ無い")
    # 開き直したあと同じ場所か (前の起動の最後の一覧と、今の起動の一覧を題で比べる)
    now = STATE["launch"]
    before = [s for s in seen if s["launch"] < now]
    after = [s for s in seen if s["launch"] == now]
    if before and after:
        old = {w["title"]: w for w in children(before[-1])}
        new = {w["title"]: w for w in children(after[0])}
        common = sorted(set(old) & set(new))
        moved = [t for t in common if any(abs(old[t][k] - new[t][k]) > 8 for k in "xywh")]
        if common:
            record("win_position_restored", "FAIL" if moved else "PASS",
                   f"比べた窓 {common}; ずれた窓 {[(t, [old[t][k] for k in 'xywh'], [new[t][k] for k in 'xywh']) for t in moved]}")


def list_windows():
    if not (STATE["pid"] and pid_is_electron(STATE["pid"])):
        print("アプリが動いていません。「アプリを開く」のセルを実行してください。")
        return
    encoded = base64.b64encode(PS.encode("utf-16-le")).decode("ascii")
    p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                       env={**child_env(), "N5_PID": str(STATE["pid"])}, capture_output=True, stdin=subprocess.DEVNULL, timeout=120)
    text = p.stdout.decode("utf-8", "replace").strip()
    try:
        snap = json.loads(text.splitlines()[-1])
    except Exception:
        print("一覧を取れませんでした:", p.returncode, p.stderr.decode("utf-8", "replace")[-500:])
        return
    snap["launch"] = STATE["launch"]
    STATE["snapshots"].append(snap)
    print(f"画面 {len(snap['screens'])} 枚:", [(s['x'], s['y'], s['w'], s['h']) for s in snap["screens"]])
    for w in snap["windows"]:
        print(f"  {w['title']}  位置=({w['x']},{w['y']}) 大きさ={w['w']}x{w['h']}" + (" (最小化)" if w["minimized"] else ""))
    judge_windows()


list_windows()
''')

md('''
### HUMAN: W1 から W12 (ことわりがなければマウスだけ。上から順に)

本棚は右側の「本棚」のタブです。「操作 ▾」はその枠の右上にあります。パネルを別のウィンドウにするには「操作 ▾」→「別のウィンドウで開く（このパネルだけ）」。

| id | 手順 | 完了条件 |
|---|---|---|
| W1 | 原稿の本文の末尾をクリックする。「本棚」を別のウィンドウで開き、子の検索欄に「思想」と入れて Enter (ここはキーボード)。一覧の引用を 1 つ選び「選んだ引用を挿入」。**一覧のセルを実行** | 子の窓で引用が出て、選んだ引用がメインの原稿に入る。子の左上にロゴは出ない |
| W1b | **画面が 2 枚必要。** 子の窓をタイトルバーでつかんで 2 枚目の画面へ動かし、もう一度引用を挿入。**一覧のセルを実行**。画面が 1 枚なら、画面の端へ動かして見るだけにして NOT VERIFIED のまま | 2 枚目の画面でも見た目が崩れず、引用が原稿に入る |
| W2 | (キーボード) 子の本棚の検索欄を空にして、日本語入力で「しそう」→ 変換 →「思想」を Enter で確定。一覧が勝手に変わらないことを見る。もう一度 Enter | 変換と確定が正しくできる。確定の Enter では検索が走らず、次の Enter で検索する |
| W3 | 3 通りで戻す。(1) 子の右上の × (2) もう一度開いて、子の「メインのウィンドウに戻す」 (3) 「本棚」と「見出し」の 2 つを別ウィンドウにして、メインの「表示 ▾」→「別ウィンドウを全部メインに戻す」 | どれでも、パネルが元の枠の元の並びに戻る。無くならない |
| W4 | 「本棚」を別のウィンドウにして、好きな場所と大きさにする。**一覧のセルを実行**。メインの右上の × でアプリを閉じる → 下の「配置のファイルを調べる」セル → 「アプリを開く」のセル → (`研究A` が開いていなければ開く) → **一覧のセルを実行** | 本棚の窓が同じ場所・同じ大きさで戻る。メイン側に本棚が二重に出ない |
| W5 | 「設定」、「書き出す ▾」→「書き出しの設定…」、「ファイル ▾」→「取り込む・確認する」(レビュワー)、「ヘルプ ▾」→「MOD の一覧と管理…」を開く。同じものをもう一度開く。**一覧のセルを実行**。それぞれの中身を触る (設定を 1 つ変える。レビュワーは窓の大きさを変える)。終わったら × で閉じる | それぞれ 1 枚の窓で開き、2 回目は増えず前に出る。中が操作できる。レビュワーは窓いっぱいに出て、大きさに追従する (動かせないときは理由と「もう一度」が出る) |
| W6 | 「設定」の窓で「ユーザー設定をすべてリセット」→ 確認が出たら取りやめる。次に「配置」→「JSON で書き出す…」→ ファイルの画面が出たら「キャンセル」 | 確認の画面もファイルの画面も、操作した「設定」の窓の上に出る (裏に隠れない) |
| W7 | メインの上の帯の空き所をドラッグ、ダブルクリックで最大化と戻し、右上の — ☐ ✕ (✕ は最後に。閉じたら「アプリを開く」を再実行)、Alt+Space (ここはキーボード)、帯をつかんで画面の端へスナップ。帯のボタン・メニュー・入力欄を押す | 窓が動き、最大化・スナップができ、システムメニューが出る。帯のボタンは押せる。開いたメニューとパレットは帯に重なる所も押せる |
| W8 | 子の窓を 1 つ開き、左上のアイコン、題、タスクバー (できれば暗いタスクバーでも) を見る。開発中の起動では、タスクバーの**まとまったボタンが Electron のアイコン**になることがある。そのときは子の左上が紙色の角丸なら PASS にして、`comments["W8"]` に「タスクバーは Electron のアイコン(開発起動)」と書く | 子の左上は紙色の角丸の `[ ]` アイコン。タスクバーは 1 つのボタンにまとまり、題は「… — MAGINALIA」 |
| W9 | 子の窓を開いたまま、メインで「表示 ▾」→「テーマ: 夜」。「設定」で「文字とボタンの大きさ」を大きめにする。確認したら「テーマ: 紙」と元の大きさに戻す | 開いている子も同じ見た目になる。右上の — ☐ ✕ の色も帯に合う |
| W10 | 原稿に 1 行打つ。「表示 ▾」→「画面の形を切り替える…」→ クラシック。確認したら、上のメニューの「設定…」の「画面の形」で ナチュラル に戻す | 切り替えた直後に枠が変わる。打った文字が残る。クラシックの見た目は今までどおり |
| W11 | 「本棚」を別のウィンドウにしたまま、タスクバーのボタンを右クリック →「すべてのウィンドウを閉じる」。「アプリを開く」のセルを再実行して `研究A` を開く | 本棚が窓として戻るか、メインの中にある (どちらでも「失われていない」で PASS)。どちらだったかを `comments["W11"]` に書く。これは分かっている制限です |
| W12 | ほかに気づいたこと (自由記述) | 変なところがなければ PASS |
''')

code(r'''
# 何をするか: W4 でアプリを閉じたあとに実行。見本の Project の layout.json に別ウィンドウの記録 (`windows`) があるかを調べる (読むだけ)。
# 戻し方: 不要。
layout = Path(STATE["root"]).resolve() / "Documents" / "研究A" / ".maginalia" / "exo" / "natural" / "layout.json" if STATE["root"] else None
if layout is None or not layout.exists():
    record("layout_windows", "NOT VERIFIED", "layout.json がまだ無い")
else:
    try:
        entries = json.loads(layout.read_text(encoding="utf-8")).get("windows")
    except Exception as error:
        record("layout_windows", "FAIL", f"layout.json を読めない: {error}")
    else:
        if not entries:
            record("layout_windows", "NOT VERIFIED", "別ウィンドウの記録が空 (本棚を別ウィンドウにしたままアプリを閉じてから実行する)")
        else:
            good = all(e.get("panels") and e.get("bounds") for e in entries)
            record("layout_windows", "PASS" if good else "FAIL", json.dumps(entries, ensure_ascii=False)[:400])
''')

md('''
### HUMAN: 結果を書く

`"NOT VERIFIED"` を `"PASS"` か `"FAIL"` に書き換えて、このセルを実行します。見たことは `comments` に書けます (空のままでかまいません)。
''')

code(r'''
# 何をするか: 人間が確認結果を書く欄。右側の言葉だけを書き換えて実行する。ノートの外には何も変更しない。
# 戻し方: 値を "NOT VERIFIED" に戻す。
answers = {
    "W1": "NOT VERIFIED",   # 本棚の別ウィンドウから引用を挿入
    "W1b": "NOT VERIFIED",  # 2 枚目の画面 (画面が 1 枚なら NOT VERIFIED のまま)
    "W2": "NOT VERIFIED",   # 日本語入力
    "W3": "NOT VERIFIED",   # 3 通りの戻し方
    "W4": "NOT VERIFIED",   # 開き直すと窓が同じ場所に戻る
    "W5": "NOT VERIFIED",   # 専用の窓が 1 枚ずつ
    "W6": "NOT VERIFIED",   # 確認の画面とファイルの画面の場所
    "W7": "NOT VERIFIED",   # タイトルバー
    "W8": "NOT VERIFIED",   # アイコン・題・タスクバー
    "W9": "NOT VERIFIED",   # テーマと大きさ
    "W10": "NOT VERIFIED",  # 画面の形の切り替え
    "W11": "NOT VERIFIED",  # すべてのウィンドウを閉じる
    "W12": "NOT VERIFIED",  # ほかに気づいたこと
}
comments = {key: "" for key in answers}
# comments["W8"] = ""
# comments["W11"] = ""
print(answers)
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
    root = STATE["root"]
    if root:
        rp = Path(root).resolve()
        tmp = Path(tempfile.gettempdir()).resolve()
        if rp.parent == tmp and rp.name.startswith("n5-natural-check-") and rp != REPO and REPO not in rp.parents:
            for _ in range(5):  # 止めた直後はファイルがまだ掴まれていることがある
                time.sleep(3)
                shutil.rmtree(rp, ignore_errors=True)
                if not rp.exists():
                    break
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
#             (UTF-8、ensure_ascii=False、NUL なし) を docs/notebooks/n5-natural-window-check.result.json に保存する (git 管理外)。
# 戻し方: その JSON ファイルを消して、もう一度実行すれば作り直せる。
AUTO_ITEMS = ["env", "playwright", "build", "smoke_exo_natural", "smoke_exo_natural_window", "memory_three_windows",
              "smoke_exo_natural_titlebar", "smoke_exo_natural_dock", "smoke_exo_natural_layout",
              "smoke_exo_natural_workspaces", "smoke_exo_natural_export", "smoke_exo_natural_theme", "design_untouched",
              "vitest", "seed_natural", "launch_alive"]
ASSIST_ITEMS = ["win_titles", "win_single", "win_onscreen", "win_position_restored", "layout_windows"]
items = []
for kind, keys in (("auto", AUTO_ITEMS), ("assist", ASSIST_ITEMS)):
    for k in keys:
        r = RESULTS.get(k)
        items.append({"id": k, "kind": kind, "status": r["status"] if r else "NOT VERIFIED",
                      "detail": r["detail"] if r else "not recorded"})
for k, v in answers.items():
    st = str(v).strip().upper()
    note = comments.get(k, "")
    if st not in STATUSES:
        st, note = "NOT VERIFIED", f"invalid status {v!r}; {note}"
    items.append({"id": k, "kind": "human", "status": st, "detail": note})
for it in items:
    print(f"{it['status']:<13} {it['id']:<28} {it['detail'][:110]}")
counts = {s: sum(1 for i in items if i["status"] == s) for s in STATUSES}
print("TOTAL", counts)
payload = {"schemaVersion": 1, "note": "N5 natural window check", "repo_head": head.strip(), "counts": counts, "items": items,
           "window_snapshots": STATE["snapshots"]}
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
    c["id"] = f"n5-{i:02d}"
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump(nb, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("wrote", OUT)
