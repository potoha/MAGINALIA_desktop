"""Generate docs/handoff/test-branch-2-human-notes.ipynb: only what has not yet passed on the real machine after
test-branch-human-notes.ipynb (commit 5314a13).

Run:  python docs/handoff/build_test_branch_2_note.py <commit>
Same cells as build_test_branch_note.py with another work folder and result file, so the filled note stays as it is.
It never deletes a folder and makes no junction or worktree. The text is Japanese on purpose (read by the Product Owner).
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "test-branch-2-human-notes.ipynb"
BRANCH = "claude/project-thread-e1wm3t"
TARGET = subprocess.run(["git", "rev-parse", sys.argv[1]], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()


def sources(name):
    return ["".join(cell["source"]) for cell in json.loads((HERE / name).read_text(encoding="utf-8"))["cells"]]


OLD, CHAPTER = sources("after-211-human-notes.ipynb"), sources("chapter-outline-human-notes.ipynb")
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"testbranch-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def change(text, *changes):
    """Every change must hit exactly once."""
    for before, after in changes:
        assert text.count(before) == 1, (before, text.count(before))
        text = text.replace(before, after)
    return text


def value_of(text, name):
    return next(line for line in text.splitlines() if line.startswith(f"{name} = "))


SMOKES = ["export-preview-smoke", "open-unlinked-project-smoke", "tutorial-smoke"]
SECTIONS = [
    ("1. 前回 FAIL だった 2 つ", "#214・#221", """
`研究A` の `本稿.md` と `章.md` を使います。画面は natural のままです。
""", [
        ("F3", "プレビューの脚注", "`本稿.md` を開き、コマンド (Ctrl+Shift+P) で `>ぷれびゅー` から「プレビュー（読み取り専用）」を開く", "本文の注の場所には小さな番号だけがあり、注の文は本文の後ろに番号順で並ぶ"),
        ("C3", "右クリックの章番号", "`章.md` で「一つ目の章」を右クリックし「この見出しに章番号を付けない（切り替え）」。もう一度で戻す", "項目が出る。その章と下の節の番号が消え、「二つ目の章」が 1 になる。戻すと元どおり"),
    ]),
    ("2. 下の帯とバックアップの状態 (クラシック画面)", "#223", """
新しく足した帯は、**クラシック画面だけ**にあります。「表示」の「画面の形を切り替える」でクラシックにします。`研究A` が開いていなければ開き直してください。

**本物の GitHub にはつなぎません。** このパソコンの中のテスト用の保存先を使い、承認は自動で済みます。状態の表示は、変わるまで 1 分ほどかかることがあります。
""", [
        ("S1", "帯の出方", "クラシックにして、窓の一番下を見る。☁ を押す", "「バックアップは未設定です」と読める。送り方の欄は無い。小さな欄に「バックアップを設定」が出る。本文や右下のお知らせと重ならない"),
        ("S2", "設定する", "「バックアップを設定」から「GitHub と接続する」を押し (確認ページは閉じる)、「このプロジェクトのバックアップ先を作成」を押して窓を閉じる", "帯が「HH:MM 同期しました」になり、隣に送り方の欄 (手動同期) が出る"),
        ("S3", "未同期", "`本稿.md` に 1 行書いて保存し、1 分ほど待つ", "「未同期のコンテンツがあります」になり、雲の形が変わる"),
        ("S4", "今すぐ同期", "☁ を押して「今すぐ同期」を押す", "「同期しました」の時刻が新しくなる。欄に最後に同期した時刻が出る"),
        ("S5", "終了するときに同期", "帯の欄で「終了するときに同期」を選ぶ。1 行書いて保存し、× で閉じる。「アプリを開く」のセルをもう一度実行して `研究A` を開く", "選んだものが残り、「未同期」ではなく「同期しました」になっている"),
    ]),
    ("3. Research Table があるときに、外の Project を開く", "#222", """
