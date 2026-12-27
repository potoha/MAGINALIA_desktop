"""Generate docs/handoff/test-branch-human-notes.ipynb: one Windows check for the test branch that joins PR #212, #221, #222 and #223.

Run:  python docs/handoff/build_test_branch_note.py <commit>
The set-up, build and summary cells are those of after-211-human-notes.ipynb with another commit, work folder and result
file. It never deletes a folder and makes no junction or worktree.
Its text is Japanese on purpose: it is read and filled in by the Product Owner, one cell at a time.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "test-branch-human-notes.ipynb"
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


SMOKES = ["history-tree-smoke", "document-history-smoke", "chapter-outline-smoke", "editor-table-smoke", "tutorial-smoke", "exo-natural-reach-smoke", "backup-sync-electron-probe"]
SECTIONS = [
    ("0. レビューで直した所", "#212〜#215", """
直したばかりの所を先に確かめます。`研究A` の `本稿.md` を開いて始めます。F4 と F5 で使うファイルは、「ファイル」パネルで新しく作る試し用のものです。
""", [
        ("F1", "変換中の操作", "日本語を変換している途中 (下線が出ている間) に、ツールバーの「太字」を押す。そのあと確定して、もう一度押す", "打っていた文が消えたり二重になったりしない。変換中は「日本語の変換中です」のお知らせが出るか、何も起きない。確定後は太字になる"),
        ("F2", "コードや引用を含む太字", "「前 `code` 後」と打ち、3 つをまとめて選んで「太字」を押す。引用が入った 1 段落でも同じように試す", "選んだ全体が太字になる。コードや引用の中身は変わらない"),
        ("F3", "注の見出し", "原稿の終わりに自分で「## 注」と打ち、本文の途中で注を 2 つ入れる", "「注」の見出しは 1 つのままで、注はその下に並ぶ"),
        ("F4", "消した名前への改名", "試し用の a.md と b.md を作って違う文を書く。a.md を削除し、b.md の名前を a.md に変えて開く。Ctrl+Z と「履歴ツリー」を試す", "b.md に書いた文のまま。消した a.md の文は出てこない"),
        ("F5", "大文字と小文字だけの改名", "試し用の memo.md を作って一言書き、名前を Memo.md に変える", "名前が Memo.md になり、中身はそのまま"),
    ]),
    ("1. 履歴ツリーと、前の状態に戻す", "#212", """
`研究A` の `履歴.md` を開いて始めます。右ペインの「履歴ツリー」タブを押すと、手の一覧が出ます。
""", [
        ("H1", "一覧の出方", "「履歴ツリー」を開き、`履歴.md` の終わりに日本語で短い文を 3 回書き足す。1 回ごとに 1 秒ほど待つ", "書くたびに一番上に行が増える。今の状態に ● が付く"),
        ("H2", "取り消し", "Ctrl+Z を 1 回押す", "● が 1 つ下へ動くだけで、行は減らない"),
        ("H3", "分岐", "H2 のまま、別の文を書き足す", "消えた文が「▶ 別の分岐（1 手）」にたたまれて残る"),
        ("H4", "分岐を開く", "「▶ 別の分岐」を押し、中の行を押す。そのあと Ctrl+Z を押す", "原稿がその時の文に変わり、Ctrl+Z で元に戻る"),
        ("H5", "日本語入力", "長めの文を、変換しながら続けて打つ", "変換が途中で切れない。行が 1 字ずつの細切れにならない"),
        ("H6", "置き場所", "「履歴ツリー」のタブを、左ペインや下へドラッグする", "どこに置いても読める。閉じても「表示」から出せる"),
        ("H7", "閉じても残る", "アプリを × で閉じ、「アプリを開く」のセルをもう一度実行して `履歴.md` を開く", "ツリーが閉じる前と同じ。Ctrl+Z もそのまま続けられる"),
        ("H8", "前の状態に戻す", "「ファイル」の「この文書の前の状態を見る…」を開き、1 つ選んで戻す", "選んだ時の本文になる。Ctrl+Z で元に戻せる"),
    ]),
    ("2. 自動の章番号と、まとまりの移動", "#221", """
