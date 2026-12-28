"""Generate docs/handoff/combined-check-human-notes.ipynb: one Windows check for every unmerged PR (#197, #201-#208, #210).

Run:  python docs/handoff/build_combined_check_note.py
The notebook makes its own clone of the pinned commit, so it needs no checkout on the PC, and it never deletes a folder.
Its text is Japanese on purpose: it is read and filled in by the Product Owner, one cell at a time.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "combined-check-human-notes.ipynb"
TARGET = "3d2d3e8"  # replaced below by the full hash
TARGET = __import__("subprocess").run(["git", "rev-parse", TARGET], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
BRANCH = "claude/project-thread-v4x9hf"
WINDOW_LIST = json.loads((HERE / "natural-n1-n5-human-notes.ipynb").read_text(encoding="utf-8"))["cells"][17]

cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"combined-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def md(text):
    add("markdown", text)


def code(text):
    add("code", text)


def section(title, intro, rows):
    """One table of checks and, right under it, the cell where the answers go. rows: (id, PRs, short name, steps, done when)."""
    table = "\n".join(f"| {i} | {steps} | {done} |" for i, _, _, steps, done in rows)
    md(f"## {title}\n\n{intro}\n\n| id | やること | こうなれば PASS |\n|---|---|---|\n{table}")
    width = max(len(i) for i, *_ in rows)
    lines = "\n".join(f'    "{i}": "",{" " * (width - len(i))}  # {name}' for i, _, name, _, _ in rows)
    prs = {i: p for i, p, *_ in rows}
    code(f"""# 何をするか: 上の表の結果を書いて記録する。"PASS" か "FAIL 見たこと" と書く。空のままなら「未確認」。
# 戻し方: 書き直して、もう一度実行する。消したい項目は "未確認" と書く。
answer({{
{lines}
}}, prs={json.dumps(prs, ensure_ascii=False)})""")


md(f"""
# まとめ実機確認: 未マージの PR を全部合わせた版

#197、#201〜#208、#210 を 1 つに合わせた版 (`{TARGET[:7]}`) を、この 1 冊で確かめます。**PR ごとの前のノートは実行しなくてかまいません。**

**上から 1 セルずつ実行してください (「すべて実行」はしない)。** 前半は自動、後半は画面を見る確認です。

## 知っておくこと
- **今ある MAGINALIA のフォルダは使いません。** このノートが新しいフォルダを 1 つ作り、そこに一式を取得します (2〜3 GB)。`D:\\python` の整理は、先でも後でもかまいません。
- **途中でやめられます。** 結果は 1 つごとに、このノートと同じフォルダの `combined-check-result.json` に保存します。続きは、最初のコードのセルを実行してから、止めた所へ進んでください。終わった自動の確認は、もう一度実行しても飛ばします。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。
- 1〜10 章のアプリは見本のデータだけで動き、本物の本棚と原稿には触れません。**本物の本棚に書き込むのは、最後の 11 章だけです。** 11 章は、やらなくても残りの確認は終わります。
- スモーク (アプリの自動確認) が窓を開け閉めしている間は、マウスとキーボードに触れないでください。

## 必要なもの
Git、Node.js 20 以上、Python 3.11 以上。10 章だけ、文字認識 (NDLOCR-Lite) と、2 段以上のページの写真を使います。
""")

code(f'''
# 何をするか: 使う道具と置き場所を用意し、途中の結果があれば読み直す。続きから始めるときも、最初にこのセルを実行する。
# 戻し方: 不要 (作るのは作業用の空のフォルダだけ)。
import base64, datetime, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

TARGET = "{TARGET}"
BRANCH = "{BRANCH}"
REPO_URL = "https://github.com/potoha/MAGINALIA_desktop.git"
WORK = Path(os.environ.get("MAG_CHECK_DIR") or Path(tempfile.gettempdir()) / f"mag-check-{{TARGET[:7]}}").resolve()  # 別の場所にしたいときは Path(r"E:\\mag-check") のように書き換える
''' + r'''
REPO, TMP, LOGS = WORK / "repo", WORK / "tmp", WORK / "logs"
DESKTOP, SIDECAR = REPO / "apps" / "desktop", REPO / "sidecars" / "reviewer"
RESULT = Path.cwd().resolve() / "combined-check-result.json"
WINDOWS = os.name == "nt"
ELECTRON = REPO / "node_modules" / "electron" / "dist" / ("electron.exe" if WINDOWS else "electron")
VENV_PY = SIDECAR / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
SEED_HELPER = REPO / "docs" / "notebooks" / "n5-isolated-launch.mjs"
SPAWN_HELPER = REPO / "docs" / "notebooks" / "n2-isolated-launch.mjs"
GIT, NODE, NPM, NPX = (shutil.which(name) for name in ("git", "node", "npm", "npx"))
for folder in (WORK, TMP, LOGS):
    folder.mkdir(parents=True, exist_ok=True)

try:
    saved = json.loads(RESULT.read_text(encoding="utf-8"))
except FileNotFoundError:
    saved = {}
if saved.get("target") not in (None, TARGET):
    old = RESULT.with_name(f"combined-check-result.{saved['target'][:7]}.json")
    RESULT.replace(old)
    print("別の版の結果があったので、名前を変えて残しました:", old.name)
    saved = {}
AUTO, HUMAN = saved.get("auto", {}), saved.get("human", {})
STATE = {"root": None, "pid": None, "launch": 0, "snapshots": [], **saved.get("state", {})}


def save():
    payload = {"schemaVersion": 1, "note": "combined check", "target": TARGET, "updated": datetime.datetime.now().isoformat(timespec="seconds"),
               "auto": AUTO, "human": HUMAN, "state": STATE}
    part = RESULT.with_suffix(".part")
    part.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    os.replace(part, RESULT)


def record(item, status, detail=""):
    AUTO[item] = {"status": status, "detail": str(detail)[:900]}
    save()
    print(f"[{status}] {item}: {str(detail)[:400]}")


def answer(values, prs):
    for key, value in values.items():
        text = str(value).strip()
        if not text:
            continue
        word, _, comment = text.partition(" ")
        status = {"PASS": "PASS", "FAIL": "FAIL", "未確認": "NOT VERIFIED"}.get(word.upper().rstrip(":："))
        if status is None:
            print(f"{key}: {text!r} は読めません。\"PASS\"、\"FAIL 見たこと\"、\"未確認\" のどれかで書いてください")
            continue
        HUMAN[key] = {"status": status, "detail": comment.strip(), "pr": prs[key]}
    save()
    for key in values:
        entry = HUMAN.get(key)
        print(f"{key:<4} {entry['status'] + '  ' + entry['detail'] if entry else 'まだ'}")


def done(item):
    if AUTO.get(item, {}).get("status") != "PASS":
        return False
    print(f"[済み] {item}")
    return True


def child_env(**more):
    env = {k: v for k, v in os.environ.items() if k not in ("ELECTRON_RUN_AS_NODE", "SHOTS", "NODE_PATH")}
    return {**env, "TEMP": str(TMP), "TMP": str(TMP), "TMPDIR": str(TMP), **more}


def run(cmd, cwd=None, timeout=600, log=None):
    """終了コードと出力を返す。log を渡すと、全部の出力を作業フォルダの logs に残す。"""
    try:
        p = subprocess.run([str(c) for c in cmd], cwd=str(cwd or WORK), env=child_env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           text=True, encoding="utf-8", errors="replace", timeout=timeout, stdin=subprocess.DEVNULL)
        code, out = p.returncode, p.stdout or ""
    except subprocess.TimeoutExpired as e:
        partial = e.stdout or ""
        code, out = None, (partial.decode("utf-8", "replace") if isinstance(partial, bytes) else partial) + f"\n{timeout} 秒で時間切れ"
    out = re.sub(r"\x1b\[[0-9;]*m", "", out)
    if log:
        (LOGS / f"{log}.log").write_text(out, encoding="utf-8", newline="\n")
    return code, out


def tail(out, n=12):
    return "\n".join(out.strip().splitlines()[-n:])


def last_json(out):
    for line in reversed(out.strip().splitlines()):
        try:
            value = json.loads(line)
        except ValueError:
            continue
        if isinstance(value, dict):
            return value
    return {}


def pid_is_electron(pid):
    """このノートが起動したアプリ (番号が同じで、名前が electron) が動いているか。"""
    if not pid:
        return False
    if WINDOWS:
        code, out = run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], timeout=60)
        return code == 0 and "electron.exe" in out.lower() and f'"{pid}"' in out
    try:
        return "electron" in Path(f"/proc/{pid}/cmdline").read_text() and " Z " not in Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return False


print("作業フォルダ:", WORK)
print("結果の保存先:", RESULT)
if AUTO or HUMAN:
    print(f"途中の結果を読み直しました: 自動 {len(AUTO)} 件、画面の確認 {len(HUMAN)} 件")
versions = {name: run([path, "--version"], timeout=60)[1].strip() if path else "見つかりません" for name, path in (("git", GIT), ("node", NODE), ("npm", NPM))}
node_major = int((re.search(r"v(\d+)", versions["node"]) or [0, 0])[1])
ok = bool(GIT and NODE and NPM and NPX) and node_major >= 20 and sys.version_info >= (3, 11)
record("tools", "PASS" if ok else "FAIL", f"{versions} python {sys.version.split()[0]}")
free = shutil.disk_usage(WORK).free / 1024 ** 3
print(f"空き容量: {free:.0f} GB" + ("  ← 5 GB 以上あけてから進めてください" if free < 5 else ""))
''')

md("""
# 前半: 自動の確認

