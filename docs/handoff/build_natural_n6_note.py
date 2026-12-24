"""Generate docs/handoff/natural-n6-human-notes.ipynb (the Windows check of natural N6).

Run:  python docs/handoff/build_natural_n6_note.py
The setup, build, launch, stop and result cells come from the N1 to N5 notebook; only names and the human checks differ.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "natural-n1-n5-human-notes.ipynb"
OUT = HERE / "natural-n6-human-notes.ipynb"
# The commit whose behavior the checks describe: the notebook refuses to pass "version" without it.
TARGET = "847f685f018afff5f636434c7bb4ff93bcc6ffae"
BRANCH = "claude/project-thread-q9oqda"

source = ["".join(cell["source"]) for cell in json.loads(SOURCE.read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"n6-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def reuse(first_words, *changes):
    """The one code cell whose first line has these words, with exact replacements; fails loudly when it has changed."""
    found = [text for text in source if first_words in text.splitlines()[0]]
    assert len(found) == 1, (first_words, len(found))
    text = found[0]
    for old, new in changes:
        assert old in text, (first_words, old)
        text = text.replace(old, new)
    add("code", text.replace("natural-n1-n5", "natural-n6"))


add("markdown", f"""
# natural N6: Windows 実機確認

N6 で足した「どの機能にもマウスだけで届く」ことと、起動とメモリの測定を確かめます。N1〜N5 のノートとは別に実行できます。

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルで止めて、アプリを目で確認します。

## 準備 (最初の 1 回)
1. MAGINALIA_desktop のフォルダーで `git fetch origin` のあと `git switch {BRANCH}`
2. `npm ci` (アイコンの部品が増えたので、前に実行していても、もう一度)
3. このノート (`docs/handoff/natural-n6-human-notes.ipynb`) を、そのフォルダーの中から開く

## 知っておくこと
- アプリは **使い捨ての一時フォルダ** で動きます。本物の MAGINALIA のデータには触れません。
- スモークが窓を開け閉めしている間は、マウスとキーボードに触れないでください。
- 結果は 1 つ記録するたびに保存します。止めたいときは、再起動ではなく ■ (中断) を使ってください。
- worktree や `node_modules` を削除するコードはありません。消すのは、このノートが作った一時フォルダだけです。
""")
reuse("環境確認", (source[1].split('TARGET = "')[1].split('"')[0], TARGET), ("claude/project-thread-bdpea0", BRANCH))
reuse("playwright-core を探す")
reuse("npm run build")
add("code", '''
# 何をするか: N6 のスモーク (マウスだけで作成・名前の変更・検索・版・Workdesk を行い、到達マップと画面の一覧を比べる) を実行する。
# 戻し方: 不要 (自前の一時プロファイルを使い、自分で消す)。
_ = run_smoke("smoke_exo_natural_reach", "test/exo-natural-reach-smoke.mjs")
''')
add("code", '''
# 何をするか: classic と natural を 3 回ずつ起動し、使えるまでの時間とメモリを比べる。natural が 500MB を超えたら FAIL。
#             ほかのアプリを閉じてから実行すると、数字が落ち着く。
# 戻し方: 不要。
measured = run_smoke("measure", "test/exo-measure-smoke.mjs")
table = [line for line in measured.splitlines() if line.startswith(("| classic", "| natural"))]
if table:
    record("measure_table", "PASS" if len(table) == 2 else "FAIL", " / ".join(table))
''')
add("markdown", next(text for text in source if text.startswith("## HUMAN: アプリを開く")))
reuse("一時フォルダを作り")
add("markdown", """
### HUMAN: マウスだけで確認する

文字を打つ所のほかは **マウスだけ** で、上から順に確認します。