`章.md` を開いて始めます。戻すときは Ctrl+Z です。
""", [
        ("C1", "番号の付き方", "見出しを見る", "「一つ目の章」に 1、その節に 1-1 と 1-2、「二つ目の章」に 2。題と「はじめに」には番号が無い"),
        ("C2", "区切り", "「書き出し」パネル（無ければ「表示」から開く）の「章番号の区切り」をカンマ、ピリオドに変える", "画面の番号がすぐ 1,1 / 1.1 になる"),
        ("C3", ">> で外す", "「一つ目の章」を右クリックし「この見出しに章番号を付けない（切り替え）」。もう一度で戻す", "その章と下の節の番号が消え、「二つ目の章」が 1 になる。戻すと元どおり"),
        ("C4", "書き出し", "▤ で仕上がりを見て、PDF と Word を書き出す", "画面と同じ番号が出る。`>>` はどこにも出ない"),
        ("C5", "見出しパネル", "「見出し」パネルを開く", "同じ番号が並ぶ"),
        ("D1", "つまみ", "見出しや段落にマウスを載せ、「一つ目の章」の左に出る ⠿ を押す", "章の本文と節まで、まとめて選ばれる"),
        ("D2", "章を移す", "「二つ目の章」の ⠿ を「一つ目の章」の上までドラッグする", "表も末尾の段落も一緒に移り、番号が付け直される"),
        ("D3", "箇条書きと段落", "箇条書きの「甲」を「乙」の下へ、段落を別の場所へドラッグする。途中で Esc も試す", "「甲の子」も一緒に移る。Esc なら何も変わらない"),
        ("D4", "長い原稿", "`長い原稿.md` で、段落を窓の下の端までドラッグする。そのあと終わりのほうで続けて打つ", "見えていなかった所へ置ける。打った字が遅れずに出る"),
        ("D5", "移動と履歴ツリー", "D2 のあと「履歴ツリー」を見て、移す前の行を押す", "移動が 1 手として並び、押すと移す前に戻る"),
    ]),
    ("3. チュートリアル (基礎)", "#222", """
「ヘルプ」の「チュートリアルをえらぶ…」から「基礎」を押して始めます。Research Table の場所を聞かれたら、`Documents` の中に新しいフォルダーを作って選びます。
""", [
        ("T1", "始め方", "「基礎」を押す", "カードが浮かぶ。初級と応用は「準備中」"),
        ("T2", "Project と原稿", "カードの案内どおりに、Project と原稿を作る", "枠が押す所に合っている。作るたびにカードが自分で次へ進む"),
        ("T3", "Capture の案内", "画像をめくる。1 枚押して大きくし、もう一度押して戻す", "スマホでの流れが分かり、文字が読める"),
        ("T4", "引用をさがす", "「3 件を本棚に入れる」を押し、検索欄に日本語入力で「さいわい」と打って Enter", "変換が切れない。引用が出て、カードが進む"),
        ("T5", "引用を置く、見出し", "枠のボタンで引用を入れ、見出しにして、レベルを 1 つ下げる", "引用が出典と一緒に入る。見出しに章番号が付いても、カードの説明と食い違わない"),
        ("T6", "PDF", "PDF に書き出す。1 回目は保存先の窓を「キャンセル」し、2 回目に保存する", "キャンセルしてもそこに留まる。2 回目に PDF ができ、開ける"),
        ("T7", "代わりにやる", "もう一度「基礎」を始め、「代わりにやる」だけで進む。途中でカードを動かし、最後の手前で × を押す", "最後の手前まで行ける。× でカードと枠が消え、作ったものは残る"),
    ]),
    ("4. GitHub バックアップ", "#223", """
**本物の GitHub にはつなぎません。** このパソコンの中だけで動く、テスト用の保存先を使います。承認は自動で済みます。

始める前に `研究A` を開きます（チュートリアルで別の Project になっています）。「ファイル」パネルの「Project を開く」を押し、`研究A` のフォルダーを選びます。
""", [
        ("B1", "説明", "「ファイル」の「バックアップ」から「バックアップ・共有を始める」を押す", "何がどこに送られるかが、読んで分かる"),
        ("B2", "接続", "「GitHub と接続する」を押す。ブラウザーに中身のない確認ページが出たら閉じる", "数秒で「maginalia-test として接続しました」と出る"),
        ("B3", "作成と送り方", "送り方の欄を見てから「このプロジェクトのバックアップ先を作成」を押す", "はじめは「手動」が選ばれている。作ると「同期済み」になる"),
        ("B3b", "保存してすぐ閉じる", "`本稿.md` に 1 行書いて保存し、すぐ × で閉じる。「アプリを開く」のセルをもう一度実行し、研究A を開いて「同期の状態を見る」を開く", "書いた行が残っている。状態は「同期済み」ではなく「履歴に保存済み」(まだ送っていない)"),
        ("B4", "手動で送る", "`本稿.md` に書き足す。1 分待ってから「ファイル」の「バックアップ」の「同期の状態を見る」を開き、「今すぐ同期」を押す", "押すまでは「履歴に保存済み」のまま。押すと「同期済み」になる"),
        ("B5", "別の端末の変更を受け取る", "`本稿.md` を開いたまま下の「別の端末で書き足す」のセルを実行し、アプリで「今すぐ同期」を押す。そのあと続けて書く", "「別の端末で書き足した行」が原稿の終わりに出る。続けて書いて保存できる"),
        ("B6", "送り方を変える", "「バックアップの送り方を変える」で自動を選び、閉じて開き直す", "選んだものが残っている。言葉の意味が分かる"),
        ("B7", "復元", "「別の端末・以前のバックアップから復元」で 1 件選び、`Documents` の中に作った空のフォルダーを選ぶ", "原稿がそろっている"),
        ("B8", "接続を解除", "「バックアップの接続を解除」を押し、出てきた確認でもう一度進む。「同期の状態を見る」を開く", "接続していないことが分かる。原稿はそのまま"),
        ("B9", "クラシックのボタン", "「表示」の「画面の形を切り替える」でクラシックにする。見たら natural に戻す", "右上にバックアップのボタンがあり、ほかの表示と重ならない"),
    ]),
    ("5. そのほか", "全体", """