どのセルも、終わったら `[PASS]` か `[FAIL]` が出ます。**FAIL が出ても、次のセルへ進んでかまいません** (「取得」「部品を入れる」「ビルド」の `build` の 3 つだけは、PASS になるまで先へ進めません)。
""")

code(r'''
# 何をするか: 取得。確認する版を、作業フォルダの中へ新しく取得する (数分)。
# 戻し方: 不要 (作業フォルダの中だけ)。
def head():
    return run([GIT, "rev-parse", "HEAD"], REPO, 60)[1].strip() if (REPO / ".git").exists() else ""

if head() != TARGET:
    code, out = (0, "") if (REPO / ".git").exists() else run([GIT, "-c", "core.autocrlf=false", "-c", "core.longpaths=true", "clone", "--no-checkout", REPO_URL, REPO], timeout=1800, log="clone")
    if code == 0:
        for args in (["config", "core.autocrlf", "false"], ["config", "core.longpaths", "true"], ["fetch", "origin", BRANCH], ["checkout", "--detach", TARGET]):
            code, more = run([GIT, *args], REPO, 900)
            out += more
            if code != 0:
                break
    print(tail(out))
record("checkout", "PASS" if head() == TARGET else "FAIL", f"取得した版 {head()[:7] or 'なし'} / 確認する版 {TARGET[:7]}")
''')

code(r'''
# 何をするか: 部品を入れる (npm ci。前の実測で 6 分ほど)。作業フォルダの中だけに入る。
# 戻し方: 不要。途中で失敗したら、もう一度実行する。
assert AUTO.get("checkout", {}).get("status") == "PASS", "先に「取得」のセルを PASS にしてください"
if not (done("install") and ELECTRON.exists()):
    code, out = run([NPM, "ci", "--no-audit", "--no-fund"], REPO, 3600, log="npm-ci")
    if code == 0:
        # スモークがアプリを動かすための道具。ブラウザーはダウンロードしない。
        code, more = run([NPM, "install", "--no-save", "--no-audit", "--no-fund", "playwright-core"], REPO, 1800, log="playwright-core")
        out += more
    print(tail(out))
    ok = code == 0 and ELECTRON.exists() and (REPO / "node_modules" / "playwright-core").exists()
    record("install", "PASS" if ok else "FAIL", f"終了コード {code} / Electron {'あり' if ELECTRON.exists() else 'なし'}")
''')

code(r'''
# 何をするか: 型の検査とビルド。最後に、本棚に書き込む部品 (native_lock) も組み立てる。これだけは FAIL でも先へ進める (VS Build Tools が無い PC では FAIL になる)。
# 戻し方: 不要。もう一度実行すれば作り直す。
assert AUTO.get("install", {}).get("status") == "PASS", "先に「部品を入れる」のセルを PASS にしてください"
for item, script in (("build", "build"), ("typecheck", "typecheck")):
    if not done(item):
        code, out = run([NPM, "run", script], REPO, 1800, log=item)
        print(tail(out, 5))
        record(item, "PASS" if code == 0 else "FAIL", f"npm run {script} 終了コード {code}")
if not done("native_lock"):
    code, out = run([NPM, "run", "build:native", "--workspace", "@maginalia/desktop"], REPO, 1200, log="build-native")
    record("native_lock", "PASS" if code == 0 else "FAIL", f"終了コード {code} " + ("" if code == 0 else tail(out, 3)))
''')

code(r'''
# 何をするか: 単体テストを全部実行する (#205 の確認を兼ねる)。Linux では 2,544 件成功・71 件スキップ・失敗 0。Windows では、スキップした Collector のテストも走る。
# 戻し方: 不要。
if not done("unit_tests"):
    report = WORK / "vitest.json"
    code, out = run([NPX, "vitest", "run", "--config", "vitest.config.mts", "--reporter=dot", "--reporter=json", f"--outputFile.json={report}"], DESKTOP, 3600, log="vitest")
    found = json.loads(report.read_text(encoding="utf-8")) if report.exists() else {}
    failed = [f"{Path(f['name']).name} :: {t['fullName']}" for f in found.get("testResults", []) for t in f.get("assertionResults", []) if t.get("status") == "failed"]
    print(*failed, sep="\n")
    if failed and AUTO.get("native_lock", {}).get("status") != "PASS":
        print("本棚に書き込む部品が無いので、shelf-native-mutex と reviewer-shelf-supplement-native の失敗は、版の不具合ではありません。")
    record("unit_tests", "PASS" if code == 0 and found.get("numTotalTests") else "FAIL",
           f"成功 {found.get('numPassedTests')} 失敗 {found.get('numFailedTests')} スキップ {found.get('numPendingTests')} " + " | ".join(failed[:6]))
''')

code(r'''
# 何をするか: 引用の確認画面 (Reviewer) を動かす準備をし、そのテストを実行する。作業フォルダの中だけに入れ、PC の Python には何も入れない。
# 戻し方: 不要。
if not done("reviewer_ready"):
    code, out = (0, "") if VENV_PY.exists() else run([sys.executable, "-m", "venv", SIDECAR / ".venv"], timeout=600)
    if code == 0:
        code, out = run([VENV_PY, "-m", "pip", "install", "--quiet", "-e", f"{SIDECAR}[test]"], SIDECAR, 1800, log="reviewer-pip")
    record("reviewer_ready", "PASS" if code == 0 else "FAIL", tail(out, 3) or "準備できました")
if AUTO["reviewer_ready"]["status"] == "PASS" and not done("reviewer_tests"):
    code, out = run([VENV_PY, "-m", "pytest", "-q"], SIDECAR, 2400, log="reviewer-pytest")
    record("reviewer_tests", "PASS" if code == 0 else "FAIL", tail(out, 1))
''')

md("""
### スモーク (アプリを自動で動かす確認)

