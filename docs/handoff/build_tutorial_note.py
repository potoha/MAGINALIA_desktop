"""Generate docs/handoff/tutorial-human-notes.ipynb: the Windows check of the basics tutorial (TUT).

Run:  python docs/handoff/build_tutorial_note.py <commit>
The set-up, build, launch and summary cells are those of after-211-human-notes.ipynb with another commit, work folder and
result file. It never deletes a folder and makes no junction.
Its text is Japanese on purpose: it is read and filled in by the Product Owner, one cell at a time.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "tutorial-human-notes.ipynb"
TARGET = subprocess.run(["git", "rev-parse", sys.argv[1]], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
OLD = ["".join(cell["source"]) for cell in json.loads((HERE / "after-211-human-notes.ipynb").read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"tutorial-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)


def reuse(index, *changes):
    """A code cell of the earlier notebook; every change must hit exactly once."""
    text = OLD[index]
    for before, after in changes:
        assert text.count(before) == 1, (index, before, text.count(before))
        text = text.replace(before, after)
    add("code", text)


CHECKS = [
    ("T1", "始め方", "メニューの「ヘルプ」から「チュートリアルをえらぶ…」を押し、「基礎」を押す", "カードが浮かぶ。初級と応用は「準備中」"),
    ("T2", "Research Table と Project", "カードの案内どおりに進める。場所を聞かれたら `Documents` の中に新しいフォルダーを作って選ぶ。名前は自分で決める", "作るたびに、カードが自分で次へ進む"),
    ("T3", "原稿", "枠で囲まれたボタンを自分で押して、原稿を作る", "枠が押す所に合っている。カードがボタンを隠していない"),
    ("T4", "Capture の案内", "画像を 4 枚めくる。1 枚押して大きくし、もう一度押して戻す。次の手順の 2 枚も見る", "スマホでの流れが分かる。文字が読める"),
    ("T5", "練習用の引用", "「3 件を本棚に入れる」を押す", "次へ進み、本棚に 3 件増えている"),
    ("T6", "さがして、えらぶ", "検索欄に、日本語入力で「さいわい」と打って Enter。出た引用を押す", "変換が切れない。どちらもカードが自分で進む"),
    ("T7", "引用を置く", "枠のボタンで引用を入れる", "原稿の終わりに、出典と一緒に入る"),
    ("T8", "見出し", "枠のボタンで見出しにし、もう一度押してレベルを下げる", "「さいわいとは何か」が見出しになり、次に少し小さくなる"),
    ("T9", "PDF", "印刷ビューを見てから PDF に書き出す。1 回目は保存先の窓を「キャンセル」し、2 回目に保存する", "キャンセルしてもそこに留まる。2 回目に PDF ができ、開ける"),
    ("T10", "代わりにやる", "もう一度「基礎」を始め、今度はなるべく「代わりにやる」だけで最後まで進む", "最後まで行ける。Project は別の名前でもう 1 つできる"),
    ("T11", "カードを動かす、やめる", "カードの上の端をドラッグして動かす。途中で × を押す", "思った所に置ける。× でカードと枠が消え、作ったものは残る"),
    ("T12", "ほかの画面", "「画面の形を切り替える」でシンプル (または classic) にして、基礎を途中まで進める", "同じように進む。ボタンの呼び名がその画面と合っている"),
    ("Z", "ほかに気づいたこと", "分かりにくい言葉、長すぎる説明、足りない手順を書く", "変なところがなければ PASS"),
]

add("markdown", f"""
# チュートリアル (基礎): Windows の実機確認

浮かぶ案内に沿って、Project を作ってから PDF にするまで進めるかを確かめます。画面の確認は 15 分ほどです (版 `{TARGET[:7]}`)。

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

- 新しいフォルダを 1 つ作り、そこに一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿には触れません。
- ほかの実機ノートとは、同時に動かさないでください (窓とクリップボードが共通のため)。
- 結果は 1 つごとに、このノートと同じフォルダの `tutorial-result.json` に保存します。途中でやめて、最初のコードのセルから続けられます。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。

必要なもの: Git、Node.js 20 以上、Python 3.11 以上。
""")
old_target = OLD[1].split('TARGET = "')[1].split('"')[0]
reuse(1, (old_target, TARGET), ("claude/project-thread-r1xgsx", "claude/project-thread-b0q9m0"), ("MAG_AFTER211_DIR", "MAG_TUTORIAL_DIR"), ('f"mag-after211-', 'f"mag-tutorial-'),
      (r"E:\mag-after211", r"E:\mag-tutorial"), ('"after-211-result.json"', '"tutorial-result.json"'), ('f"after-211-result.{', 'f"tutorial-result.{'), ('"note": "after 211"', '"note": "tutorial"'))
for index in (3, 4, 5):
    reuse(index)
smoke = OLD[8]
add("code", """
# 何をするか: チュートリアルを自動で最後まで動かす確認 (3 画面 × 2 通り)。窓が 6 回開いて閉じるまで 5 分ほど、マウスとキーボードに触れない。
# 戻し方: 不要 (自前の一時データで動く)。
""" + smoke[smoke.index("def smoke("):smoke.index("for name in (")] + """smoke("tutorial-smoke")
""")
add("markdown", """
# 画面を見る確認

次のセルが、見本のデータを作り、アプリを natural の画面で開きます。本棚も見本のものです。

- 初回だけ、準備のためにアプリが 1 回自動で開いて閉じます。触らずに待ってください。
- 「Open Research Table」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください。Research Table はチュートリアルの中で作ります。
""")
reuse(10)
rows = "\n".join(f"| {i} | {steps} | {ok} |" for i, _, steps, ok in CHECKS)
add("markdown", f"## 確かめること\n\n| id | やること | こうなれば PASS |\n|---|---|---|\n{rows}")
answers = "\n".join(f'    "{i}": "",  # {name}' for i, name, *_ in CHECKS)
add("code", f"""
# 何をするか: 上の表の結果を書いて記録する。"PASS" か "FAIL 見たこと" と書く。空のままなら「未確認」。
# 戻し方: 書き直して、もう一度実行する。消したい項目は "未確認" と書く。
answer({{
{answers}
}}, prs={json.dumps({i: "TUT" for i, *_ in CHECKS})})
""")
add("markdown", "# まとめ\n\n次のセルが結果を一覧にします。`tutorial-result.json` をスレッドに送ってください。途中までの結果でもかまいません。")
# The summary lists what is not recorded yet, so the item lists have to be this notebook's own.
summary = OLD[25]
auto_items = ["tools", "checkout", "install", "build", "typecheck", "tutorial-smoke", "sample", "launch"]
items = {"画面の確認": {i: name for i, name, *_ in CHECKS}}
reuse(25, (summary[summary.index("AUTO_ITEMS = "):summary.index("rows = ")],
           f"AUTO_ITEMS = {json.dumps(auto_items)}\nITEMS = {json.dumps(items, ensure_ascii=False)}\n"))
for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
OUT.write_text(json.dumps({"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print(OUT, len(cells), "cells,", TARGET)
