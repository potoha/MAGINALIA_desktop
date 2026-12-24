"""Generate docs/handoff/natural-n1-n5-human-notes.ipynb (natural N1 to N5 in one Windows check).

Run:  python docs/handoff/build_natural_n1_n5_note.py
The automatic cells, the launch cell and the window list come from the N5 notebook; this script renames their files,
keeps results across a kernel restart, and replaces the human checks with one list that covers N1 to N5.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "notebooks" / "n5-natural-window-check.ipynb"
OUT = HERE / "natural-n1-n5-human-notes.ipynb"
# The commit whose behavior the checks describe: the notebook refuses to pass "version" without it.
TARGET = "d24c63152dfbd0ede4a563c165815147b325d194"
BRANCH = "claude/project-thread-bdpea0"

source = ["".join(cell["source"]) for cell in json.loads(SOURCE.read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"n1n5-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def md(text):
    add("markdown", text)


def code(text):
    add("code", text)


def reuse(index, first_words, *changes):
    """A cell of the N5 notebook with exact replacements; fails loudly when that notebook has changed."""
    text = source[index]
    assert first_words in text.splitlines()[0], (index, text.splitlines()[0])
    for old, new in changes:
        assert text.count(old) == 1, (index, old, text.count(old))
        text = text.replace(old, new)
    code(text)


md(f"""
# natural N1〜N5 まとめ: Windows 実機確認

N1〜N5 の確認を 1 冊にまとめました。段ごとのノート (`docs/notebooks/` の n2〜n5) は、これを使えば実行しなくてかまいません。

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルで止めて、アプリを目で確認します。

## 準備 (最初の 1 回)
1. MAGINALIA_desktop のフォルダーで `git fetch origin` のあと `git switch {BRANCH}`
2. `npm ci`
3. このノート (`docs/handoff/natural-n1-n5-human-notes.ipynb`) を、そのフォルダーの中から開く

## 知っておくこと
- アプリは **使い捨ての一時フォルダ** で動きます。本物の MAGINALIA のデータには触れません。
- 自動セルは 10 分以上かかることがあります。スモークが窓を開け閉めしている間は、マウスとキーボードに触れないでください。
- 途中でやめても大丈夫です。結果は 1 つ記録するたびに保存します。カーネルを再起動したら、最初のコードセルを実行して続きから進めます。止めたいときは、再起動ではなく ■ (中断) を使ってください。
- worktree や `node_modules` を削除するコードはありません。消すのは、このノートが作った一時フォルダだけです。