次の 3 つのセルは、アプリの窓を何度も開け閉めします。**終わるまでマウスとキーボードに触れないでください。** 席を外してかまいません。クリップボードの中身は上書きされます。
""")

code(r'''
# 何をするか: スモーク 1。書く画面、注・傍点、引用、画像、表、書き出しのプレビュー、文字認識の取り込み (偽の部品を使う)。
# 戻し方: 不要 (自前の一時データで動く)。
def smoke(name, *extra):
    """1 本を実行する。失敗したら 1 回だけやり直し、両方の終了コードを残す。"""
    if done(name):
        return ""
    codes = []
    for _ in range(2):
        code, out = run([NODE, f"test/{name}.mjs", *extra], DESKTOP, 1500, log=name)
        codes.append(code)
        fails = [line for line in out.splitlines() if line.startswith("FAIL ")]
        if code == 0 and not fails:
            break
    good = codes[-1] == 0 and not fails
    record(name, "PASS" if good else "FAIL", f"終了コード {codes} " + (" | ".join(line[:200] for line in fails[:4]) or ("" if good else " / ".join(tail(out, 3).splitlines())[:400])))
    return out

for name in ("editor-cm6-smoke", "editor-cm6-default-smoke", "editor-cm6-render-smoke", "image-drag-align-smoke", "notes-smoke", "insertion-ui-smoke",
             "quote-insertion-smoke", "quote-correction-smoke", "shelf-capture-smoke", "preflight-smoke", "export-preview-smoke", "export-smoke",
             "knowledge-ocr-smoke", "repository-smoke", "brand-progress-smoke"):
    smoke(name)
''')

code(r'''
# 何をするか: スモーク 2。natural (パネル、配置、別ウィンドウ、タイトルバー、テーマ、書き出し、マウスでの到達)。別ウィンドウの 1 本だけで 5 分ほどかかる。
# 戻し方: 不要。
for name in ("exo-natural-smoke", "exo-natural-dock-smoke", "exo-natural-layout-smoke", "exo-natural-workspaces-smoke", "exo-natural-export-smoke",
             "exo-natural-reach-smoke", "exo-natural-titlebar-smoke", "exo-natural-window-smoke"):
    smoke(name)
smoke("exo-natural-theme-smoke", "--no-shots")
''')

code(r'''
# 何をするか: スモーク 3。シンプル、執筆の記録、全部を合わせたときの動き。最後に、画面 3 種類の起動時間とメモリを測る (ほかのアプリを閉じておくと数字が落ち着く)。
# 戻し方: 不要。
for name in ("exo-simple-smoke", "writing-stats-smoke", "exo-combined-smoke"):
    smoke(name)
out = smoke("exo-measure-smoke")
table = [line for line in out.splitlines() if re.match(r"\| (classic|natural|simple) ", line)]
if table:
    print(*table, sep="\n")
    record("measure_table", "PASS" if len(table) == 3 else "FAIL", " / ".join(table))
''')

md("""
# 後半: 画面を見る確認

次のセルが、見本の Project 3 つ (`研究A`・`研究B`・`研究C`) と見本の本棚を作り、アプリを natural の画面で開きます。