前の版にあった「細かい履歴」は取り除きました。自動の履歴は、1 章の「履歴ツリー」と「この文書の前の状態を見る…」だけです。
""", [
        ("X1", "細かい履歴が無い", "「ファイル」の「保存した版」を開く。コマンドの検索で「こまかい」と打つ", "「細かい履歴」の項目がどちらにも出ない"),
        ("Z", "ほかに気づいたこと", "言葉、見た目、足りないものを書く", "変なところがなければ PASS"),
    ]),
]

add("markdown", f"""
# テスト用ブランチの実機確認: 履歴ツリー・章番号・チュートリアル・バックアップ

まだマージしていない 4 件 (#212、#221、#222、#223) を 1 本に合わせた版を、この 1 冊で確かめます (版 `{TARGET[:7]}`、ブランチ `{BRANCH}`)。土台の #211〜#220 も入っています。前の版のノートを直したもので、レビューで見つかった不具合の修正が入っています。画面の確認は 70〜100 分ほどですが、章ごとに分けて進められます。

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

- 新しいフォルダを 1 つ作り、そこに一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿、本物の GitHub には触れません。
- ほかの実機ノートとは、同時に動かさないでください (窓とクリップボードが共通のため)。
- 結果は 1 つごとに、このノートと同じフォルダの `test-branch-result.json` に保存します。途中でやめて、最初のコードのセルから続けられます。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。
- #221 と #222 だけの前のノート (`chapter-outline`、`tutorial`) は、この 1 冊で代わりになります。

必要なもの: Git、Node.js 20 以上、Python 3.11 以上。Word は C4 だけで使います。
""")
add("code", change(OLD[1],
    (value_of(OLD[1], "TARGET"), f'TARGET = "{TARGET}"'),
    (value_of(OLD[1], "BRANCH"), f'BRANCH = "{BRANCH}"'),
    (value_of(OLD[1], "WORK"), 'WORK = Path(os.environ.get("MAG_TEST_BRANCH_DIR") or Path(tempfile.gettempdir()) / f"mag-test-{TARGET[:7]}").resolve()  # 別の場所にしたいときは Path(r"E:\\mag-test") のように書き換える'),
    (value_of(OLD[1], "RESULT"), 'RESULT = Path.cwd().resolve() / "test-branch-result.json"'),
    ('f"after-211-result.', 'f"test-branch-result.'),
    ('"note": "after 211"', '"note": "test branch"')))
add("markdown", """
# 前半: 自動の確認

どのセルも、終わったら `[PASS]` か `[FAIL]` が出ます。**FAIL が出ても、次のセルへ進んでかまいません** (「取得」「部品を入れる」「ビルド」の `build` の 3 つだけは、PASS になるまで先へ進めません)。
""")
for index in (3, 4, 5):
    add("code", OLD[index])
add("code", change(OLD[6], ("Linux では 2,648 件成功・71 件スキップ・失敗 0", "Linux では 3,030 件成功・72 件スキップ・失敗 0")))
smoke = OLD[8]
add("code", change(smoke[:smoke.index("for name in (")],
    (smoke.splitlines()[0], "# 何をするか: 4 件の機能を自動で動かす確認 (履歴ツリー、履歴、章番号、表、チュートリアル、メニューの行き先、バックアップ)。窓が何度も開いて閉じるまで 15 分ほど、マウスとキーボードに触れない。クリップボードは上書きされる。"),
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

アプリを × で閉じてから、次のセルを実行してください。テスト用の保存先を止め、結果を一覧にします。`test-branch-result.json` をスレッドに送ってください。途中までの結果でもかまいません。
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