前回、開けなくなった所です。コマンド (Ctrl+Shift+P) で操作します。画面はどちらでもかまいません。

1. `>りさーちてーぶるをつくる` → `Documents` の中に新しいフォルダーを作って選び、名前を入れます。
2. `>あたらしいぷろじぇくと` → 名前を入れます (Table の中の Project ができます)。
""", [
        ("U1", "Project の中から", "`>ほかのぷろじぇくとをひらく` で `研究A` のフォルダーを選ぶ", "「どのResearch Tableにも属していません」と聞かれ、「開く」で研究A が開く"),
        ("U2", "Table のホームから", "`>りさーちてーぶるにもどる` のあと、U1 と同じことをする", "同じように聞かれて、研究A が開く"),
        ("Z", "ほかに気づいたこと", "言葉、見た目、足りないものを書く", "変なところがなければ PASS"),
    ]),
]

add("markdown", f"""
# テスト用ブランチの実機確認 2: まだ確かめていない所だけ

前のノート (版 5314a13) で PASS だった項目は入っていません。版 `{TARGET[:7]}` (ブランチ `{BRANCH}`) を使います。画面の確認は 15〜20 分ほどです。

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

- 前とは別の新しいフォルダを作り、一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿、本物の GitHub には触れません。
- 前のノートとその結果 (`test-branch-result.json`) は書き換えません。このノートの結果は `test-branch-2-result.json` に保存します。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。
- ほかの実機ノートとは、同時に動かさないでください。

必要なもの: Git、Node.js 20 以上、Python 3.11 以上。
""")
add("code", change(OLD[1],
    (value_of(OLD[1], "TARGET"), f'TARGET = "{TARGET}"'),
    (value_of(OLD[1], "BRANCH"), f'BRANCH = "{BRANCH}"'),
    (value_of(OLD[1], "WORK"), 'WORK = Path(os.environ.get("MAG_TEST_BRANCH_DIR") or Path(tempfile.gettempdir()) / f"mag-test-{TARGET[:7]}").resolve()  # 別の場所にしたいときは Path(r"E:\\mag-test") のように書き換える'),
    (value_of(OLD[1], "RESULT"), 'RESULT = Path.cwd().resolve() / "test-branch-2-result.json"'),
    ('f"after-211-result.', 'f"test-branch-2-result.'),
    ('"note": "after 211"', '"note": "test branch 2"')))
add("markdown", """
# 前半: 自動の確認

どのセルも、終わったら `[PASS]` か `[FAIL]` が出ます。**FAIL が出ても、次のセルへ進んでかまいません** (「取得」「部品を入れる」「ビルド」の `build` の 3 つだけは、PASS になるまで先へ進めません)。
""")
for index in (3, 4, 5):
    add("code", OLD[index])
add("code", change(OLD[6], ("Linux では 2,648 件成功・71 件スキップ・失敗 0", "Linux では 3,039 件成功・72 件スキップ・失敗 0")))
smoke = OLD[8]
add("code", change(smoke[:smoke.index("for name in (")],
    (smoke.splitlines()[0], "# 何をするか: プレビュー、Table の外の Project を開く、チュートリアルを自動で動かす確認。窓が何度も開いて閉じるまで 10 分ほど、マウスとキーボードに触れない。クリップボードは上書きされる。"),
    ("def smoke(", 'os.environ["PLAYWRIGHT_MODULE"] = "playwright-core"  # バックアップの確認が使う道具の名前\n\n\ndef smoke('),
) + f"for name in {tuple(SMOKES)!r}:\n    smoke(name)")
add("markdown", """
# 後半: 画面を見る確認

次のセルが、テスト用の保存先を起動し、見本の Project (`研究A`) と見本の本棚を作って、アプリを natural の画面で開きます。