- **「アプリを開き直す」と書いてある所は、アプリを × で閉じてから、このセルをもう一度実行します。** 同じデータのまま開きます。
- 初回だけ、準備のためにアプリが 1 回自動で開いて閉じます。触らずに待ってください。
- 起動のときに「Open Research Table」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください (毎回出ます)。
- Project を開くときは、左の「ファイル」パネルの「Project を開く」を押し、「フォルダー:」の欄に貼り付けます (`研究A` の場所はクリップボードに入っています)。
- パネルの「操作 ▾」は、枠の右上にあります。
""")

code(r'''
# 何をするか: アプリを開く。初回は見本のデータを作る。アプリがもう開いていれば何もしない。
# 戻し方: アプリを × で閉じる。
import struct, zlib
NDLOCR_JSON = None
for base in (os.environ.get("APPDATA"), os.environ.get("LOCALAPPDATA")):
    if base and NDLOCR_JSON is None:
        hits = sorted([*Path(base).glob("*/ndlocr.json"), *Path(base).glob("*/*/ndlocr.json")], key=lambda p: p.stat().st_mtime, reverse=True)
        NDLOCR_JSON = hits[0] if hits else None


def png(path, width, height, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    chunk = lambda tag, data: struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def quote_mark(number):
    return '<!-- maginalia:quote-ref v1 {"quoteId":"ann:01ARZ3NDEKTSV4RRFFQ69G5FB%d","mode":"normal"} -->' % number


def make_sample(root):
    documents = root / "Documents"
    project = documents / "研究A"
    (project / "assets").mkdir(parents=True, exist_ok=True)
    (documents / "書き出し").mkdir(exist_ok=True)
    png(project / "assets" / "図版.png", 800, 400, (60, 140, 100))
    filler = "\n\n".join(f"複数ページを確かめるための段落 {i + 1}。{'人文学のレポートを書くための長い本文がここに続きます。' * 6}" for i in range(30))
    text = "\n".join([
        "# 本稿", "", "## 第一節", "", "見出しの下の本文です。この段落は 1 字下がります。", "",
        "夏目漱石は明治を描いた^[その場に書く注。]と言われる。", "", "この文には番号で注を付ける。", "", "傍点を付けたい言葉がここにある。", "",
        "> 引用の一行目。", "> 引用の二行目。", "", "と述べている。この段落は引用の続きなので、字下げを外して確かめます。", "",
        "| 年 | 出来事 | 備考 |", "|---|:---:|---:|", "| 1868 | **明治**改元 | 右寄せ |", "| 1912 | 大正改元 | 二行目 |", "",
        "![[assets/図版.png]]", "", "- 箇条書き一", "- 箇条書き二", "- 箇条書き三", "", "(漢字)[かん|じ]のルビを含む段落。", "",
        "## 第二節", "", "本棚の引用です。", "", quote_mark(1), "", "Reviewer から来た引用です。", "", quote_mark(2), "", "引用のあとの段落。", "",
        "## 第三節", "", filler, "", "末尾の段落。", ""])
    (project / "本稿.md").write_text(text, encoding="utf-8", newline="\n")
    for name in ("研究B", "研究C"):
        (documents / name).mkdir(exist_ok=True)
        (documents / name / f"{name}の原稿.md").write_text(f"# {name}\n\n## はじめに\n\n{name} の本文です。\n", encoding="utf-8", newline="\n")
    # 見本の本棚に、直せる引用と、Reviewer から来た形の引用を足す
    shelf = documents / "見本の本棚"
    book = "book:01ARZ3NDEKTSV4RRFFQ69G5FB0"
    base = {"version": "0.4", "get": {"date": "202612240900"}}
    source = {"id": book, "kind": "bookwithoutisbn"}
    def put(name, value):
        (shelf / name).write_text(json.dumps(value, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    (shelf / "shelf.magi").write_text("version = 1\ntype = shelf\nid = 5c0e2f0a-6f0b-4c57-9a55-3a8f6f0d1224\n", encoding="utf-8", newline="\n")
    put("books/handout.json", {**base, "type": "book", "id": book, "source": {"kind": "bookwithoutisbn"}, "title": "配布資料", "authors": ["山田太郎"]})
    put("annotations/handout-1.json", {**base, "type": "annotation", "id": "ann:01ARZ3NDEKTSV4RRFFQ69G5FB1", "source": source, "quote": "配布資料から引いた文。", "location": {"page": 3}})
    put("annotations/handout-2.json", {**base, "type": "annotation", "id": "ann:01ARZ3NDEKTSV4RRFFQ69G5FB2", "source": source, "quote": "確認画面から来た文。",
                                       "deviceMetadata": {"maginaliaReviewer": {"version": 2, "annotationId": "123e4567-e89b-42d3-a456-426614174000", "digest": "sha256:sample"}}})
    if NDLOCR_JSON is not None:
        shutil.copyfile(NDLOCR_JSON, root / "userData" / "ndlocr.json")  # 本物の設定は読むだけ。写しを見本の側に置く


assert AUTO.get("build", {}).get("status") == "PASS", "先に「ビルド」のセルを PASS にしてください"
if not STATE["root"] or not Path(STATE["root"]).exists():
    root = Path(tempfile.mkdtemp(prefix="human-", dir=TMP)).resolve()
    code, out = run([NODE, SEED_HELPER, "seed", root], timeout=300, log="seed")
    seed = last_json(out)
    ok = code == 0 and seed.get("naturalUp") and seed.get("projectOpened") and seed.get("quotesFound") == 2
    record("sample", "PASS" if ok else "FAIL", f"終了コード {code} {seed or tail(out, 3)}")
    if ok:
        make_sample(root)
        STATE.update(root=str(root), pid=None, launch=0, snapshots=[])
        save()
if STATE["root"]:
    ROOT = Path(STATE["root"])
    if pid_is_electron(STATE["pid"]):
        print("アプリはもう開いています。")
    else:
        code, out = run([NODE, SPAWN_HELPER, "spawn", ROOT], timeout=120)
        STATE.update(pid=last_json(out).get("pid"), launch=STATE["launch"] + 1)
        time.sleep(8)
        record("launch", "PASS" if pid_is_electron(STATE["pid"]) else "FAIL", f"起動 {STATE['launch']} 回目")
    folder = ROOT / "Documents"
    if WINDOWS:
        subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:MAG_CLIP"], env=child_env(MAG_CLIP=str(folder / "研究A")), stdin=subprocess.DEVNULL, timeout=60)
    print("研究A (クリップボードに入れました):", folder / "研究A")
    print("研究B:", folder / "研究B")
    print("研究C:", folder / "研究C")
    print("書き出しの保存先:", folder / "書き出し")
''')

section("1. 見た目と並べ方", "ことわりがなければ **マウスだけ** で、窓を最大化して確かめます。`研究A` を開き、`本稿.md` を開いてから始めます。", [
    ("N1", "#201-#203", "タブの線と日本語", "画面全体を見る。タブを 2 つ 3 つ押す", "選んでいるタブの下に色の線が見える。日本語が崩れない"),
    ("N2", "#201-#203", "文字とボタンの大きさ", "「表示 ▾」→「文字とボタンの大きさを切り替える」を押し、もう一度押す", "帯・タブ・ボタンが大きくなり、2 回目で戻る"),
    ("N3", "#201-#203 #210", "4 つのテーマ", "「表示 ▾」のテーマを、紙・古書・夜・墨の順に選ぶ。夜では原稿の字も選択してみる。最後は紙に戻す", "帯・パネル・タブが一緒に変わる。原稿の背景・文字・カーソル・選択の色も変わり、夜に白い部品が残らない"),
    ("N4", "#201-#203", "浮く帯", "原稿の第二節の引用を押し、次にふつうの段落を押す", "原稿の上に浮く帯の中身が、引用向けとふつうの行向けで変わる"),
    ("N5", "#201-#203", "左右に並べる", "原稿を右クリック →「右に並べて開く」。文字だけの側を押す。確認したら右側のタブの「閉じる」", "左右に並び、押した側で書ける。閉じても、もう片方は残る"),
    ("N6", "#201-#203", "浮かせる・戻す・移す", "「執筆の記録」の「操作 ▾」→「浮かせる」→「ペインに戻す」→「下ペインへ移す」", "浮く → 右に戻る → 下の枠に移る"),
    ("N7", "#201-#203", "中央には置けない", "「見出し」のタブを原稿の上へドラッグし、少し待って離す", "「置けません」と出て、中央には入らない。英語の文は出ない"),
    ("N8", "#201-#203", "下ペインの高さ", "下ペインの上の仕切りを、上へ大きくドラッグする", "原稿の高さの 1/3 くらいで止まる"),
    ("N9", "#201-#203", "3 段まで", "「配置を初期に戻す」(右下) を押す。「見出し」のタブを右の「執筆の記録」の枠の下の端へドラッグし、次に「注と引用」のタブも同じ所へドラッグ。最後にもう一度「配置を初期に戻す」", "1 回目は 3 段になる。2 回目は「3 段まで」と出る。最後は最初の並びに戻り、原稿は開いたまま"),
    ("N10", "#203", "全部閉じても空にならない", "原稿のタブを全部「閉じる」。そのあと「ファイル」から `本稿.md` を開く", "「原稿」というタブが残り、そこに「閉じる」は出ない。原稿をまた開ける"),
])

section("2. 書く", "`研究A` の `本稿.md` で確かめます。日本語入力とキーボードも使います。戻すときは Ctrl+Z です。", [
    ("W1", "#210 #206 #207", "日本語で書く", "第一節に、ふだんの日本語入力で 2〜3 行書く。右の「執筆の記録」も見る。タブを閉じて開き直す", "変換・確定がいつもどおりで、勝手に何かが入らない。「今日書いた字数」が増える (変換の途中は数えない)。開き直しても同じ"),
    ("W2", "#206", "番号の注", "「番号で注を付ける。」の後ろにカーソルを置き、Ctrl+Shift+P →「注番号を入れて本文を書く」。そのまま日本語で注の本文を打つ", "漱石の行は「注1」と出る。第二節の見出しの手前に本文欄ができてカーソルが移り、カーソルを離すと「注2」と出る"),
    ("W3", "#206", "注を手で打つ", "別の文の後ろで `[^2]` を手で打つ。そのあと Ctrl+Z を 1 回", "カーソルは動かず、本文欄だけできる。Ctrl+Z で本文欄だけ消える"),
    ("W4", "#206", "傍点", "「言葉」を選び、Ctrl+Shift+P →「傍点を付ける・外す」。もう一度で外す。最後は付けておく", "文字の上に点が付き、もう一度で外れる"),
    ("W5", "#197", "引用の字下げ", "`>` の引用 2 行と、第二節の引用を見る。Ctrl+Shift+P →「見出しに合わせた字下げを切り替え」を 2 回", "引用は本文より 2 字ぶん右にあり、`>` は見えない (その行を押すと見える)。切り替えても 2 字下がったまま"),
    ("W6", "#197", "表", "「1912」のセルを押し、日本語入力で「年号」と入れてから表の外を押す。表の中で右クリックし、下に行を足す", "表に見える。押すと `|` の並びに戻って普通に打てる。外に出ると、入れた文字ごと表に戻る"),
    ("W7", "#197", "画像の大きさ (右クリック)", "画像を右クリック →「画像の大きさを変える…」→「50%」。Ctrl+Z で戻し、もう一度 50% にしておく", "画像そのものが見え、本文の幅の約半分になる。Ctrl+Z で戻る。メニューが窓の上に残らない"),
    ("W8", "#197", "画像の大きさ (ドラッグ)", "画像の右下の青い四角をドラッグする。離したあと Ctrl+Z を 1 回", "ドラッグ中に大きさが追いかけ、「N%」と出る。Ctrl+Z 1 回で前の大きさに戻る"),
    ("W9", "#197", "画像の揃え", "画像を右クリック →「この画像を右に揃える」", "画像が右に寄る。画像の行は変わらず、文書の先頭の `---` の中に `image-align` が入る"),
    ("W10", "#197", "字下げしない", "「と述べている。…」の段落で右クリック →「この段落は字下げしない（切り替え）」。別の段落の頭に手で `<<` と打つ", "カーソルが離れると「字下げなし」の札になる。同じ操作でもう一度押すと外れる (確認したら、また付けておく)"),
    ("W11", "#210", "Tab の字下げ", "箇条書きの 2 行目で Tab、Shift+Tab。日本語の変換中と候補を選んでいるときにも Tab。最後に Esc を押し、2 秒以内に Tab", "1 段深く・浅くなる。変換中の Tab は日本語入力の動きのまま。Esc のあとの Tab ではエディタの外へ出る"),
    ("W12", "#210", "検索・置換・取り消し", "Ctrl+F と Ctrl+H で日本語を探して置き換える。Ctrl+Z、Ctrl+Y", "見つかって置き換わり、取り消しとやり直しが効く"),
    ("W13", "#210", "ソースコードモード", "原稿の右上の「</>」、次に「✎」を押す。別の文書のタブへ行って戻る。そのあと、下の「外から書き換える」のセルを実行し、画面に出た案内に従う", "文章とカーソルの位置が残る。戻っても、読み直しても、引用がちゃんと表示される"),
    ("W14", "#206 #202", "引用の誤りを直す", "第二節の「配布資料から引いた文。」を右クリック →「この引用の誤りを直す…」。中を見たら **「キャンセル」**。次に「確認画面から来た文。」で同じことをする", "1 つ目は、引用文とページの入った窓が出る。2 つ目は Reviewer が開き、「この引用は、この Reviewer の記録に見つかりません」と出る (見本なので、それで正しい)"),
])
W13_CELL = r'''
# 何をするか: W13 用。見本の 研究A/本稿.md の最後に、アプリの外から 1 行足す (見本のフォルダの中だけ)。アプリで「保存しました」と出ているときに実行する。
# 戻し方: アプリでその行を消す。
target = Path(STATE["root"]) / "Documents" / "研究A" / "本稿.md"
with target.open("a", encoding="utf-8", newline="\n") as f:
    f.write("\n外から足した一行。\n")
print("1 行足しました。アプリに戻り、最後の行に「外から足した一行。」が出るか (読み直すか聞かれたら読み直す)、引用が表示されるかを見てください。")
'''
# The helper goes between the table and the answers of section 2.
answers_2 = cells.pop()
code(W13_CELL)
answers_2["id"] = f"combined-{len(cells):02d}"
cells.append(answers_2)

section("3. 仕上がりと書き出し", "2 章で付けた傍点・注・画像 50%・右揃え・「字下げなし」が残った `本稿.md` を使います。書き出しの保存先は、起動のセルに出た「書き出し」フォルダにします。", [
    ("O1", "#197 #206", "仕上がりの全ページ", "原稿の右上の「▤」を押し、最後のページまでスクロールする。「縦書き」でもう一度。最後は横書きに戻し「✎」", "「N ページ」と同じ数のページが上から順に並び、最後まで読める。縦書きでも 1 ページ目が一番上"),
    ("O2", "#197 #206", "PDF (横書きと縦書き)", "「書き出す ▾」から、PDF を横書きと縦書きで 1 回ずつ作って開く", "注の番号と本文がある。傍点は横書きで上、縦書きで右。画像は約半分の大きさで右 (縦書きは下) に寄る。「字下げなし」の段落だけ 1 行目が下がらず、`<<` は出ない"),
    ("O3", "#197 #206", "Word", "「書き出す ▾」から Word (DOCX) を作り、Word で開く", "O2 と同じ点が Word でも正しい。画像は本文の幅の約半分"),
])

section("4. ファイルと機能 (マウスだけ)", "文字を打つ所のほかは **マウスだけ** で確かめます。", [
    ("E1", "#204", "新しい本文", "左の「ファイル」の「新しい本文…」を押し、題名を入れて「作る」", "入力の窓が画面の中央に出て、作った文書が一覧に出て開く"),
    ("E2", "#204", "フォルダー", "「新しいフォルダー…」で「図版」を作り、その行を 2 回押す", "一覧に出る。押すと開き、もう一度でたたむ"),
    ("E3", "#204", "名前の変更とごみ箱", "E1 の文書を右クリック →「名前を変更…」。「図版」を右クリック →「ごみ箱へ移動…」", "名前が変わる。「図版」は確認のあと一覧から消え、Windows のごみ箱に入る"),
    ("E4", "#204", "機能の一覧", "「ヘルプ ▾」→「機能の一覧を開く」。組を 3 つ 4 つ開く", "機能が組ごとに並び、今使えないものは薄い。名前が日本語で、意味が分かる"),
    ("E5", "#204", "選んだ文字に効く", "原稿の言葉をダブルクリックで選び、「機能の一覧」の「編集・書式」→「太字」", "選んだ言葉が太字になる"),
    ("E6", "#204", "Project の検索", "「編集 ▾」→「さがす」→「Project 内の Markdown を検索」。言葉を入れて Enter、出た行を押す", "結果が出て、押した文書が開く"),
    ("E7", "#204", "メニュー", "メニューを 5 つとも開き、横に開く組にも重ねる", "すぐ出る。アイコンには必ず言葉が付く。画面の下で切れて選べないものが無い"),
    ("E8", "#204", "保存した版", "「表示 ▾」→「保存した版」→「保管場所を作る…」で名前と場所を選ぶ。「今の状態を版として残す」", "保管場所ができ、版の行が増える"),
    ("E9", "#204", "Research Table", "「ファイル ▾」→「Research Table」→「新しい Research Table…」で名前と場所を選ぶ。「新しい Project…」で作り、「Research Table に戻る」", "作った Project が並び、押すと開く。「Workdesk」という言葉が、画面の文字に残っていない"),
])

section("5. 配置の保存", "「配置」は「表示 ▾」の中にあり、重ねると横に開きます。", [
    ("C1", "#201", "Project ごとの配置", "`研究A` で「執筆の記録」の「操作 ▾」→「このパネルを閉じる」。`研究B` を開き、「見出し」を同じように閉じる。もう一度 `研究A` を開く", "A では「執筆の記録」だけ、B では「見出し」だけが無い"),
    ("C2", "#201", "開き直しても同じ", "**アプリを開き直す。** `研究A` と `研究B` を開く", "閉じる前と同じ並びで開く"),
    ("C3", "#201", "原稿だけ と 執筆", "「配置」→「原稿だけ」、次に「配置」→「執筆」", "1 回ずつで行き来できる。今の配置に ✓ が付く"),
    ("C4", "#201", "名前付きの配置", "枠の幅を変え、「配置」→「今の配置を保存…」。「配置を管理…」で名前を変え、最後に削除する", "一覧に出て切り替えられる。名前の変更と、確認付きの削除ができる"),
    ("C5", "#201", "既定の配置", "「配置」→「引用集め」→「今の配置を既定にする」。初めて `研究C` を開く", "`研究C` が「引用集め」の並びで開く"),
    ("C6", "#201", "JSON", "「配置」→「JSON で書き出す…」で保存。「原稿だけ」に切り替え、「JSON から読み込む…」でそのファイルを選ぶ。最後に画面の下の「元に戻す」", "確認のあと、書き出したときの並びになる。「元に戻す」で「原稿だけ」に戻る"),
    ("C7", "#201", "壊れたファイル", "`研究C` を開いたまま、下の「壊れたファイルを置く」のセルを実行し、`研究B` を開く。知らせを消し、`研究A` → `研究B` と開き直す", "既定の並びで開き、「配置のファイルが読めなかったので…」が 1 回だけ出る"),
])
answers_5 = cells.pop()
code(r'''
# 何をするか: C7 用の「壊れたファイルを置く」。見本の 研究B の配置のファイルを、わざと壊れた中身に置き換える (見本のフォルダの中だけ)。
# 戻し方: 不要 (アプリが壊れたファイルを別の名前で残し、既定の配置で開く)。
target = Path(STATE["root"]) / "Documents" / "研究B" / ".maginalia" / "exo" / "natural" / "layout.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text("{ こわれた", encoding="utf-8")
print("置きました。アプリで 研究B を開いてください。")
''')
answers_5["id"] = f"combined-{len(cells):02d}"
cells.append(answers_5)

section("6. 別のウィンドウとタイトルバー", """`研究A` を開き、「配置」→「執筆」にして `本稿.md` を開いておきます。別のウィンドウにするには、パネルの「操作 ▾」→「別のウィンドウで開く（このパネルだけ）」。
**「★」が付いた所では、下の「ウィンドウの一覧」のセルを実行してください** (窓の題と位置を記録します。読むだけ)。""", [
    ("D1", "#202", "別の窓から引用 ★", "「本棚」を別のウィンドウで開き、検索欄に「思想」と入れて Enter。引用を 1 つ選び「選んだ引用を挿入」★", "別の窓で引用が出て、メインの原稿に入る"),
    ("D2", "#202", "2 枚目の画面 ★", "画面が 2 枚あるときだけ。その窓を 2 枚目へ動かし、もう一度挿入する ★", "見た目が崩れず、引用が入る"),
    ("D3", "#202", "別の窓で日本語入力", "その窓の検索欄を空にし、「しそう」→ 変換 →「思想」を Enter で確定。もう一度 Enter", "確定の Enter では検索が走らず、次の Enter で検索する"),
    ("D4", "#202", "3 通りの戻し方", "(1) その窓の ×、(2) 開き直して「メインのウィンドウに戻す」、(3)「本棚」と「見出し」を別ウィンドウにして「表示 ▾」→「別ウィンドウを全部メインに戻す」", "どれでも、パネルが元の枠に戻る。無くならない"),
    ("D5", "#202", "開き直すと窓が戻る ★", "「本棚」を別のウィンドウにして場所と大きさを変える ★ → **アプリを開き直す** (メインの × で閉じる) → `研究A` を開く ★", "本棚の窓が同じ場所・同じ大きさで戻る。メイン側に二重に出ない"),
    ("D6", "#202", "専用の窓 ★", "「設定」、「書き出す ▾」→「書き出しの設定…」、「ファイル ▾」→「取り込む・確認する」、「ヘルプ ▾」→「MOD の一覧と管理…」を、それぞれ 2 回ずつ開く ★。Reviewer の窓は大きさも変える。「設定」では何か 1 つ変える", "それぞれ 1 枚だけ開き、2 回目は前に出る。中が操作でき、Reviewer は窓いっぱいに出る"),
    ("D7", "#202", "確認の画面の場所", "「設定」の窓で「ユーザー設定をすべてリセット」→ 取りやめる。「配置」→「JSON で書き出す…」→「キャンセル」", "確認の画面が「設定」の窓の上に出る (裏に隠れない)"),
    ("D8", "#202", "タイトルバー", "上の帯の空き所をドラッグ、ダブルクリックで最大化と戻し、— と ☐、Alt+Space、画面の端へスナップ。帯のボタンとメニューも押す", "窓が動き、最大化・スナップができる。帯のボタンも、帯に重なったメニューも押せる"),
    ("D9", "#202", "アイコンと題", "別の窓を 1 つ開き、左上のアイコン、題、タスクバーを見る (タスクバーが Electron のアイコンになるのは、開発中の起動なので問題なし)", "左上は紙色の角丸の `[ ]`。題は「… — MAGINALIA」"),
    ("D10", "#202", "別の窓のテーマと大きさ", "別の窓を開いたまま、メインでテーマを夜にし、文字とボタンを大きくする。確認したら戻す", "別の窓も同じ見た目になる。右上の — ☐ ✕ の色も帯に合う"),
    ("D11", "#202", "すべての窓を閉じる", "「本棚」を別ウィンドウにしたまま、タスクバーのボタンを右クリック →「すべてのウィンドウを閉じる」。**アプリを開き直し**、`研究A` を開く", "本棚が、窓かメインの中のどちらかにある (どちらだったかも書く)"),
])
answers_6 = cells.pop()
window_code = "".join(WINDOW_LIST["source"])
first, rest = window_code.split("\n", 1)
assert "ウィンドウの題と位置を一覧" in first
for old, new in (("REPO, 30)", "REPO, 30)"),):
    rest = rest.replace(old, new)
rest = rest.replace("save_progress()", "save()")
code("# 何をするか: ウィンドウの一覧 (★ の所で実行)。" + first.split(":", 1)[1].strip() + "\n" + rest)
answers_6["id"] = f"combined-{len(cells):02d}"
cells.append(answers_6)

section("7. 執筆の記録と称号", "`研究A` の `本稿.md` を開いて始めます。", [
    ("R1", "#207", "貼り付けと知らせ", "1,000 字以上の文章をどこかからコピーして原稿に貼り付け、そのまま書き続ける", "右下に「はじめの千字」の知らせが出て、数秒で消える (1 章から書いた字数で先に出ていれば、それで PASS)。書いている手が止まらない"),
    ("R2", "#207", "知らせから一覧へ", "「執筆の記録」パネルの「称号を見る」を押す。知らせが出たときは、知らせも押す", "称号の一覧が開く"),
    ("R3", "#207", "掲げる・かくれた称号", "一覧で「掲げる」を押す。「かくれた称号」の「条件を見る」も押す", "画面の上とパネルに、掲げた称号が出る。条件が読める"),
    ("R4", "#207", "概要・グラフ・表", "3 つを順に見る。カレンダーのマスと、グラフの棒にマウスを重ねる", "貼り付けた字数と書いた字数が分かれている。重ねた所に日付と字数が出る"),
    ("R5", "#207", "夜のテーマでの印", "テーマを夜に変えて、称号の印と文字を見る。確認したら戻す", "印の漢字が欠けず、読める"),
    ("R6", "#207", "知らせを止める", "「称号の知らせを止める」を押して閉じ、「書き出す ▾」から Markdown に書き出す", "知らせが出ない"),
    ("R7", "#207", "称号を使わない", "「称号を使わない」を押し、もう一度押して戻す", "称号のタブと掲げた称号が消え、戻すと出る"),
    ("R8", "#207", "開き直しと消去", "**アプリを開き直し**、記録が残っているのを見てから、「記録を消す…」→「消す」", "開き直しても字数と称号が残る。消すとはじめに戻り、原稿は変わらない"),
])

section("8. クラシック", "「表示 ▾」→「画面の形」→「画面の形を切り替える…」でクラシックにします。", [
    ("K1", "#202", "切り替え", "切り替える直前に、原稿に 1 行打つ", "窓の枠が変わり、打った文字が残る。見た目は今までのクラシックと同じ"),
    ("K2", "#204", "ファイルの操作", "新しい文書を作り、名前を変える", "今までどおり、一覧の中で名前を入れる"),
    ("K3", "#197", "文書全体の画像の揃え", "`本稿.md` の画像を右クリック →「この画像の揃えを文書の設定に戻す」。右の「Properties」で「画像の揃え（文書全体）」を「中央揃え」にして Apply。確認したら「指定なし」に戻して Apply", "画像が中央に寄る。Ctrl+Z 1 回で 1 つ前に戻る"),
    ("K4", "#197 #206 #210", "今までの機能", "見出し・箇条書き・ルビ・注・Ctrl+F・ソースコードモード・プレビューを 1 回ずつ使う", "今までどおり見える・動く"),
])

section("9. シンプル", "「画面の形を切り替える…」でシンプルにします。", [
    ("P1", "#208", "切り替え", "シンプルを選んで切り替える", "上に「1 文書をえらぶ」から「4 提出する」までが並ぶ。窓の題と閉じるボタンは Windows のいつもの形"),
    ("P2", "#208", "文書をえらぶ", "`本稿.md` を押す (Project が開いていなければ「Project を開く」)", "「書く」に進み、原稿が出る"),
    ("P3", "#208", "書く", "日本語で 2、3 行書く。「取り消す」「やり直す」「見出しにする」も押す", "変換が途中で切れない。下に「保存しました」と出る"),
    ("P4", "#208", "引用を入れる", "「引用を入れる」→「思想」でさがす → 引用を押す →「この引用を原稿に入れる」", "カーソルのあった所に引用が入る"),
    ("P5", "#208", "仕上がりと提出", "「仕上がりを見る」→「提出する」。「引用と注の抜けを調べる」、「Word ファイルにする」、「PDF にする」を押す", "提出する形のページが出る。両方のファイルができて開け、「書き出しました：ファイル名」と出る"),
    ("P6", "#208 #206", "すべての機能", "「すべての機能」を開き、欄に「画像」、次に hozon と入れる", "しぼりこめて、名前だけで意味が分かる。「画像の大きさと揃え」の組がある"),
    ("P7", "#208 #206", "Reviewer", "「書く」で「確認画面から来た文。」を右クリック →「この引用の誤りを直す…」。確認したら「← もどる」", "Reviewer が画面の中に出て、「見つかりません」と出る (見本なので、それで正しい)。もどると消える"),
    ("P8", "#208", "名前を変える", "「文書をえらぶ」→ 行の右の「操作」→「名前を変更…」", "名前が変わり、一覧のままでいる"),
    ("P9", "#208", "迷わないか", "説明を読まずに、文書を選んでから PDF にするまでを一度通す", "次に押す所で迷わない。迷った所は書く"),
    ("P10", "#208", "ナチュラルに戻す", "「すべての機能」→「画面の形を切り替える…」でナチュラルに戻す", "natural が前と同じように出る"),
    ("Z", "全体", "ほかに気づいたこと", "1〜9 章で気づいたこと、称号の名前で変えたいもの", "変なところがなければ PASS"),
])

md("""
## 10. 段組みのページの写真 (文字認識があるときだけ)

