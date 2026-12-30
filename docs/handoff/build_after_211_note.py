"""Generate docs/handoff/after-211-human-notes.ipynb: the Windows check of what was added after the combined check (#212-#216,
and the logo and the × that joined #211 after its notebook was pinned).

Run:  python docs/handoff/build_after_211_note.py
The set-up cells are taken from combined-check-human-notes.ipynb, with another commit, work folder and result file, so the two
notebooks never touch each other's files. It never deletes a folder and makes no junction.
Its text is Japanese on purpose: it is read and filled in by the Product Owner, one cell at a time.
"""
import json
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "after-211-human-notes.ipynb"
TARGET = subprocess.run(["git", "rev-parse", "91de531"], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
OLD_TARGET = "3d2d3e87179d118b114639e5444768ba7592692e"
OLD = ["".join(cell["source"]) for cell in json.loads((HERE / "combined-check-human-notes.ipynb").read_text(encoding="utf-8"))["cells"]]

cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"after211-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def md(text):
    add("markdown", text)


def code(text):
    add("code", text)


def reuse(index, *changes):
    """A code cell of the combined notebook; every change must hit exactly once."""
    text = OLD[index]
    for before, after in changes:
        assert text.count(before) == 1, (index, before, text.count(before))
        text = text.replace(before, after)
    code(text)


def section(title, intro, rows):
    """One table of checks and, right under it, the cell where the answers go. rows: (id, PRs, short name, steps, done when)."""
    table = "\n".join(f"| {i} | {steps} | {done} |" for i, _, _, steps, done in rows)
    md(f"## {title}\n\n{intro}\n\n| id | やること | こうなれば PASS |\n|---|---|---|\n{table}")
    lines = "\n".join(f'    "{i}": "",  # {name}' for i, _, name, _, _ in rows)
    prs = {i: p for i, p, *_ in rows}
    code(f"""# 何をするか: 上の表の結果を書いて記録する。"PASS" か "FAIL 見たこと" と書く。空のままなら「未確認」。
# 戻し方: 書き直して、もう一度実行する。消したい項目は "未確認" と書く。
answer({{
{lines}
}}, prs={json.dumps(prs, ensure_ascii=False)})""")


md(f"""
# 追加分の実機確認: #211 のあとに増えたもの

前の「まとめ実機確認」(版 `3d2d3e8`) のあとに増えた分だけを、この 1 冊で確かめます (版 `{TARGET[:7]}`)。

- #211 に後から入れたもの: ロゴ、原稿のタブの ×、前のノートの結果を受けた直し
- 履歴 (#212)、ツールバーと文字数 (#213)、注のまとめ (#214)、ファイル一覧 (#215)、入力の速さ (#216)

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

## 知っておくこと
- **前のノートとは、フォルダも結果のファイルも別です。** 前のノートが途中でも、結果は混ざりません。ただし窓とクリップボードは共通なので、**2 冊を同時には動かさないでください。** 前のノートのアプリも、閉じてから始めます。
- 新しいフォルダを 1 つ作り、そこに一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿には触れません。
- **途中でやめられます。** 結果は 1 つごとに、このノートと同じフォルダの `after-211-result.json` に保存します。続きは、最初のコードのセルを実行してから、止めた所へ進んでください。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。

## 必要なもの
Git、Node.js 20 以上、Python 3.11 以上。2 章で Word を使います (無ければ飛ばせます)。
""")
reuse(1, (OLD_TARGET, TARGET), ('BRANCH = "claude/project-thread-v4x9hf"', 'BRANCH = "claude/project-thread-r1xgsx"'),
      ('os.environ.get("MAG_CHECK_DIR")', 'os.environ.get("MAG_AFTER211_DIR")'), ('f"mag-check-{TARGET[:7]}"', 'f"mag-after211-{TARGET[:7]}"'),
      ('Path(r"E:\\mag-check")', 'Path(r"E:\\mag-after211")'),
      ('"combined-check-result.json"', '"after-211-result.json"'), ('f"combined-check-result.{', 'f"after-211-result.{'), ('"note": "combined check"', '"note": "after 211"'))
md(OLD[2])
reuse(3)
reuse(4)
reuse(5)
reuse(6, ("単体テストを全部実行する (#205 の確認を兼ねる)。Linux では 2,544 件成功", "単体テストを全部実行する。Linux では 2,648 件成功"),
      ('"vitest.config.mts", "--reporter=dot"', '"vitest.config.mts", "--maxWorkers=2", "--reporter=dot"'))
md("""
### スモーク (アプリを自動で動かす確認)

次のセルは、アプリの窓を何度も開け閉めします。**終わるまでマウスとキーボードに触れないでください。** 席を外してかまいません。クリップボードの中身は上書きされます。
""")
SMOKES = ("document-history-smoke", "document-history-formats-smoke", "exo-natural-toolbar-smoke", "manuscript-count-smoke", "notes-smoke",
          "export-preview-smoke", "exo-natural-explorer-smoke", "explorer-smoke", "exo-natural-dock-smoke", "exo-simple-smoke", "mod-manager-smoke",
          "editor-cm6-render-smoke", "exo-natural-window-smoke")
smoke = OLD[9]
start, end = smoke.index("def smoke("), smoke.index("for name in (")
code("""
# 何をするか: スモーク。履歴、書式のボタンと取り消し、ツールバー、文字数、注、書き出しのプレビュー、ファイル一覧 (natural とクラシック)、タブの ×、シンプル、MOD、表、別のウィンドウ。最後の 1 本だけで 5 分ほどかかる。
# 戻し方: 不要 (自前の一時データで動く)。
""" + smoke[start:end] + f"""for name in {SMOKES}:
    smoke(name)
""")
md("""
# 後半: 画面を見る確認

次のセルが、見本の Project (`研究A`) を作り、アプリを natural の画面で開きます。

- **「アプリを開き直す」と書いてある所は、アプリを × で閉じてから、このセルをもう一度実行します。** 同じデータのまま開きます。
- 初回だけ、準備のためにアプリが 1 回自動で開いて閉じます。触らずに待ってください。
- 起動のときに「Open Research Table」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください (毎回出ます)。
- 左の「ファイル」パネルの「Project を開く」を押し、「フォルダー:」の欄に貼り付けます (`研究A` の場所はクリップボードに入っています)。
""")
opening = OLD[13]
opening = opening[opening.index('assert AUTO.get("build"'):]
for gone in ('    print("研究B:", folder / "研究B")\n', '    print("研究C:", folder / "研究C")\n'):
    assert opening.count(gone) == 1
    opening = opening.replace(gone, "")
code('''
# 何をするか: アプリを開く。初回は見本のデータを作る。アプリがもう開いていれば何もしない。
# 戻し方: アプリを × で閉じる。
def make_sample(root):
    documents = root / "Documents"
    project = documents / "研究A"
    (documents / "書き出し").mkdir(exist_ok=True)
    (project / "資料").mkdir(parents=True, exist_ok=True)
    filler = "\\n\\n".join(f"複数ページを確かめるための段落 {i + 1}。{'人文学のレポートを書くための長い本文がここに続きます。' * 6}" for i in range(12))
    files = {
        "本稿.md": "\\n".join([
            "# 本稿", "", "## 第一節", "", "夏目漱石は明治を描いた^[一つ目の注の文。]と言われる。", "", "見出しにする行", "",
            "太字にする文です。", "", "下線を引く文です。", "", "打ち消す文です。", "", "色を付ける文です。", "", "つなぐ行の一", "つなぐ行の二", "", "表はこの行の下に入れます。", "",
            filler, "", "## 第二節", "", "森鴎外は日記を残した^[二つ目の注の文。]とされる。", "", "末尾の段落。", ""]),
        "第二章.md": "# 第二章\\n\\n第二章の本文です。\\n\\n[[memo.md]]\\n",
        "memo.md": "# メモ\\n\\nメモの本文です。\\n",
        "資料/抜き書き.md": "# 抜き書き\\n\\n抜き書きの本文です。\\n",
        "長い原稿.md": "# 長い原稿\\n\\n" + "\\n\\n".join(f"{i + 1} 番目の段落。{'長い原稿でも、打った字がすぐ出るかを確かめるための文章です。' * 7}" for i in range(100)) + "\\n",
        "集計.csv": "年,件数\\n1868,1\\n"}
    for name, text in files.items():
        (project / name).write_text(text, encoding="utf-8", newline="\\n")
    shutil.copytree(REPO / "mods" / "dev.maginalia.example-hooks", root / "userData" / "mods" / "dev.maginalia.example-hooks")  # 見本の MOD


''' + opening)

section("1. 見た目とツールバー", "窓を最大化し、`研究A` の `本稿.md` を開いて始めます。戻すときは Ctrl+Z です。", [
    ("T1", "#211", "ロゴ", "画面の左上を見る。「表示 ▾」のテーマを夜にして、もう一度見る。最後は紙に戻す", "「MAGINALIA」の左にロゴがあり、紙でも夜でも形がはっきり見える"),
    ("T2", "#211", "タブの ×", "`第二章.md` も開き、そのタブの × にマウスを乗せてから押す", "「閉じる」と出て、押すとそのタブだけが閉じる"),
    ("T3", "#213", "アイコンの名前", "ツールバーのアイコンに、左から順にマウスを乗せる。窓の幅を半分くらいにして、また広げる", "名前が日本語で出る。絵から意味が分かる。狭いときは 1 段のまま、入らない分が「ほか ▾」に入る"),
    ("T4", "#213", "太字のあと日本語", "「太字にする文です。」を選んで太字を押し、文の終わりを押して、そのまま日本語で続きを打つ", "太字になり、変換も確定もいつもどおり"),
    ("T5", "#213", "見出しの順送り", "「見出しにする行」を押し、見出し (H) のボタンを 7 回押す", "見出し 1 から 6 まで順に下がり、7 回目で本文に戻る"),
    ("T6", "#213", "下線など", "残りの 3 つの文を選び、下線・打ち消し線・ハイライトを 1 つずつ付ける", "書く画面でも、そのとおりに見える"),
    ("T7", "#213", "表", "「表はこの行の下に…」の行の終わりを押し、表のボタンのマス目で 3 × 4 を選ぶ。そのまま日本語で打つ", "表が入り、左上のマスに字が入る"),
    ("T8", "#211 #213", "表に行を足す", "表の中を右クリック →「表: 下に行を足す」。そのあと Ctrl+Z を 1 回", "行が 1 つ増え、1 回で元に戻る"),
    ("T9", "#213", "道具箱", "「つなぐ行」の 2 行を選び、「道具箱 ▾」→「行を結合」。そのあと Ctrl+Z を 1 回", "1 行になり、1 回で元に戻る"),
    ("T10", "#211", "夜のテーマで選ぶ", "「表示 ▾」のテーマを夜にして、原稿の文を何行かドラッグで選ぶ。見たら紙に戻す", "選んだ所の色がはっきり分かり、文字も読める (選んだまま検索の欄などへ移ると、文字が見えにくくなることは分かっています。これは FAIL にしなくて大丈夫です)"),
])
section("2. 注・仕上がり・文字数", "1 章で付けた下線・打ち消し・ハイライト・表が残った `本稿.md` を使います。", [
    ("O1", "#214 #213", "仕上がり (横書き)", "原稿の右上の「▤」を押し、最後までスクロールする", "本文に上付きの「注1」「注2」があり、最後の「注」の見出しの下に 2 つの注の文が並ぶ。下線・打ち消し・ハイライト・表も見える"),
    ("O2", "#213", "仕上がり (縦書き)", "「ファイル ▾」→「書き出し」→「書き出しを縦書きに」。見たら、同じ所の「書き出しを横書きに」で戻す", "下線・打ち消しの線と色が、縦の字にずれずに付く"),
    ("O3", "#213", "ページ数と文字数", "「✎」に戻し、画面の下の「ページ」の所を押す。そのあと原稿に 1 行打つ", "「▤」と同じページ数が出る。打つと、字数が少し遅れて増え、ページ数は薄くなる"),
    ("O4", "#214", "注の置き場所", "「設定」の「書き出し」で「注の書式：置き場所」を「セクションごとにまとめる」にして「▤」を見る。次に「ページの下（脚注）」で見る。最後は「文書の最後にまとめる」に戻す", "節の終わりごと、ページの下、文書の最後、と注の場所が変わる。原稿の文は変わらない"),
    ("O5", "#214 #213", "Word", "「書き出す ▾」から Word (DOCX) を作り、Word で開く", "O1 と同じ注の並びと書式が、Word でも正しい"),
])
section("3. 履歴 (取り消し・前の状態)", "`本稿.md` と `第二章.md` を使います。「↶」「↷」は、上の帯にある取り消し・やり直しのボタンです。", [
    ("H1", "#212", "タブを替えても続く", "`本稿.md` に日本語で 3 回に分けて書く。`第二章.md` のタブへ行って戻り、Ctrl+Z を 3 回、Ctrl+Y を 3 回", "`本稿.md` の続きから、書いたまとまりごとに戻り、進む"),
    ("H2", "#212 #213", "書式と取り消し", "太字、見出し、表、「行を結合」を 1 回ずつ使い、「↶」を 4 回、「↷」を 4 回押す", "1 回で 1 つずつ戻り、同じ順に進む"),
    ("H3", "#212", "開き直しても続く", "**アプリを開き直し**、`本稿.md` を開いて「↶」を 5 回、「↷」を 5 回押す", "閉じる前に書いた所と書式が、1 つずつ戻り、進む"),
    ("H4", "#212", "全部消しても戻せる", "Ctrl+A で全部選んで消し、5 秒待つ。「ファイル ▾」→「この文書の前の状態を見る…」で「大きく消す前」を選び、「この状態に戻す」。そのあと Ctrl+Z、Ctrl+Y", "消した本文が戻る。Ctrl+Z で戻したことが取り消され、Ctrl+Y でまた本文に戻る"),
    ("H5", "#212", "書き直す前の文", "20 字以上の文を書いて Ctrl+Z で消し、別の文を書いて 5 秒待つ。前の状態の一覧を開く", "「取り消して書き直す前」があり、押すと消した文が読める"),
])
section("4. ファイル一覧", "左の「ファイル」パネルで確かめます。終わったら、下のセルも実行してください。", [
    ("F1", "#215", "日本語で名前を付ける", "新しいフォルダーのボタンを押し、一覧の中で「図版」と日本語で打って、変換を Enter で決める。もう一度 Enter", "変換の Enter では決まらず、次の Enter でフォルダーができる"),
    ("F2", "#215 #212", "F2 で名前を変える", "`memo.md` を開き、一覧の行を押して F2。`覚え書き.md` に変える。「この文書の前の状態を見る…」が開けるかも見る", "タブの名前も変わる。画面の下に、前の名前へのリンクがある文書の数が出る。前の状態の画面も開く"),
    ("F3", "#215", "大文字だけ変える", "`覚え書き.md` を `memo.md` に、次に `Memo.md` に変える", "2 回とも変わる"),
    ("F4", "#215", "ドラッグで移す", "`Memo.md` の行を「資料」へドラッグする。次に「資料」の中から、一覧のフォルダーでない所へドラッグする", "「資料」に点線が出て中へ移る。2 回目で、いちばん上へ戻る"),
    ("F5", "#215", "原稿へドラッグ", "`本稿.md` を開き、`Memo.md` の行を原稿の中へドラッグする", "メモの中身が入り (同期ブロック)、`Memo.md` は一覧に残る"),
    ("F6", "#215", "ごみ箱", "「図版」の行を押して Delete。確認で移す。Windows のごみ箱を開き、「元に戻す」", "一覧から消えて、ごみ箱にある。元に戻すと、フォルダーがまたある"),
    ("F7", "#211", "ごみ箱のあとに打てる", "F6 のあと、**アプリを開き直さずに**「編集 ▾」→「さがす」→「Project 内の Markdown を検索」。欄に日本語で「本文」と打って Enter", "すぐに字が打てて、結果が出る"),
    ("F8", "#215", "開き直しても覚えている", "「すべてのファイルを表示」に印を付け、「資料」を開く。**アプリを開き直し**、`研究A` を開く", "`集計.csv` が見えたままで、「資料」も開いている"),
    ("F9", "#215", "メニューキー", "一覧の行を押し、メニューキー (無ければ Shift+F10) を押す", "その行の操作の一覧が出る"),
])
code('''
# 何をするか: 見本の Project に余計なファイルができていないかと、履歴の大きさを見る。読むだけ。
# 戻し方: 不要。
root = Path(STATE["root"])
inside = [p.relative_to(root).as_posix() for p in (root / "Documents" / "研究A").rglob("*")]
extra = [name for name in inside if ".git" in Path(name).parts or name.endswith(".gz")]
print(*sorted(inside), sep="\\n")
kept = [p for folder in root.rglob("document-history") if folder.is_dir() for p in folder.rglob("*") if p.is_file()]
record("history_place", "PASS" if kept and not extra else "FAIL", f"履歴 {len(kept)} ファイル、{sum(p.stat().st_size for p in kept) / 1024:.0f} KB (アプリのデータの中)。Project の中の余計なもの: {extra or 'なし'}")
''')
section("5. 入力の速さとボタン", "ふつうに使うつもりで、待たされる感じが無いかを見ます。", [
    ("S1", "#216", "長い原稿で打つ", "`長い原稿.md` (約 2 万字) を開き、まん中あたりに、日本語入力で 1 分ほど続けて書く", "打った字がすぐ出る。遅れて、あとからまとめて出てこない"),
    ("S2", "#216", "選ぶとすぐ使える", "文を選び、選択を外す。3 回くり返しながら、ツールバーの太字を見る", "選ぶとすぐ濃くなり、外すとすぐ薄くなる"),
    ("S3", "#216", "文書が無いとき", "原稿のタブを全部閉じ、「書き出す ▾」を開く。`本稿.md` を開いて、もう一度「書き出す ▾」を開く", "文書が無い間は「PDF にする」「Word（DOCX）にする」などが薄くて押せず、文書を開くと押せる"),
    ("S4", "#216", "MOD の有効・無効", "「ファイル ▾」→「MOD」→「MOD の一覧と管理…」で「MOD の作り方の見本」を無効にする。Ctrl+Shift+P で「囲む」と打つ。有効に戻して、もう一度", "無効の間は「選択範囲を「」で囲む（MOD の見本）」が出ず、有効にするとすぐ出る"),
    ("S5", "#216", "別の窓のボタン", "右の「本棚」の「操作 ▾」→「別のウィンドウで開く（このパネルだけ）」。その窓で「思想」をさがし、引用を 1 つ選ぶ。メインで原稿のタブを全部閉じ、また `本稿.md` を開く。最後にその窓の × を押す", "「選んだ引用を挿入」が、引用を選ぶと使え、文書を閉じると薄くなり、開くとまた使える"),
    ("S6", "#211", "設定を開き直す", "「設定」を開き、× で閉じて、すぐにまた「設定」を押す。3 回くり返す", "毎回、設定の窓が開く"),
])
section("6. ほかの画面", "「表示 ▾」→「画面の形」→「画面の形を切り替える…」で切り替えます。", [
    ("K1", "#211 #213 #212", "クラシック", "クラシックにし、上のロゴと、原稿の上の文字数の行を見る。1 行書き、別の文書へ行って戻り、Ctrl+Z", "ロゴと字数が見える。書いた行が取り消せる"),
    ("K2", "#211 #212", "シンプル", "シンプルにし、上のロゴを見る。原稿に 1 行書いて「取り消す」。最後はナチュラルに戻す", "ロゴが見える。書いた行が取り消せる。戻しても原稿はそのまま"),
    ("Z", "全体", "ほかに気づいたこと", "ここまでで気づいたことを書く", "変なところがなければ PASS"),
])
md("""
# まとめ

次のセルが、全部の結果を一覧にします。`after-211-result.json` をスレッドに送ってください。途中までの結果でもかまいません。
""")
sections = {}
for before, cell in zip(cells, cells[1:]):
    found = [line for line in cell["source"] if cell["cell_type"] == "code" and line.startswith('    "') and '": "",' in line]
    if found:
        sections[before["source"][0].strip("# \n")] = {line.split('"')[1]: line.split("# ", 1)[1].strip() for line in found}
last = OLD[-1]
for before, after in (("(アプリを閉じてから。11 章の写しが要らなくなってから)", "(アプリを閉じてから)"),
                      ("save()\n", "AUTO_ITEMS = " + json.dumps(["tools", "checkout", "install", "build", "typecheck", "unit_tests", *SMOKES, "sample", "launch", "history_place"])
                       + "\nITEMS = {\n" + "".join(f"    {json.dumps(title, ensure_ascii=False)}: {json.dumps(items, ensure_ascii=False)},\n" for title, items in sections.items()) + "}\n"),
                      ('print(f"■ PASS:', """left = {title: [f"{key} {name}" for key, name in items.items() if key not in HUMAN] for title, items in ITEMS.items()}
left["自動の確認"] = [item for item in AUTO_ITEMS if item not in AUTO]
STATE["not_recorded"] = {title: names for title, names in left.items() if names}
save()
if any(left.values()):
    print("■ まだ記録していないもの (答えを書いたのに出ていたら、その表のすぐ下のセルを実行してから、このセルをもう一度実行してください)")
    for title, names in left.items():
        if names:
            print(f"  {title}: " + "、".join(names))
else:
    print("■ 自動も画面も、全部記録してあります")
print(f"■ PASS:""")):
    assert last.count(before) == 1, before
    last = last.replace(before, after)
code(last)

ids = [line.split('"')[1] for cell in cells if cell["cell_type"] == "code" for line in cell["source"] if line.startswith('    "') and '": "",' in line]
assert len(ids) == len(set(ids)), "duplicate ids"
for number, cell in enumerate(cells):
    if cell["cell_type"] == "code":
        text = "".join(cell["source"])
        compile(text, f"cell {number}", "exec")
        assert not any(word in text for word in ("rmtree", "unlink(", "worktree", "mklink", "junction", "os.remove", "mag-check", "combined-check")), number
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print(OUT.name, len(cells), "cells,", len(ids), "human checks")
