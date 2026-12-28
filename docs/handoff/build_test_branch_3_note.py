"""Generate docs/handoff/test-branch-3-human-notes.ipynb: what has no real-machine record before merging into dev0.2.x
(#213 to #220, and the backup status in natural's status line).

Run:  python docs/handoff/build_test_branch_3_note.py <commit>
The unfilled chapters 2, 4, 5 and 6 of after-211-human-notes.ipynb are taken as they are. It never deletes a folder and
makes no junction or worktree. The text is Japanese on purpose (read by the Product Owner).
"""
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "test-branch-3-human-notes.ipynb"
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


SMOKES = ["exo-natural-backup-footer-smoke", "reference-view-smoke"]


def table(name):
    """The id/do/good rows of the chapters of the after-211 note that were never filled in."""
    found = {}
    for text in sources("after-211-human-notes.ipynb"):
        head = text.splitlines()[0] if text else ""
        if head.startswith("## " + name):
            for key, do, good in re.findall(r"^\| ([A-Z]+\d+) \| (.*?) \| (.*?) \|\s*$", text, re.M):
                if key != "Z":
                    found[key] = (key, do.split("。")[0][:18], do, good)
    assert found, name
    return list(found.values())


notes = table("2.")
notes[0] = ("O1", "仕上がり", "`本稿.md` の 3 つの行に下線・打ち消し・ハイライトを付ける。原稿の右上の「▤」を押し、最後までスクロールする", "本文に注の番号があり、最後の「注」の見出しの下に 2 つの注の文が並ぶ。下線・打ち消し・ハイライトも見える")
SECTIONS = [
    ("1. 注・仕上がり・文字数", "#213・#214", """
`研究A` の `本稿.md` を開いて始めます。画面は natural です。
""", notes),
    ("2. ファイル一覧", "#215", """
左の「ファイル」パネルで確かめます。
""", table("4.")),
    ("3. 入力の速さとボタン", "#216", """
ふつうに使うつもりで、待たされる感じが無いかを見ます。
""", table("5.")),
    ("4. 検索と置換の欄", "#217", """
`本稿.md` を開いて、Ctrl+F (置換は Ctrl+H) で始めます。
""", [
        ("W1", "日本語で探す", "Ctrl+F で欄を開き、日本語入力で言葉を打つ。変換を Enter で決め、もう一度 Enter", "変換の確定では動かず、次の Enter で次の場所へ進む"),
        ("W2", "件数", "何度か出る言葉 (例: 長い本文) を探し、↓ ↑ を押す", "「3 / 12」のような数が合い、いまの場所が枠で囲まれる"),
        ("W3", "名前", "↓ ↑ Aa ab .* × にマウスを載せる", "日本語の名前が出る"),
        ("W4", "置換", "Ctrl+H で「置換」と「すべて置換」をして、Ctrl+Z", "置き換わり、Ctrl+Z で戻る"),
        ("W5", "夜と細い幅", "テーマを夜にして欄を開く。原稿のパネルを細くする", "文字が読め、ボタンが重ならない"),
    ]),
    ("5. 表をそのまま編集する", "#220", """
`表.md` を開いて始めます。戻すときは Ctrl+Z です。
""", [
        ("E1", "見え方", "表のマスを押す", "縦棒 | や |---| が出ず、罫線の表のまま"),
        ("E2", "日本語を打つ", "マスに日本語を打ち、Tab で次のマスへ進む。最後のマスで Tab", "打った字はそのマスだけに入る。最後で行が増える"),
        ("E3", "改行と縦棒", "マスで Shift+Enter を押して続けて打ち、| も打つ", "マスの中で改行される。| は文字になり、表は崩れない"),
        ("E4", "矢印と削除", "矢印で表の外へ出る。表のすぐ後ろで Backspace を 1 回、もう 1 回", "外へ出られる。1 回目で表全体が選ばれ、2 回目で消える"),
        ("E5", "つまみと＋", "表にマウスを載せ、行と列のつまみをドラッグし、「＋」を押す", "行や列が移り、増える"),
        ("E6", "右クリック", "マスを右クリックし、行を足す・列の揃え・並べ替えを試す", "書いたとおりに変わる"),
        ("E7", "貼り付け", "表計算ソフトか表のマスをいくつか選んでコピーし、マスに貼る", "そのマスから順に入り、足りない行と列が増える"),
    ]),
    ("6. メモリを減らした所", "#219", """
動きが変わっていないことだけを見ます。
""", [
        ("M1", "長い原稿の PDF", "`長い原稿.md` を開き、「書き出す ▾」→「PDF にする」で `書き出し` に保存して開く", "最後まで書き出されていて、開ける (数秒かかってよい)"),
        ("M2", "画像", "画像ファイルを 1 つ原稿へドラッグし、大きさを変える", "画像が入り、大きさが変わる"),
    ]),
    ("7. 下の帯 (natural) とほかの画面", "#223", """
**本物の GitHub にはつなぎません。** このパソコンの中のテスト用の保存先を使います。状態の表示は、変わるまで 1 分ほどかかることがあります。
""", [
        ("N1", "帯の出方", "natural の下の帯を見て、☁ を押す", "帯は 1 本のままで、その中に「バックアップは未設定です」がある。小さな欄が切れずに出る"),
        ("N2", "設定と同期", "「バックアップを設定」から接続して、保存先を作る。`本稿.md` に 1 行書いて保存し、1 分後に ☁ の「今すぐ同期」", "「同期しました」→「未同期のコンテンツがあります」→「同期しました」と変わる"),
        ("N3", "送り方の欄", "帯の送り方の欄を開いて、選び直す", "帯の中に収まり、選べる"),
    ] + table("6.")),
    ("8. 別の Project の文書を横に開く", "#218", """
コマンド (Ctrl+Shift+P) で準備します。

1. `>りさーちてーぶるをつくる` → `Documents` の中に新しいフォルダーを作って選び、名前を入れます。
2. `>あたらしいぷろじぇくと` で「資料の研究」を作り、新しい本文に 1 行書いて保存します。
3. もう一度 `>あたらしいぷろじぇくと` で「下書き」を作り、新しい本文を開きます。
""", [
        ("R1", "開く", "「ファイル」パネルの「別の Project の文書を見る…」で、「資料の研究」の本文を選ぶ", "原稿の横に出て、Project と文書の名前と「見るだけ」が出る"),
        ("R2", "見るだけ", "横の枠で文字を打ち、貼り付ける。自分の原稿にも書く", "横は変わらず、書けないことが出る。原稿には普通に書ける"),
        ("R3", "コピー", "横の文を選んでコピーし、原稿に貼る", "原稿に入る"),
        ("R4", "閉じて開く", "横の枠を閉じ、もう一度開く。`>` で閉じる操作もできる", "原稿のタブやカーソルは変わらない"),
        ("Z", "ほかに気づいたこと", "言葉、見た目、足りないものを書く", "変なところがなければ PASS"),
    ]),
]