- 初回だけ、準備のためにアプリが 1 回自動で開いて閉じます。触らずに待ってください。
- 「Open Research Table」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください。
- 左の「ファイル」パネルの「Project を開く」を押し、「フォルダー:」の欄に貼り付けます (`研究A` の場所はクリップボードに入っています)。
- 窓は最大化しておくと見やすくなります。
""")
HOST = '''def host_is_up():
    try:
        with socket.create_connection(("127.0.0.1", STATE.get("port") or 1), timeout=1):
            return True
    except OSError:
        return False


def start_host():
    """このパソコンの中だけで動く、テスト用の保存先。host-stop.txt ができると自分で終わる。"""
    if host_is_up():
        return
    if any(HOST_ROOT.rglob("*.git")):
        print("テスト用の保存先を起動し直しました。前に作ったバックアップ先はもう使えません。B を続けるときは、結果に「途中で再起動」と書いてください。")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    HOST_ROOT.mkdir(exist_ok=True)
    stop = WORK / f"host-stop-{port}.txt"
    runner = WORK / "host.mjs"
    runner.write_text("\\n".join([
        'import fs from "node:fs";',
        f"const {{ startFakeGitHost }} = await import({json.dumps((DESKTOP / 'test' / 'fake-git-host.mjs').as_uri())});",
        "const [root, port, stop] = process.argv.slice(2);",
        "const host = await startFakeGitHost({ root, port: Number(port) });",
        'setInterval(() => host.controls.device("approved"), 1000);  // 承認は自動',
        "setInterval(() => { if (fs.existsSync(stop)) process.exit(0); }, 1000);", ""]), encoding="utf-8", newline="\\n")
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
    subprocess.Popen([NODE, str(runner), str(HOST_ROOT), str(port), str(stop)], cwd=str(DESKTOP), env=child_env(),
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **flags)
    STATE["port"] = port
    save()
    for _ in range(40):
        if host_is_up():
            break
        time.sleep(0.5)
    record("backup_host", "PASS" if host_is_up() else "FAIL", f"127.0.0.1:{port}")


'''
launch = CHAPTER[7]
add("code", change(launch,
    (launch.splitlines()[0], '# 何をするか: アプリとテスト用の保存先を開く。初回は見本のデータを作る。アプリがもう開いていれば何もしない。\nimport socket\n\nHOST_ROOT = WORK / "backup-host"'),
    ("# 戻し方: アプリを × で閉じる。\n", "# 戻し方: アプリを × で閉じる。保存先は、最後の「片付け」のセルで止める。\n"),
    ("def make_sample(root):", HOST + "def make_sample(root):"),
    ('        "第二章.md":', '        "履歴.md": "# 履歴の確認\\n\\n" + "鴎外の日記を読み、漱石の手紙と比べる。" * 12 + "\\n\\nここから書き足す。\\n",\n        "第二章.md":'),
    ("    files = {\n", '    import uuid\n    # MAGINALIA の Project の印。これが無いただのフォルダは、バックアップできない。\n    marker = f"# MAGINALIA Desktop のフォルダ識別子です。\\nversion = 1\\ntype = project\\nid = {uuid.uuid4()}\\nparent = null\\n"\n    files = {"project.magi": marker,\n'),
    ('        code, out = run([NODE, SPAWN_HELPER, "spawn", ROOT], timeout=120)\n',
     '        start_host()\n'
     '        os.environ.update(MAGINALIA_TEST_SYNC_HOST=f"http://127.0.0.1:{STATE[\'port\']}", MAGINALIA_TEST_SYNC_CLIENT_ID="Iv1.fake-client-id")\n'
     '        code, out = run([NODE, SPAWN_HELPER, "spawn", ROOT], timeout=120)\n'
     '        for name in ("MAGINALIA_TEST_SYNC_HOST", "MAGINALIA_TEST_SYNC_CLIENT_ID"):\n'
     '            os.environ.pop(name)\n')))
ANSWER_HEAD = '# 何をするか: 上の表の結果を書いて記録する。"PASS" か "FAIL 見たこと" と書く。空のままなら「まだ」のまま。\n# 戻し方: 書き直して、もう一度実行する。消したい項目は "未確認" と書く。\n'
for title, pr, intro, checks in SECTIONS:
    rows = "\n".join(f"| {key} | {do} | {good} |" for key, _, do, good in checks)
    add("markdown", f"## {title} ({pr})\n{intro}\n| id | やること | こうなれば PASS |\n|---|---|---|\n{rows}")
    if any(key == "B5" for key, *_ in checks):
        add("code", '''
# 何をするか: B5 で使う「別の端末で書き足す」。テスト用の保存先に、本稿.md へ 1 行足した変更を送る。アプリの中のファイルには直接触れない。
# 戻し方: アプリで受け取る前なら何も変わらない。受け取ったあとは、その行を消して保存する。
found = [repo for repo in HOST_ROOT.rglob("*.git") if "本稿.md" in run([GIT, "-c", "core.quotepath=false", "--git-dir", repo, "ls-tree", "--name-only", "main"], timeout=60)[1].splitlines()]
if len(found) != 1:
    print("先に B3 で、研究A のバックアップ先を作ってください (見つかった数:", len(found), ")")
else:
    other = Path(tempfile.mkdtemp(prefix="other-device-", dir=TMP))
    code, out = run([GIT, "-c", "core.autocrlf=false", "clone", "-q", found[0], other], timeout=120)
    if code == 0:
        page = other / "本稿.md"
        page.write_bytes(page.read_bytes().rstrip(b"\\r\\n") + "\\n\\n別の端末で書き足した行。\\n".encode("utf-8"))
        for args in (["-c", "core.autocrlf=false", "-c", "user.name=other", "-c", "user.email=other@example.invalid", "commit", "-qam", "別の端末"], ["push", "-q", "origin", "HEAD:main"]):
            code, more = run([GIT, *args], other, 120)
            out += more
            if code != 0:
                break
    print("送りました。アプリで「今すぐ同期」を押してください。" if code == 0 else tail(out))
''')
    lines = "\n".join(f'    "{key}": "",  # {name}' for key, name, *_ in checks)
    prs = ", ".join(f'"{key}": "{pr}"' for key, *_ in checks)
    add("code", f"{ANSWER_HEAD}answer({{\n{lines}\n}}, prs={{{prs}}})")
add("markdown", """
# まとめ