2 段以上のページの写真かスキャンを 1 枚用意し、次のセルの `PHOTO` に場所を書いて実行します。文字認識がこの PC に無ければ、この章は飛ばしてください。
""")
code(r'''
# 何をするか: 本物の文字認識 (NDLOCR-Lite) に、段組みの写真を 1 枚読ませる。写真と設定は読むだけ。
# 戻し方: 不要。
PHOTO = r""      # 例 r"C:\Users\...\page.jpg" (上下が正しい向きの PNG か JPEG)
if not PHOTO or NDLOCR_JSON is None:
    record("ocr_real_page", "NOT VERIFIED", "PHOTO が空です" if NDLOCR_JSON else "この PC に ndlocr.json がありません")
else:
    started, output = time.time(), WORK / "ocr-page.json"
    code, out = run([VENV_PY, "-m", "marginalia_reviewer", "--ocr-page", PHOTO, "--ocr-output", output, "--ndlocr-config", NDLOCR_JSON], SIDECAR, 2400, log="ocr-page")
    if code != 0:
        record("ocr_real_page", "FAIL", tail(out, 4))
    else:
        page = json.loads(output.read_text(encoding="utf-8"))
        print("\n".join(line["text"] for line in page["lines"]))
        record("ocr_real_page", "PASS" if page["layout"]["mode"] == "per-band" and page["lines"] else "FAIL",
               f"読み方 {page['layout']['mode']} / {len(page['lines'])} 行 / {time.time() - started:.0f} 秒")
''')
section("10 の続き: アプリで取り込む", "アプリを開き (閉じていれば「アプリを開く」のセル)、`研究A` で試します。段の数だけ時間がかかります。", [
    ("Q1", "#206", "段の順に読む", "Ctrl+Shift+P →「資料を取り込む…」で同じ写真を取り込み、本文の言葉を検索で探す", "取り込んだ文が、段の順につながっている"),
])

md("""
# 11. 本物の本棚で確かめる (最後・任意)

