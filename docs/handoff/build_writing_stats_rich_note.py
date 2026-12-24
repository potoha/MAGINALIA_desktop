"""Generate docs/handoff/writing-stats-rich-human-notes.ipynb (the Windows check of the richer writing record).

Run:  python docs/handoff/build_writing_stats_rich_note.py
The setup, build, launch, stop and result cells come from the natural N6 notebook; only names and the checks differ.
The notebook text is Japanese on purpose: it is read and filled in by the Product Owner.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "natural-n6-human-notes.ipynb"
OUT = HERE / "writing-stats-rich-human-notes.ipynb"
# The commit whose behavior the checks describe: the notebook refuses to pass "version" without it.
TARGET = "98f0f627e4df785e025130541ab9b68942233e1b"
SOURCE_BRANCH = "claude/project-thread-q9oqda"
BRANCH = "claude/project-thread-wr27s4"

source = ["".join(cell["source"]) for cell in json.loads(SOURCE.read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"ws-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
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
    add("code", text.replace("natural-n6", "writing-stats"))


add("markdown", f"""
# 執筆の記録と称号: Windows 実機確認

新しくなった「執筆の記録」(概要・グラフ・表・称号) と、称号を得たときの知らせを確かめます。

**「すべて実行 (Run All)」はしないでください。** 上から 1 セルずつ実行し、「HUMAN: アプリを開く」のセルで止めて、アプリを目で確認します。

## 準備 (最初の 1 回)
1. MAGINALIA_desktop のフォルダーで `git fetch origin` のあと `git switch {BRANCH}`
2. `npm ci`
3. このノート (`docs/handoff/writing-stats-rich-human-notes.ipynb`) を、そのフォルダーの中から開く

## 知っておくこと
- アプリは **使い捨ての一時フォルダ** で動きます。本物の MAGINALIA のデータにも、ふだんの執筆の記録にも触れません。
- スモークが窓を開け閉めしている間は、マウスとキーボードに触れないでください。
- 結果は 1 つ記録するたびに保存します。止めたいときは、再起動ではなく ■ (中断) を使ってください。
- worktree や `node_modules` を削除するコードはありません。消すのは、このノートが作った一時フォルダだけです。
""")
reuse("環境確認", (source[1].split('TARGET = "')[1].split('"')[0], TARGET), (SOURCE_BRANCH, BRANCH))
reuse("playwright-core を探す")
reuse("npm run build")
add("code", '''
# 何をするか: 執筆の記録のスモーク (入力・日本語の変換・貼り付け・書き出し・称号の知らせ・再起動・消去) を実行する。
#             途中でクリップボードの中身を上書きする。
# 戻し方: 不要 (自前の一時プロファイルを使い、自分で消す)。
_ = run_smoke("smoke_writing_stats", "test/writing-stats-smoke.mjs")
''')
add("markdown", next(text for text in source if text.startswith("## HUMAN: アプリを開く")))
reuse("一時フォルダを作り")
add("markdown", """
### HUMAN: 画面で確認する

| id | 手順 | 完了条件 |
|---|---|---|
| S1 | `研究A` の `本稿.md` を開き、ふだんの日本語入力で一文を書く。右の「執筆の記録」パネルを見る | 「今日書いた字数」が増える (変換の途中の文字は数えない) |
| S2 | 長い文章 (1,000 字以上) をどこかからコピーして、原稿に貼り付ける。そのまま続けて書く | 右下に「はじめの千字」の知らせが出て、数秒で消える。**書いている手が止まらない** |
| S3 | もう一度称号が出るように「ファイル ▾」から新しい本文を作り、出た知らせを押す | 「最初の原稿」の知らせが出る。押すと称号の一覧が開く |
| S4 | 称号の一覧で「掲げる」を押す。「かくれた称号」の「条件を見る」も押す | 画面の上と「執筆の記録」パネルに、掲げた称号が出る。条件が読める |
| S5 | 「概要」「グラフ」「表」を順に見る。カレンダーのマスと、グラフの棒にマウスを重ねる | 貼り付けた字数と、手で書いた字数が分かれている。重ねた所に日付と字数が出る |
| S6 | 印 (千・初稿など) と文字の見た目を見る。テーマを「夜」に変えてもう一度見る | 印の漢字が欠けず、どちらのテーマでも読める |
| S7 | 画面の下の「称号の知らせを止める」を押して閉じ、何か書き出す | 「はじめての書き出し」の知らせが **出ない**。一覧では得ている |
| S8 | 「称号を使わない」を押す。もう一度押して戻す | 称号のタブと、掲げた称号が消え、戻すと出る |
| S9 | アプリを閉じ、起動のセルをもう一度実行して開き直す | 字数、称号、掲げた称号が残っている |
| S10 | 「記録を消す…」→「消す」 | 数字と称号がはじめに戻る。原稿は変わらない |
| Z | ほかに気づいたこと。称号の名前や条件で変えたいもの (自由記述) | 変なところがなければ PASS |
""")
add("markdown", next(text for text in source if text.startswith("### HUMAN: 結果を書く")))
labels = [("S1", "日本語入力の字数"), ("S2", "知らせと書き続けること"), ("S3", "知らせから一覧へ"), ("S4", "掲げる・かくれた称号"), ("S5", "概要・グラフ・表"),
          ("S6", "印とテーマ"), ("S7", "知らせを止める"), ("S8", "称号を使わない"), ("S9", "開き直しても残る"), ("S10", "記録を消す"), ("Z", "ほかに気づいたこと")]
answers = next(text for text in source if "人間が確認結果を書く欄" in text.splitlines()[0])
head, rest = answers.split("answers = {\n", 1)
after = rest.split("comments = {\n", 1)[1].split("}\n", 1)[1]
add("code", head + "answers = {\n" + "".join(f'    "{key}": "NOT VERIFIED",  # {label}\n' for key, label in labels)
    + "}\ncomments = {\n" + "".join(f'    "{key}": "",\n' for key, _ in labels) + "}\n" + after)
reuse("このノートが起動したアプリ (PID を覚えていて")
result = next(text for text in source if "自動の結果と `answers` をまとめ" in text.splitlines()[0])
listed = "AUTO_ITEMS = [" + result.split("AUTO_ITEMS = [", 1)[1].split("]", 1)[0] + "]"
reuse("自動の結果と `answers` をまとめ",
      (listed, 'AUTO_ITEMS = ["env", "version", "playwright", "build", "smoke_writing_stats", "seed_natural", "launch_alive"]'),
      ("natural N6 check", "writing stats check"))

for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
notebook = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                                         "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
OUT.write_text(json.dumps(notebook, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print("wrote", OUT, len(cells), "cells")