アプリを × で閉じてから、次のセルを実行してください。テスト用の保存先を止め、結果を一覧にします。`test-branch-2-result.json` をスレッドに送ってください。途中までの結果でもかまいません。
""")
summary = CHAPTER[11]
items = {title: {key: name for key, name, *_ in checks} for title, _, _, checks in SECTIONS}
add("code", change(summary,
    (summary.splitlines()[0], "# 何をするか: 片付けとまとめ。テスト用の保存先を止め、結果を一覧にして保存する。FAIL は関係する PR と一緒に出す。"),
    ("# 戻し方: 不要。\n", '# 戻し方: 画面の確認を続けるときは、「アプリを開く」のセルをもう一度実行する (B は最初からになる)。\nif STATE.get("port"):\n    (WORK / f"host-stop-{STATE[\'port\']}.txt").write_text("stop\\n", encoding="utf-8")\n'),
    (value_of(summary, "AUTO_ITEMS"), f'AUTO_ITEMS = {["tools", "checkout", "install", "build", "typecheck", "native_lock", "unit_tests", *SMOKES, "sample", "backup_host", "launch"]!r}'),
    (value_of(summary, "ITEMS"), f"ITEMS = {items!r}")))

for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
    text = "".join(cell["source"])
    for word in ("rmtree", "unlink(", "worktree", "mklink", "os.remove"):
        assert word not in text, (cell["id"], word)
OUT.write_text(json.dumps({"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print(OUT.name, TARGET[:7], len(cells), "cells,", sum(len(section[3]) for section in SECTIONS), "checks")
