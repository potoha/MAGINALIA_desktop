"""Generate docs/handoff/exo-simple-human-notes.ipynb (the Windows check of the simple exo).

Run:  python docs/handoff/build_exo_simple_note.py
The setup, build, launch, stop and result cells come from the N6 notebook; only names and the human checks differ.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "natural-n6-human-notes.ipynb"
OUT = HERE / "exo-simple-human-notes.ipynb"
# The commit whose behavior the checks describe: the notebook refuses to pass "version" without it.
TARGET = "38bc9838b51ac5b1af495c3eb78eb3c229416146"
BRANCH = "claude/project-thread-onrlov"

source = ["".join(cell["source"]) for cell in json.loads(SOURCE.read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"simple-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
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
    add("code", text.replace("natural-n6", "exo-simple"))


CHECKS = [
    ("S1", "切り替え", "「表示 ▾」→「画面の形」→「画面の形を切り替える…」で「シンプル」を選び、切り替える",
     "画面が読み直され、上に「1 文書をえらぶ」から「4 提出する」までが並ぶ。窓の題と閉じるボタンは Windows のいつもの形"),
    ("S2", "文書をえらぶ", "Project が開いていなければ「Project を開く」。`本稿.md` を押す", "一覧から選ぶと「書く」に進み、原稿が出る"),
    ("S3", "日本語で書く", "IME で 2、3 行書く。「取り消す」「やり直す」「見出しにする」も押す", "変換が途中で切れない。保存ボタンを押さなくても、下に「保存しました」と出る"),
    ("S4", "引用を入れる", "「引用を入れる」→ 言葉を日本語で入れて「さがす」→ 引用を押す →「この引用を原稿に入れる」", "カーソルのあった所に引用が入る"),
    ("S5", "仕上がりを見る", "「仕上がりを見る」を押し、「書く」に戻る", "提出する形のページが出る。戻ると続きが書ける"),
    ("S6", "提出する", "「引用と注の抜けを調べる」を押して閉じる。「Word ファイルにする」と「PDF にする」を押し、それぞれ保存する", "両方のファイルができて開ける。画面に「書き出しました：ファイル名」と出る"),
    ("S7", "すべての機能", "「すべての機能」を開き、欄に「表」や hozon と入れる。どれか 1 つ使う", "しぼりこめて、名前だけで意味が分かる"),
    ("S8", "取り込みの画面", "「すべての機能」→「取り込み・確認」→「取り込む・確認する」。「← もどる」", "レビュワーが画面の中に出て、もどると消える"),
    ("S9", "ファイルの操作", "「文書をえらぶ」→ 行の右の「操作」→「名前を変更…」", "名前が変わり、一覧のままでいる"),
    ("S10", "怖くないか", "説明を読まずに、文書を選んでから PDF にするまでを一度通してみる", "次に押す所で迷わない。迷った所は comments に書く"),
    ("S11", "natural に戻す", "「すべての機能」→「画面の形を切り替える…」でナチュラルに戻す", "natural が前と同じように出る"),
    ("Z", "ほかに気づいたこと", "ほかに気づいたこと (自由記述)", "変なところがなければ PASS"),
]

add("markdown", f"""
# exo「シンプル」: Windows 実機確認

文書をえらぶ → 書く → 仕上がりを見る → 提出する、の順に進む新しい画面を確かめます。10 分ほどです。

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルで止めて、アプリを目で確認します。

## 準備 (最初の 1 回)
1. MAGINALIA_desktop のフォルダーで `git fetch origin` のあと `git switch {BRANCH}`
2. `npm ci`
3. このノート (`docs/handoff/exo-simple-human-notes.ipynb`) を、そのフォルダーの中から開く

## 知っておくこと
- アプリは **使い捨ての一時フォルダ** で動きます。本物の MAGINALIA のデータには触れません。
- スモークが窓を開け閉めしている間は、マウスとキーボードに触れないでください。
- 結果は 1 つ記録するたびに保存します。止めたいときは、再起動ではなく ■ (中断) を使ってください。
- worktree や `node_modules` を削除するコードはありません。消すのは、このノートが作った一時フォルダだけです。
""")
old_target = source[1].split('TARGET = "')[1].split('"')[0]
reuse("環境確認", (old_target, TARGET), ("claude/project-thread-q9oqda", BRANCH))
reuse("playwright-core を探す")
reuse("npm run build")
add("code", '''
# 何をするか: シンプルのスモーク (画面を選ぶ所から PDF と Word を作るまでを、マウスだけで通す) を実行する。
# 戻し方: 不要 (自前の一時プロファイルを使い、自分で消す)。
_ = run_smoke("smoke_exo_simple", "test/exo-simple-smoke.mjs")
''')
add("code", '''
# 何をするか: classic・natural・simple を 3 回ずつ起動し、使えるまでの時間とメモリを比べる。natural か simple が 500MB を超えたら FAIL。
#             ほかのアプリを閉じてから実行すると、数字が落ち着く。5 分ほどかかる。
# 戻し方: 不要。
measured = run_smoke("measure", "test/exo-measure-smoke.mjs")
table = [line for line in measured.splitlines() if line.startswith(("| classic", "| natural", "| simple"))]
if table:
    record("measure_table", "PASS" if len(table) == 3 else "FAIL", " / ".join(table))
''')
add("markdown", next(text for text in source if text.startswith("## HUMAN: アプリを開く")) + "\n\n最初は natural で開きます。S1 でシンプルに切り替えます。")
reuse("一時フォルダを作り")
add("markdown", "### HUMAN: マウスだけで確認する\n\n文字を打つ所のほかは **マウスだけ** で、上から順に確認します。\n\n| id | 手順 | 完了条件 |\n|---|---|---|\n"
    + "".join(f"| {key} | {how} | {done} |\n" for key, _, how, done in CHECKS))
add("markdown", next(text for text in source if text.startswith("### HUMAN: 結果を書く")))
answers = next(text for text in source if "人間が確認結果を書く欄" in text.splitlines()[0])
head, rest = answers.split("answers = {\n", 1)
after = rest.split("comments = {\n", 1)[1].split("}\n", 1)[1]
add("code", head + "answers = {\n" + "".join(f'    "{key}": "NOT VERIFIED",  # {label}\n' for key, label, _, _ in CHECKS)
    + "}\ncomments = {\n" + "".join(f'    "{key}": "",\n' for key, _, _, _ in CHECKS) + "}\n" + after)
reuse("このノートが起動したアプリ (PID を覚えていて")
reuse("自動の結果と `answers` をまとめ", ("smoke_exo_natural_reach", "smoke_exo_simple"), ("natural N6 check", "exo simple check"))

for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                                         "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print("wrote", OUT, len(cells), "cells")