## 今回は FAIL にしないもの (N6 で直す予定)
- 新しい文書・フォルダーの作成、名前の変更、Project の作成を natural のメニューから押しても、入力欄が見えない (ソースを読んだ限りの見込み)。
- 一部のメニュー名と、左下の「Saved」などの短い文が英語のまま。「Workdesk」の表記が残っている。
- 設定の「バージョン情報」はまだ無い。書き出しの窓に仕上がりのプレビューは無い (#118)。
""")

reuse(1, "環境確認",
      # Without this the reason for a failed first attempt is lost when the retry passes.
      ('        if ok(code, out):\n            break\n',
       '        if ok(code, out):\n            break\n        print(f"--- {len(codes)} 回目は失敗 (exit={code})", tail(out, 15), "---", sep="\\n")\n'),
      ('SEED_HELPER = NOTEBOOKS', 'HANDOFF = REPO / "docs" / "handoff"\nSEED_HELPER = NOTEBOOKS'),
      ('RESULT_PATH = NOTEBOOKS / "n5-natural-window-check.result.json"',
       'RESULT_PATH = HANDOFF / "natural-n1-n5-result.json"\nPROGRESS_PATH = HANDOFF / "natural-n1-n5-progress-result.json"  # 途中の記録 (git 管理外)\n'
       f'TARGET = "{TARGET}"'),
      ("worktree の中 (docs/notebooks) から", "リポジトリの中 (docs/handoff) から"),
      ("もう一度実行すると、ノート内の自動結果が初期化される。", "途中の記録 (natural-n1-n5-progress-result.json) があれば読み直す。最初からやり直すときは、そのファイルを消してから実行する。"),
      ('RESULTS = {}      # item id -> {"status", "detail"}\n# 再実行しても、起動中のアプリと一覧の記録を忘れない\n'
       'STATE = globals().get("STATE") or {"root": None, "seeded": False, "pid": None, "launch": 0, "snapshots": []}\n',
       '''# カーネルを再起動しても、結果と起動中のアプリを忘れない
try:
    saved = json.loads(PROGRESS_PATH.read_text(encoding="utf-8"))
except (OSError, ValueError):
    saved = {}
RESULTS = saved.get("results", {})      # item id -> {"status", "detail"}
STATE = saved.get("state") or {"root": None, "seeded": False, "pid": None, "launch": 0, "snapshots": []}
HUMAN = saved.get("human", {})          # item id -> {"status", "detail"}
if saved:
    print(f"途中の記録を読み直しました: 自動 {len(RESULTS)} 件、人の確認 {len(HUMAN)} 件")


def save_progress():
    text = json.dumps({"results": RESULTS, "state": STATE, "human": HUMAN}, ensure_ascii=False, indent=2)
    PROGRESS_PATH.write_text(text + "\\n", encoding="utf-8", newline="\\n")

'''),
      ('    RESULTS[item] = {"status": status, "detail": detail}\n', '    RESULTS[item] = {"status": status, "detail": detail}\n    save_progress()\n'),
      ('ok = bool(NODE and NPM and NPX',
       'has_target = run(["git", "merge-base", "--is-ancestor", TARGET, "HEAD"], REPO, 60)[0] == 0\n'
       'record("version", "PASS" if has_target else "FAIL",\n'
       f'       "確認する版が入っている" if has_target else "この版には直しが入っていない。git fetch origin のあと git switch {BRANCH} をして、カーネルを再起動する")\n'
       'ok = bool(NODE and NPM and NPX'))
reuse(2, "playwright-core を探す", ("worktree で npm install", "リポジトリで npm install"))
reuse(3, "npm run build")
reuse(4, "smoke:exo-natural を実行")
reuse(5, "別ウィンドウのスモーク")
reuse(6, "タイトルバーのスモーク")
reuse(7, "smoke:exo-natural-dock")
reuse(8, "書き出しのスモーク")
reuse(9, "関連する vitest", ('FILTERS = ["exo", ', 'FILTERS = ["exo", "theme", "export-preview", "cm6-editor", "dropped-image", '))

md("""
## HUMAN: アプリを開く

次のセルは、一時フォルダを 1 つ作り、見本の Project を 3 つ (`研究A`・`研究B`・`研究C`) と、見本の本棚 (本 1 冊と引用 2 件) を置いて、
natural を選んだ状態でアプリを起動します。`研究A` のパスは **クリップボードにコピー** します (今の中身は上書きされます)。

- **アプリを閉じたあとでこのセルをもう一度実行すると、同じデータのまま起動し直します。** 下の表で「開き直す」と書いてあるのは、このことです。
- 起動のときに「Open Workdesk」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください (毎回出ます)。
- Project が開いていなければ、左の「ファイル」パネルの「Project を開く」から開きます (「フォルダー:」の欄に貼り付け)。
""")

reuse(11, "一時フォルダを作り",
      ('prefix="n5-natural-check-"', 'prefix="natural-n1-n5-check-"'),
      ('    good = STATE["seeded"] and seed.get("titleBarHidden")',
       '''    if STATE["seeded"]:
        # 引用の上の操作 (B2) と、分割・タブ (B1、B3) のための原稿。ほかの Project は配置の確認 (C1、C5、C7) で使う
        broken_quote = '<!-- maginalia:quote-ref v1 {"annotationId":"missing-annotation","quoteId":"missing-quote"} -->'
        (project / "本稿.md").write_text(f"# 本稿\\n\\n## はじめに\\n\\n本文の一行目です。\\n\\n{broken_quote}\\n\\n(漢字)[かん|じ]のルビと、注^[脚注の本文]。\\n", encoding="utf-8", newline="\\n")
        for name in ("研究B", "研究C"):
            folder = project.parent / name
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{name}の原稿.md").write_text(f"# {name}\\n\\n## はじめに\\n\\n{name} の本文です。\\n", encoding="utf-8", newline="\\n")
    good = STATE["seeded"] and seed.get("titleBarHidden")'''),
      ('    print(project)\n', '    print(project)\n    print("ほかの見本:", project.parent / "研究B", "/", project.parent / "研究C")\nsave_progress()\n')
      if source[11].endswith("print(project)\n") else ('    print(project)', '    print(project)\n    print("ほかの見本:", project.parent / "研究B", "/", project.parent / "研究C")\nsave_progress()'))

md("""
### HUMAN: A 見た目 (N1・N2) と B 並べ方 (N3)

ことわりがなければ **マウスだけ** で、上から順に確認します。窓は最大化して見てください。「操作 ▾」は各パネルの枠の右上にあります。

| id | 手順 | 完了条件 |
|---|---|---|
| A1 | 画面全体を見る。タブを 2 つ 3 つ押す | natural の画面が出る。**選んでいるタブの下に、色の付いた線がはっきり見える** (今回直した所) |
| A2 | 「表示 ▾」→「文字とボタンの大きさを切り替える」を押し、もう一度押す | 帯・タブ・ボタンが大きくなり、2 回目で戻る。大きいときも下線が見える |
| A3 | 「表示 ▾」の「テーマ: 紙・古書・夜・墨」を順に選ぶ。最後は紙に戻す | 帯・パネル・タブ・ボタンが一緒に変わる。夜に白い部品が残らない |
| A4 | メニュー・タブ・ボタンの日本語を見る | 文字が崩れない |
| B1 | `研究A` の `本稿.md` を「ファイル」から開く | 中央に原稿、左に「見出し」が出る |
| B2 | 原稿の「〔引用：未解決〕」を押し、次に「本文の一行目です。」を押す | 原稿の上に浮く帯の中身が、引用向けとふつうの行向けで変わる |
| B3 | 原稿を右クリック →「右に並べて開く」。文字だけの側 (読み取り専用) を押す。確認したら右側のタブの「閉じる」 | 左右に並び、押した側で書けるようになる。閉じても、もう片方は残る |
| B4 | 「執筆の記録」の「操作 ▾」→「浮かせる」→「ペインに戻す」→「下ペインへ移す」 | 浮く → 右に戻る → 下の枠に移る |
| B5 | 「見出し」のタブを原稿の上へドラッグし、少し待って離す | 「置けません」という説明が出て、中央には入らない。**左下に image と書かれた英語の文が出ない** (今回直した所) |
| B6 | 下ペインの上の仕切りを、上へ大きくドラッグする | 原稿の高さの 1/3 くらいで止まる |
| B7 | 「見出し」のタブを、右の「執筆の記録」の枠の下の端へドラッグ。次に「注と引用」のタブも同じ所へドラッグ (「執筆の記録」が下にあるときは、先に「配置を初期に戻す」) | 1 回目は 3 段になる。2 回目は「3 段まで」と出て 4 段にならない |
| B8 | 右下の「配置を初期に戻す」 | 最初の並びに戻る。原稿は開いたまま |
| B9 | 原稿の右上の「▤」(組版ビュー) → 「✎」(エディタ) | 組版ビューが空白にならず出て、エディタに戻る |
| B10 | 開いている原稿のタブを全部「閉じる」。そのあと「ファイル」から `本稿.md` を開く | **画面が空にならない。** 「原稿」というタブが残り、そこに「閉じる」は出ない (今回直した所)。原稿をまた開ける |
""")

md("""
### HUMAN: C 配置の保存 (N4)

「配置」は、「表示 ▾」→「配置」に重ねると横に開きます。

| id | 手順 | 完了条件 |
|---|---|---|
| C1 | `研究A` で「執筆の記録」の「操作 ▾」→「このパネルを閉じる」。`研究B` を開き、「見出し」を同じように閉じる。もう一度 `研究A` を開く | A では「執筆の記録」だけ、B では「見出し」だけが無い |
| C2 | 右上の ✕ で閉じて、アプリを開き直す。`研究A` と `研究B` を開く | 閉じる前と同じ並びで開く |
| C3 | 「配置」→「原稿だけ」、次に「配置」→「執筆」 | 1 回選ぶだけで行き来できる。今の配置に ✓ が付く |
| C4 | 枠の幅を変え、「配置」→「今の配置を保存…」で名前を付ける。「配置を管理…」で名前を変え、最後に削除する | 一覧に出て切り替えられる。名前の変更と、確認付きの削除ができる |
| C5 | 「配置」→「引用集め」→「今の配置を既定にする」。初めて `研究C` を開く | `研究C` が「引用集め」の並びで開く |
| C6 | 「設定」→「配置」→「JSON で書き出す…」で保存。「原稿だけ」に切り替え、「JSON から読み込む…」でそのファイルを選ぶ。最後に画面の下の「元に戻す」 | 確認が出てから、書き出したときの並びになる。「元に戻す」で「原稿だけ」に戻る |
| C7 | `研究C` を開いたまま、下の「壊れたファイルを置く」のセルを実行し、`研究B` を開く。知らせを消し、`研究A` → `研究B` と開き直す | 既定の並びで開き、「配置のファイルが読めなかったので…」が 1 回だけ出る |
""")

code(r'''
# 何をするか: C7 用。見本の `研究B` の配置のファイルを、わざと壊れた中身に置き換える (このノートの一時フォルダの中だけ)。
# 戻し方: 不要 (アプリが元のファイルを layout.broken-日時.json に残し、既定の配置で開く)。
assert STATE["root"], "先に「アプリを開く」のセルを実行してください"
target = Path(STATE["root"]).resolve() / "Documents" / "研究B" / ".maginalia" / "exo" / "natural" / "layout.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text("{ こわれた", encoding="utf-8")
print("壊れたファイルを置きました。アプリで 研究B を開いてください。")
''')

code(r'''
# 何をするか: C7 の後に実行。壊れたファイルが別の名前で残っているかを調べる (読むだけ)。
# 戻し方: 不要。
folder = Path(STATE["root"]).resolve() / "Documents" / "研究B" / ".maginalia" / "exo" / "natural" if STATE["root"] else None
kept = sorted(p.name for p in folder.glob("layout.broken-*.json")) if folder and folder.exists() else []
record("broken_kept", "PASS" if len(kept) == 1 else ("NOT VERIFIED" if not kept else "FAIL"), f"残ったファイル: {kept}")
''')

md("""
### HUMAN: ウィンドウの一覧を取る

次のセルは、アプリの窓の題と位置を調べて記録します (読むだけ)。下の D の表で「**一覧のセルを実行**」と書いた所で実行してください。何回でもかまいません。
""")
reuse(13, "見えているウィンドウの題と位置")

windows = source[14]
assert "| W1 |" in windows and "| W12 |" in windows
rows = windows[windows.index("| id |"):windows.index("| W12 |")]
for number in range(11, 0, -1):
    rows = rows.replace(f"W{number}b", f"D{number}b").replace(f"| W{number} |", f"| D{number} |").replace(f'["W{number}"]', f'["D{number}"]')
assert "W1" not in rows, rows
md("""
### HUMAN: D 別のウィンドウとタイトルバー (N5)

先に `研究A` を開き、「配置」→「執筆」にして、`原稿.md` を開いておきます。
パネルを別のウィンドウにするには「操作 ▾」→「別のウィンドウで開く（このパネルだけ）」。

""" + rows + """| Z | ほかに気づいたこと (自由記述) | 変なところがなければ PASS |
""")

reuse(15, "W4 でアプリを閉じたあとに実行", ("W4 で", "D4 で"))

md("""
### HUMAN: 結果を書く

`"NOT VERIFIED"` を `"PASS"` か `"FAIL"` に書き換えて、このセルを実行します。見たことは `comments` に書けます (空でかまいません)。
途中まで書いて実行し、あとで続きを書いてもかまいません。
""")
labels = [
    ("A1", "選んだタブの下線が見える"), ("A2", "文字とボタンの大きさ"), ("A3", "4 つのテーマ"), ("A4", "日本語の文字"),
    ("B1", "原稿を開く"), ("B2", "浮く帯が変わる"), ("B3", "左右に並べる"), ("B4", "浮かせる・戻す・移す"), ("B5", "中央には置けない"),
    ("B6", "下ペインは 1/3 まで"), ("B7", "左右は 3 段まで"), ("B8", "配置を初期に戻す"), ("B9", "組版ビュー"), ("B10", "全部閉じても空にならない"),
    ("C1", "Project ごとの配置"), ("C2", "開き直しても同じ"), ("C3", "原稿だけ と 執筆"), ("C4", "名前付きの配置"), ("C5", "既定の配置"),
    ("C6", "JSON の書き出しと読み込み"), ("C7", "壊れたファイル"),
    ("D1", "本棚の別ウィンドウから引用"), ("D1b", "2 枚目の画面 (1 枚なら NOT VERIFIED のまま)"), ("D2", "日本語入力"), ("D3", "3 通りの戻し方"),
    ("D4", "開き直すと窓が戻る"), ("D5", "専用の窓が 1 枚ずつ"), ("D6", "確認の画面の場所"), ("D7", "タイトルバー"), ("D8", "アイコンと題"),
    ("D9", "別の窓のテーマと大きさ"), ("D10", "classic と natural の切り替え"), ("D11", "すべてのウィンドウを閉じる"), ("Z", "ほかに気づいたこと"),
]
code("""
# 何をするか: 人間が確認結果を書く欄。右側の言葉だけを書き換えて実行する。書いた内容は途中の記録にも保存する。
# 戻し方: 値を "NOT VERIFIED" に戻して、もう一度実行する。
answers = {
""" + "\n".join(f'    "{key}": "NOT VERIFIED",  # {label}' for key, label in labels) + """
}
comments = {
""" + "\n".join(f'    "{key}": "",' for key, _ in labels) + """
}
for key, value in answers.items():
    status = str(value).strip().upper()
    if status not in STATUSES:
        print(f"{key}: {value!r} は使えません。PASS / FAIL / NOT VERIFIED のどれかにしてください")
        status = "NOT VERIFIED"
    HUMAN[key] = {"status": status, "detail": comments.get(key, "")}
save_progress()
print({status: sum(1 for entry in HUMAN.values() if entry["status"] == status) for status in STATUSES})
""")

reuse(18, "このノートが起動したアプリ",
      ('rp.name.startswith("n5-natural-check-")', 'rp.name.startswith("natural-n1-n5-check-")'),
      ('all(v == "NOT VERIFIED" for v in answers.values())', 'all(v["status"] == "NOT VERIFIED" for v in HUMAN.values())'),
      ('STATE.update(root=None, seeded=False, pid=None)', 'STATE.update(root=None, seeded=False, pid=None)\n                save_progress()'))

reuse(19, "自動の結果と `answers` をまとめ",
      ("docs/notebooks/n5-natural-window-check.result.json", "docs/handoff/natural-n1-n5-result.json"),
      ('AUTO_ITEMS = ["env", ', 'AUTO_ITEMS = ["env", "version", '),
      ('"win_position_restored", "layout_windows"]', '"win_position_restored", "layout_windows", "broken_kept"]'),
      ('''for k, v in answers.items():
    st = str(v).strip().upper()
    note = comments.get(k, "")
    if st not in STATUSES:
        st, note = "NOT VERIFIED", f"invalid status {v!r}; {note}"
    items.append({"id": k, "kind": "human", "status": st, "detail": note})
''', '''for k, v in HUMAN.items():
    items.append({"id": k, "kind": "human", "status": v["status"], "detail": v["detail"]})
'''),
      ('"note": "N5 natural window check"', '"note": "natural N1-N5 check"'))

for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                                         "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print("wrote", OUT, len(cells), "cells")
