"""Generate docs/handoff/table-edit-human-notes.ipynb: the Windows check of editing a drawn table (EDT-18).

Run:  python docs/handoff/build_table_edit_note.py <commit>
The set-up, build, launch and summary cells are those of after-211-human-notes.ipynb with another commit, work folder and
result file. It never deletes a folder and makes no junction.
Its text is Japanese on purpose: it is read and filled in by the Product Owner, one cell at a time.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "table-edit-human-notes.ipynb"
TARGET = subprocess.run(["git", "rev-parse", sys.argv[1]], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
OLD = ["".join(cell["source"]) for cell in json.loads((HERE / "after-211-human-notes.ipynb").read_text(encoding="utf-8"))["cells"]]
cells = []


def add(kind, text):
    cell = {"cell_type": kind, "id": f"table-{len(cells):02d}", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}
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
    ("E1", "見え方", "`表.md` を開く。表のあちこちのマスを押す", "縦棒 `|` や `---` は、どこを押しても出ない。罫線のある表のまま"),
    ("E2", "日本語入力", "空いているマスを押し、日本語で変換しながら 2、3 語書く。変換の途中で候補の窓の位置も見る", "変換が切れない。字が二重にならない。候補の窓がマスのそばに出る"),
    ("E3", "キーで移る", "Tab、Shift+Tab、Enter、矢印で動く。変換を決める Enter も試す", "思ったマスへ移る。変換の Enter では移らない"),
    ("E4", "行が増える", "最後のマスで Tab、最後の行で Enter を押す", "新しい行ができ、そのまま書ける"),
    ("E5", "マスの中の改行", "マスの途中で Shift+Enter を押して続きを書く", "マスの中で行が変わる"),
    ("E6", "＋で足す", "表にマウスを載せ、右と下に出る「＋」を押す", "列と行が増え、すぐ書ける"),
    ("E7", "つまみで動かす", "行の左、列の上のつまみを押す。次にドラッグして別の所へ動かす", "押すと行・列が選ばれる。ドラッグ中に行き先の線が出て、離すと移る"),
    ("E8", "右クリック", "マスを右クリックし、「この列を中央揃え」「並べ替え」「この行を消す」を試す", "押したマスの行・列に効く"),
    ("E9", "選んで消す", "マスをいくつかドラッグして Delete。3 回クリックして Backspace", "1 つ目はマスが空になるだけ。2 つ目は表が消える。どちらも Ctrl+Z で戻る"),
    ("E10", "Excel から貼る", "Excel の数マスをコピーし、表のマスで Ctrl+V (Excel が無ければ「未確認」)", "マスごとに入り、足りない行・列は増える"),
    ("E11", "書き出し", "「▤」で仕上がりを見る。次に Word (DOCX) を作って開く", "表と、マスの中の改行が、そのとおりに出る"),
    ("E12", "手で書く表", "本文に `| 甲 | 乙 |`、次の行に `|---|---|` と打って Enter", "表になり、1 行目のマスにカーソルが入る"),
    ("Z", "ほかに気づいたこと", "Obsidian と比べて違和感のある所を書く", "変なところがなければ PASS"),
]

add("markdown", f"""
# 表をそのまま編集する: Windows の実機確認

書く画面の表に、縦棒を見ずに直接書けるようになったかを確かめます。画面の確認は 10 分ほどです (版 `{TARGET[:7]}`)。

**上から 1 セルずつ実行してください (「すべて実行」はしない)。**

- 新しいフォルダを 1 つ作り、そこに一式を取得します (2〜3 GB)。今ある MAGINALIA のフォルダ、本物の本棚、本物の原稿には触れません。
- ほかの実機ノートとは、同時に動かさないでください (窓とクリップボードが共通のため)。
- 結果は 1 つごとに、このノートと同じフォルダの `table-edit-result.json` に保存します。途中でやめて、最初のコードのセルから続けられます。
- **このノートは、フォルダやファイルを消しません。** 終わったら、最後に出るフォルダをエクスプローラーで消してください。