> **ここから先は、ししょーの本物の本棚と Reviewer の記録に書き込みます。** ここまでの見本とは違い、直した引用は本物の記録に残ります。

- 使うのは **消してよい引用 1 件だけ** にしてください。
- 先に、ふだんの MAGINALIA を閉じてください。
- セルは、本棚と Reviewer の記録の **写しを作業フォルダに取ってから** アプリを開きます。元に戻したいときは、その写しから手で戻せます。
- L3 で足す「URL の無い引用」は、**0.2.20 の exe では表示されません** (記録は壊れません)。
- 「Collector の保存先」を変えるか尋ねる窓が出たら、**「キャンセル」** を押し、結果に書いてください。
- 前半の「ビルド」のセルで `native_lock` が PASS のときだけ進めます。FAIL だったら (VS Build Tools が無い PC)、この章は飛ばして、次の exe で確かめます。
""")
code(r'''
# 何をするか: (1) 本棚と Reviewer の記録の写しを取る (2) 本物の設定でアプリを開く。CONFIRM を書かない限り、何もしない。
# 戻し方: 写しの場所が出るので、必要なら手で戻す。
CONFIRM = ""      # 進めるときだけ "本物の本棚に書き込む" と書く
PROFILE = r""     # ふつうは空のまま (最後に使った設定を選ぶ)。違う設定が選ばれたら、下に出る一覧から場所を書く

profiles = sorted([p.parent for p in Path(os.environ.get("APPDATA") or "/nonexistent").glob("*/shelf_location.yml")], key=lambda p: (p / "shelf_location.yml").stat().st_mtime, reverse=True)
print("本棚の設定がある場所 (新しい順):", *profiles, sep="\n  ")
profile = Path(PROFILE) if PROFILE else (profiles[0] if profiles else None)


def shelf_of(folder):
    found = re.search(r"^private_shelf:[^\n]*\n(?:[ \t]+[^\n]*\n)*?[ \t]+registry:[ \t]*(.+)$", (folder / "shelf_location.yml").read_text(encoding="utf-8-sig").replace("\r\n", "\n"), re.M)
    value = found[1].strip() if found else ""
    if value.startswith('"'):
        value = json.loads(value)
    return Path(value.strip("'")) if value not in ("", "null") else None


def open_real():
    if profile is None or not (profile / "shelf_location.yml").exists():
        return "本棚の設定が見つかりません"
    shelf = shelf_of(profile)
    if shelf is None or not shelf.is_absolute() or not shelf.is_dir():
        return f"本棚のフォルダが見つかりません: {shelf}"
    print("使う設定:", profile, "\n使う本棚:", shelf)
    if CONFIRM != "本物の本棚に書き込む":
        return "CONFIRM が空なので、何もしていません"
    running = run(["powershell", "-NoProfile", "-Command", "(Get-Process | Where-Object { $_.ProcessName -like 'MAGINALIA*' -or $_.ProcessName -eq 'electron' } | ForEach-Object { $_.ProcessName + ' ' + $_.Id }) -join ', '"], timeout=60)[1].strip()
    if running:
        return f"動いているアプリがあります。閉じてから、もう一度実行してください: {running}"
    if AUTO.get("native_lock", {}).get("status") != "PASS":
        return "本棚に書き込む部品がありません (ビルドのセルの native_lock)。この章は次の exe で確かめます"
    backup = WORK / f"backup-{datetime.datetime.now():%Y%m%d-%H%M%S}"
    shutil.copytree(shelf, backup / "shelf", symlinks=True)
    if (profile / "reviewer").is_dir():
        shutil.copytree(profile / "reviewer", backup / "reviewer", symlinks=True)
    record("backup", "PASS", str(backup))
    app = subprocess.Popen([str(ELECTRON), f"--user-data-dir={profile}", str(DESKTOP / "dist" / "main" / "main.js")], cwd=str(DESKTOP), env={k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"})
    time.sleep(8)
    return "本物の設定でアプリを開きました" if app.poll() is None else "アプリがすぐ閉じました。ふだんの MAGINALIA が残っていないか見てください"


print(open_real())
''')
section("11 の続き", "上のセルで開いたアプリで確かめます。終わったら × で閉じます。", [
    ("L1", "#206", "Reviewer で直すと届く", "Reviewer で、承認済みの引用 1 件を「編集する」で直し、もう一度承認する", "本棚と、その引用を使っている原稿の表示が新しい文になる。引用は増えない"),
    ("L2", "#206", "その場で直す", "Collector で取った Web の引用を原稿で右クリックし、「この引用の誤りを直す…」で直す", "直す窓が出て、直すと原稿の表示も変わる"),
    ("L3", "#206", "URL の無い引用", "原稿の文を選び、「選んだ文を Shelf に追加…」で URL を空、題だけ入れて追加する", "本棚に入り、検索で出て、原稿に挿入できる"),
])

md("""
# まとめ