| id | 手順 | 完了条件 |
|---|---|---|
| E1 | `研究A` を開く。左の「ファイル」パネルの「新しい本文…」を押し、題名を入れて「作る」 | 入力の窓が **画面の中央に見え**、作った文書が一覧に出て開く |
| E2 | 「新しいフォルダー…」で「図版」を作る。フォルダーの行を押す | 一覧に出る。押すと中が開き、もう一度押すとたたむ |
| E3 | E1 の文書の行を **右クリック** →「名前を変更…」。次に「図版」を右クリック →「ごみ箱へ移動…」 | 名前が変わる。確認のあと「図版」が一覧から消え、Windows のごみ箱に入る |
| E4 | 「ヘルプ ▾」→「機能の一覧を開く」。組を 3 つ 4 つ開く | 機能が組ごとに並び、今使えないものは薄い。**名前が日本語** で、意味が分かる |
| E5 | 原稿の言葉をダブルクリックで選び、「機能の一覧」の「編集・書式」→「太字」 | 選んだ言葉が太字になる |
| E6 | 「編集 ▾」→「さがす」→「Project 内の Markdown を検索」。言葉を入れて Enter、出た行を押す | 結果が出て、押した文書が開く |
| E7 | メニューを 5 つとも開く。横に開く組にも重ねる | 機能がすぐ出る。**アイコンには必ず言葉が付いている**。画面の下で切れて選べないものが無い |
| E8 | 「表示 ▾」→「保存した版」。「保管場所を作る…」で名前を入れ、場所を選ぶ。「今の状態を版として残す」 | 保管場所が作られ、版の行が増える |
| E9 | 「ファイル ▾」→「Workdesk」→「新しい Workdesk…」で名前を入れ、場所を選ぶ。「新しい Project…」で作り、「Workdesk へ戻る」 | Workdesk に作った Project が並び、押すと開く |
| E10 | 「表示 ▾」→「画面の形」→「画面の形を切り替える…」で classic にする。ファイルの作成と名前の変更をして、natural に戻す | classic は今までどおり、一覧の中で名前を入れる |
| Z | ほかに気づいたこと (自由記述) | 変なところがなければ PASS |
""")
add("markdown", next(text for text in source if text.startswith("### HUMAN: 結果を書く")))
labels = [("E1", "新しい本文"), ("E2", "フォルダー"), ("E3", "右クリックで名前の変更とごみ箱"), ("E4", "機能の一覧"), ("E5", "選んだ文字に効く"),
          ("E6", "Project 内を探す"), ("E7", "メニューとアイコン"), ("E8", "保存した版"), ("E9", "Workdesk と Project"), ("E10", "classic は今までどおり"),
          ("Z", "ほかに気づいたこと")]
answers = next(text for text in source if "人間が確認結果を書く欄" in text.splitlines()[0])
head, rest = answers.split("answers = {\n", 1)
after = rest.split("comments = {\n", 1)[1].split("}\n", 1)[1]
add("code", head + "answers = {\n" + "".join(f'    "{key}": "NOT VERIFIED",  # {label}\n' for key, label in labels)
    + "}\ncomments = {\n" + "".join(f'    "{key}": "",\n' for key, _ in labels) + "}\n" + after)
reuse("このノートが起動したアプリ (PID を覚えていて")
result = next(text for text in source if "自動の結果と `answers` をまとめ" in text.splitlines()[0])
listed = "AUTO_ITEMS = [" + result.split("AUTO_ITEMS = [", 1)[1].split("]", 1)[0] + "]"
reuse("自動の結果と `answers` をまとめ",
      (listed, 'AUTO_ITEMS = ["env", "version", "playwright", "build", "smoke_exo_natural_reach", "measure", "measure_table", "seed_natural", "launch_alive"]'),
      ('ASSIST_ITEMS = ["win_titles", "win_single", "win_onscreen", "win_position_restored", "layout_windows", "broken_kept"]', "ASSIST_ITEMS = []"),
      ("natural N1-N5 check", "natural N6 check"))

for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                                         "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print("wrote", OUT, len(cells), "cells")