必要なもの: Git、Node.js 20 以上、Python 3.11 以上。
""")
old_target = OLD[1].split('TARGET = "')[1].split('"')[0]
reuse(1, (old_target, TARGET), ("claude/project-thread-r1xgsx", "claude/project-thread-hux3ec"), ("MAG_AFTER211_DIR", "MAG_TABLE_DIR"), ('f"mag-after211-', 'f"mag-table-'),
      (r"E:\mag-after211", r"E:\mag-table"), ('"after-211-result.json"', '"table-edit-result.json"'), ('f"after-211-result.{', 'f"table-edit-result.{'), ('"note": "after 211"', '"note": "table edit"'))
for index in (3, 4, 5):
    reuse(index)
smoke = OLD[8]
add("code", """
# 何をするか: 表の編集を自動で動かす確認。窓が開いて閉じるまで 1〜2 分、マウスとキーボードに触れない。クリップボードは上書きされる。
# 戻し方: 不要 (自前の一時データで動く)。
""" + smoke[smoke.index("def smoke("):smoke.index("for name in (")] + """for name in ("editor-table-smoke", "editor-cm6-render-smoke"):
    smoke(name)
""")
add("markdown", """
# 画面を見る確認

次のセルが、見本の Project (`研究A`) を作り、アプリを natural の画面で開きます。

- 初回だけ、準備のためにアプリが 1 回自動で開いて閉じます。触らずに待ってください。
- 「Open Research Table」というフォルダーを選ぶ画面が出たら、**「キャンセル」** を押してください。
- 左の「ファイル」パネルの「Project を開く」を押し、「フォルダー:」の欄に貼り付けます (`研究A` の場所はクリップボードに入っています)。
""")
reuse(10, ('        "第二章.md":', '''        "表.md": "\\n".join([
            "# 表の確認", "", "表の前の段落。", "", "| 年 | 出来事 | 備考 |", "|---|:---:|---|", "| 1912 | 大正改元 | 長い説明がここに入り、マスの中で折り返します。長い説明がここに入り、マスの中で折り返します。 |",
            "| 1868 | **明治**改元 |  |", "| 1926 |  | 昭和 |", "", "表の後ろの段落。", ""]),
        "第二章.md":'''))
rows = "\n".join(f"| {i} | {steps.replace('`|`', '縦棒').replace('`| 甲 | 乙 |`', '「縦棒 甲 縦棒 乙 縦棒」').replace('`|---|---|`', '「縦棒 --- 縦棒 --- 縦棒」')} | {ok.replace('縦棒 `|`', '縦棒')} |" for i, _, steps, ok in CHECKS)
add("markdown", f"## 確かめること\n\n窓を最大化し、`研究A` の `表.md` を開いて始めます。戻すときは Ctrl+Z です。\n\n| id | やること | こうなれば PASS |\n|---|---|---|\n{rows}")
answers = "\n".join(f'    "{i}": "",  # {name}' for i, name, *_ in CHECKS)
add("code", f"""
# 何をするか: 上の表の結果を書いて記録する。"PASS" か "FAIL 見たこと" と書く。空のままなら「未確認」。
# 戻し方: 書き直して、もう一度実行する。消したい項目は "未確認" と書く。
answer({{
{answers}
}}, prs={json.dumps({i: "EDT-18" for i, *_ in CHECKS})})
""")
add("markdown", "# まとめ\n\n次のセルが結果を一覧にします。`table-edit-result.json` をスレッドに送ってください。途中までの結果でもかまいません。")
# The summary lists what is not recorded yet, so the item lists have to be this notebook's own.
summary = OLD[25]
auto_items = ["tools", "checkout", "install", "build", "typecheck", "editor-table-smoke", "editor-cm6-render-smoke", "sample", "launch"]
items = {"画面の確認": {i: name for i, name, *_ in CHECKS}}
reuse(25, (summary[summary.index("AUTO_ITEMS = "):summary.index("rows = ")],
           f"AUTO_ITEMS = {json.dumps(auto_items)}\nITEMS = {json.dumps(items, ensure_ascii=False)}\n"))
for cell in cells:
    if cell["cell_type"] == "code":
        compile("".join(cell["source"]), cell["id"], "exec")
OUT.write_text(json.dumps({"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
print(OUT, len(cells), "cells,", TARGET)