次のセルが、全部の結果を一覧にします。`combined-check-result.json` をスレッドに送ってください。途中までの結果でもかまいません。
""")
code(r'''
# 何をするか: 結果を一覧にして保存する。FAIL は関係する PR と一緒に出す。
# 戻し方: 不要。
save()
rows = [(k, "自動", v) for k, v in AUTO.items()] + [(k, v.get("pr", ""), v) for k, v in HUMAN.items()]
for status, title in (("FAIL", "FAIL"), ("NOT VERIFIED", "未確認にしたもの")):
    chosen = [row for row in rows if row[2]["status"] == status]
    if chosen:
        print(f"■ {title}")
        for key, pr, value in chosen:
            print(f"  {key} ({pr}): {value['detail'][:300]}")
print(f"■ PASS: 自動 {sum(v['status'] == 'PASS' for v in AUTO.values())} 件、画面 {sum(v['status'] == 'PASS' for v in HUMAN.values())} 件")
print("結果のファイル:", RESULT)
print("終わったら、エクスプローラーで消してよいフォルダ (アプリを閉じてから。11 章の写しが要らなくなってから):", WORK)
''')

ids = [json.loads(line.split(":", 1)[0].strip()) for cell in cells if cell["cell_type"] == "code" for line in cell["source"] if line.startswith('    "') and '": "",' in line]
assert len(ids) == len(set(ids)), "duplicate ids"
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
for number, cell in enumerate(cells):
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), f"cell {number}", "exec")
        assert not any(word in "".join(cell["source"]) for word in ("rmtree", "unlink(", "worktree remove", "mklink", "os.remove")), number
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print(OUT.name, len(cells), "cells,", len(ids), "human checks")