add("markdown", f"""
# テスト用ブランチの実機確認 3: マージの前に、記録のない所

dev0.2.x にマージする前の確認です。実機で確かめた記録がない所 (#213〜#220、natural の下の帯) だけを集めました。版 `{TARGET[:7]}` (ブランチ `{BRANCH}`)。画面の確認は 40〜60 分ほどで、章ごとに分けて進められます。

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

- 新しいフォルダを作り、一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿、本物の GitHub には触れません。
- 結果は `test-branch-3-result.json` に保存します。前のノートと結果は書き換えません。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。
- ほかの実機ノートとは、同時に動かさないでください。

必要なもの: Git、Node.js 20 以上、Python 3.11 以上。Word は O5 だけで使います。
""")
add("code", change(OLD[1],
    (value_of(OLD[1], "TARGET"), f'TARGET = "{TARGET}"'),
    (value_of(OLD[1], "BRANCH"), f'BRANCH = "{BRANCH}"'),
    (value_of(OLD[1], "WORK"), 'WORK = Path(os.environ.get("MAG_TEST_BRANCH_DIR") or Path(tempfile.gettempdir()) / f"mag-test-{TARGET[:7]}").resolve()  # 別の場所にしたいときは Path(r"E:\\mag-test") のように書き換える'),
    (value_of(OLD[1], "RESULT"), 'RESULT = Path.cwd().resolve() / "test-branch-3-result.json"'),
    ('f"after-211-result.', 'f"test-branch-3-result.'),
    ('"note": "after 211"', '"note": "test branch 3"')))
add("markdown", """
# 前半: 自動の確認

どのセルも、終わったら `[PASS]` か `[FAIL]` が出ます。**FAIL が出ても、次のセルへ進んでかまいません** (「取得」「部品を入れる」「ビルド」の `build` の 3 つだけは、PASS になるまで先へ進めません)。
""")
for index in (3, 4, 5):
    add("code", OLD[index])
add("code", change(OLD[6], ("Linux では 2,648 件成功・71 件スキップ・失敗 0", "Linux では 3,039 件成功・72 件スキップ・失敗 0")))
smoke = OLD[8]
add("code", change(smoke[:smoke.index("for name in (")],
    (smoke.splitlines()[0], "# 何をするか: natural の下の帯と、別の Project の文書を自動で動かす確認。窓が何度も開いて閉じるまで 5 分ほど、マウスとキーボードに触れない。クリップボードは上書きされる。"),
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

アプリを × で閉じてから、次のセルを実行してください。テスト用の保存先を止め、結果を一覧にします。`test-branch-3-result.json` をスレッドに送ってください。途中までの結果でもかまいません。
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
