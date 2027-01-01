# 仕様: REV-01, REV-02, REV-04, REV-05, REV-06, REV-07, REV-08, REV-09, REV-10, REV-11, REV-12, REV-13, REV-14, REV-17, REV-18, REV-19, REV-20, REV-21, REV-22, REV-23, REV-24, REV-26, REV-27, REV-28, REV-29, REV-30, REV-31, REV-32, REV-39, REV-57
"""Acceptance criteria of specs/reviewer.md (REV-01..39) that the feature tests did not check.

Screen behaviour is checked by running the page's own JavaScript functions in node against a stub page.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from marginalia_reviewer import bookinfo
from marginalia_reviewer.app import create_app
from marginalia_reviewer.candidates import ocr_columns
from marginalia_reviewer.columns import detect_columns
from marginalia_reviewer.combine import book_key, find_combine_candidates, parse_page_number
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML

from test_columns import r, two_column_horizontal
from test_combine import annotation_ids, cap, import_bundle, make_client, merged_row, row, three_pages
from test_bookinfo import FakeFetcher, add_second_page, rss, titles
from test_bookinfo import make_client as book_client
from test_rotate import image_file, rotate, setup
from test_trash import approve, delete, merged_setup, page_of, sql, trash_items
from test_magicap import ISBN

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def page_functions(*names: str) -> str:
    """Source of the named functions of the screen; each is written on one line."""
    lines = []
    for name in names:
        found = re.findall(rf"^(?:async )?function {name}\(.*$", INDEX_HTML, re.M)
        assert found, name
        lines.append(found[-1])
    return "\n".join(lines)


def run_node(tmp_path: Path, script: str) -> object:
    source = tmp_path / "screen.js"
    source.write_text(script, encoding="utf-8")
    result = subprocess.run(["node", str(source)], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


# A page with just enough of the DOM: each selector is one remembered element.
STUB_PAGE = """
const log=[],elements={};
function element(id){return elements[id]??={id,hidden:false,disabled:false,textContent:'',innerHTML:'',open:false,isConnected:true,
  focus(){log.push('focus '+id)},showModal(){this.open=true},close(){this.open=false;log.push('close '+id)},
  querySelectorAll(){return[]},setAttribute(){},addEventListener(){}}}
const document={querySelector:element};
const window={confirm(text){log.push('confirm '+text);return true}};
"""


# ---------- REV-01 ----------

def test_rev_01_screen_says_sumaho_and_never_android(tmp_path: Path) -> None:
    client, _ = make_client(tmp_path)
    html = client.get("/").text
    for text in (
        "スマホから引用を取り込む",
        "スマホで保存した",
        "スマホで集めた引用を取り込み、本文を画像と照らして確認します。",
        "スマホからPCへ",
    ):
        assert text in html, text
    assert "android" not in html.lower()


# ---------- REV-02 / REV-05 ----------

def test_rev_02_response_reports_size_and_status_and_bad_bodies_are_422(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    for payload in ({"degrees": 45}, {"degrees": 0}, {"degrees": "90"}, {}, {"degrees": 90, "extra": 1}):
        response = client.post(f"/api/pages/{page_id}/rotate", headers=headers, json=payload)
        assert response.status_code == 422, payload
    assert client.get(f"/api/pages/{page_id}").json()["width"] == 100
    body = rotate(client, headers, page_id, 90).json()
    assert body == {"rotated": True, "ocrInvalidated": True, "width": 200, "height": 100, "status": "PENDING"}


def test_rev_05_override_returns_to_auto_and_page_ocr_can_run_again(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    workspace = client.app.state.workspace
    with workspace.connect() as db:
        db.execute("UPDATE pages SET ocr_orientation_override='HORIZONTAL'")
    assert rotate(client, headers, page_id, 90).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    assert page["ocr_orientation_override"] == "AUTO" and page["status"] == "PENDING"
    assert workspace.transition(page_id, {"PENDING", "NEEDS_REVIEW"}, "RUNNING")


def test_rev_05_rotation_clears_the_review_stamp(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    workspace = client.app.state.workspace
    with workspace.connect() as db:
        db.execute("UPDATE annotations SET reviewed_at_ms=1")
    assert rotate(client, headers, page_id, 90).status_code == 200
    with workspace.connect() as db:
        assert db.execute("SELECT reviewed_at_ms FROM annotations").fetchone()[0] is None


# ---------- REV-04 / REV-06 ----------

def test_rev_04_original_bytes_stay_and_the_copy_has_no_exif(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    original = image_file(client, page_id)
    exif = Image.Exif()
    exif[274] = 6  # orientation
    with Image.open(original) as image:
        image.load()
    image.save(original, format="JPEG", exif=exif.tobytes())
    before = original.read_bytes()
    assert rotate(client, headers, page_id, 90).status_code == 200
    copy = image_file(client, page_id)
    assert original.read_bytes() == before
    assert copy.parent == original.parent / ".rotated" and copy.suffix == original.suffix
    with Image.open(copy) as rotated:
        assert rotated.format == "JPEG" and dict(rotated.getexif()) == {}


def test_rev_04_failed_write_keeps_the_referenced_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, headers, page_id, workspace_dir = setup(tmp_path)
    assert rotate(client, headers, page_id, 90).status_code == 200
    referenced = image_file(client, page_id)
    before = referenced.read_bytes()

    def partial_write(self: Image.Image, path: object, *args: object, **kwargs: object) -> None:
        Path(str(path)).write_bytes(b"half")
        raise OSError("disk full")

    monkeypatch.setattr(Image.Image, "save", partial_write)
    assert rotate(client, headers, page_id, 90).status_code == 422
    assert image_file(client, page_id) == referenced and referenced.read_bytes() == before
    assert [path for path in workspace_dir.rglob(".rotated/*")] == [referenced]


def test_rev_04_original_in_a_folder_named_rotated_is_never_deleted(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    source = image_file(client, page_id)
    original = source.parent / ".rotated" / source.name
    original.parent.mkdir()
    source.rename(original)
    with client.app.state.workspace.connect() as db:
        db.execute("UPDATE pages SET image_path=?", (str(original),))
    assert rotate(client, headers, page_id, 90).status_code == 200
    assert original.is_file()
    first_copy = image_file(client, page_id)
    assert rotate(client, headers, page_id, 90).status_code == 200
    assert original.is_file() and not first_copy.exists()


def test_rev_06_unreadable_image_is_422_and_changes_nothing(tmp_path: Path) -> None:
    client, headers, page_id, workspace_dir = setup(tmp_path)
    image_file(client, page_id).write_bytes(b"not an image")
    assert rotate(client, headers, page_id, 90).status_code == 422
    page = client.get(f"/api/pages/{page_id}").json()
    assert (page["width"], page["height"], page["status"]) == (100, 200, "PENDING")
    assert list(workspace_dir.rglob(".rotated/*")) == []


# ---------- REV-07 ----------

@needs_node
def test_rev_07_rotate_buttons_disable_confirm_notify_and_keep_focus(tmp_path: Path) -> None:
    assert INDEX_HTML.count("${rotateBlocked(page)?'disabled':''}") == 2
    assert 'aria-label="ページ画像を左へ回転"' in INDEX_HTML and 'aria-label="ページ画像を右へ回転"' in INDEX_HTML
    script = STUB_PAGE + page_functions("rotateBlocked", "friendlyError", "rotatePage") + """
let reviewBusy=false,currentPageData={id:'p',status:'PENDING'},dirty=true,failure=null;
const hasDirtyReview=()=>dirty,renderReview=()=>{},refreshCurrentPage=async()=>{};
const showNotice=(kind,text)=>log.push(kind+' '+text);
const api=async(url,options)=>{log.push('api '+url+' '+options.body);if(failure)throw failure};
(async()=>{
  const blocked=[{status:'PENDING'},{status:'APPROVED'},{status:'RUNNING'},{status:'NEEDS_REVIEW',annotations:[{review_state:'APPROVED'}]}].map(rotateBlocked);
  reviewBusy=true;blocked.push(rotateBlocked({status:'PENDING'}));reviewBusy=false;
  await rotatePage(-90);
  const success=log.splice(0);
  dirty=false;
  const messages=[];
  for(const error of [{status:409,detail:'承認済みの引用を含むページは回転できません'},{status:409,detail:'OCR 実行中のため回転できません'},{status:409,detail:'page changed'},{status:422,detail:'broken'}]){
    failure=error;log.length=0;await rotatePage(90);messages.push(log.slice(1));
  }
  console.log(JSON.stringify({blocked,success,messages}));
})();
"""
    result = run_node(tmp_path, script)
    assert result["blocked"] == [False, True, True, True, True]
    assert result["success"] == [
        "confirm 未保存の入力と OCR 領域の編集は破棄されます。回転しますか？",
        'api /api/pages/p/rotate {"degrees":-90}',
        "success 回転しました。必要なら Page OCR をやり直してください",
        "focus #rotateLeft",
    ]
    assert result["messages"] == [
        [f"error {text}", "focus #rotateRight"]
        for text in (
            "承認済みの引用を含むページは回転できません",
            "OCR 実行中のため回転できません",
            "ページの状態が変わったため回転できません",
            "画像を回転できませんでした",
        )
    ]


# ---------- REV-08 .. REV-12 ----------

def test_rev_08_page_number_limits_book_identity_and_group_order() -> None:
    assert parse_page_number("99999") == 99_999 and parse_page_number("100000") is None
    assert book_key("9784003101018", "phone-id") == "isbn:9784003101018"
    assert book_key(None, "phone-id") == "book:phone-id" and book_key("", "") is None
    rows = [
        {**row("z1", "1", book="isbn:2"), "book_title": "い"},
        {**row("z2", "2", book="isbn:2"), "book_title": "い"},
        {**row("b1", "30"), "book_title": "あ"},
        {**row("b2", "31"), "book_title": "あ"},
        {**row("a1", "10"), "book_title": "あ"},
        {**row("a2", "11"), "book_title": "あ"},
        {**row("c1", "10", book="isbn:3"), "book_title": "あ"},
        {**row("c2", "11", book="isbn:3"), "book_title": "あ"},
    ]
    assert [group["items"][0]["id"] for group in find_combine_candidates(rows)] == ["a1", "c1", "b1", "z1"]


def test_rev_09_count_and_memo_limits_leave_data_unchanged(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap(f"c{n:02d}", n) for n in range(1, 52)])
    ids = [value for _, value in sorted(annotation_ids(client).items())]
    database = client.app.state.workspace.database_path

    def combine(selected: list[str]):
        return client.post("/api/captures/combine", headers=headers, json={"ids": selected})

    def snapshot() -> list[tuple]:
        with sqlite3.connect(database) as db:
            return db.execute("SELECT * FROM annotations ORDER BY id").fetchall()

    with sqlite3.connect(database) as db:
        db.execute("UPDATE annotations SET highlight_quote='本文'")
        db.execute("UPDATE annotations SET phone_comment=? WHERE id IN (?,?)", ("メ" * 6000, ids[0], ids[1]))
    before = snapshot()
    response = combine(ids)
    assert response.status_code == 422 and response.json()["detail"] == "一度に結合できるのは50件までです"
    assert combine([f"id-{n}" for n in range(201)]).status_code == 422
    response = combine(ids[:2])
    assert response.status_code == 422 and "10000" in response.json()["detail"]
    assert snapshot() == before
    assert combine(ids[2:4]).status_code == 201


def test_rev_10_merged_row_takes_first_chapter_and_first_source_place(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    database = client.app.state.workspace.database_path
    with sqlite3.connect(database) as db:
        db.execute("UPDATE annotations SET chapter_label='第二章' WHERE id=?", (ids["c13"],))
        db.execute("UPDATE annotations SET chapter_label='第三章' WHERE id=?", (ids["c14"],))
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"], ids["c14"]]}).json()
    columns = "page_id, geometry_json, selected_region_json, source_capture_id, chapter_label, merged_into_id"
    with sqlite3.connect(database) as db:
        rows = {key: db.execute(f"SELECT {columns} FROM annotations WHERE id=?", (value,)).fetchone()
                for key, value in {**ids, "merged": body["id"]}.items()}
    assert body["pageId"] == rows["c12"][0]
    assert rows["merged"][:4] == rows["c12"][:4] and rows["merged"][4] == "第二章"
    assert [rows[key][5] for key in ("c12", "c13", "c14", "merged")] == [body["id"]] * 3 + [None]


def test_rev_11_trashed_merged_row_is_404_and_the_answer_names_the_page(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    selected = {"ids": [ids["c12"], ids["c13"]]}
    body = client.post("/api/captures/combine", headers=headers, json=selected).json()
    assert client.delete(f"/api/annotations/{body['id']}", headers=headers).status_code == 200
    assert client.post(f"/api/captures/{body['id']}/uncombine", headers=headers).status_code == 404
    assert client.post(f"/api/trash/annotation/{body['id']}/restore", headers=headers).status_code == 200
    again = client.post("/api/captures/combine", headers=headers, json={"ids": [body["id"], ids["c14"]]})
    assert again.status_code == 409 and "すでに結合" in again.json()["detail"]
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.json() == {"restored": selected["ids"], "pageId": body["pageId"]}


def test_rev_12_unreadable_range_label_gets_no_page_fields(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    with client.app.state.workspace.connect() as db:
        db.execute("UPDATE annotations SET page_label='口絵' WHERE id=?", (body["id"],))
    results = client.get("/api/search", params={"status": "ALL"}).json()["results"]
    item = next(result for result in results if result["annotationId"] == body["id"])
    assert item["pageLabel"] == "口絵"
    assert not {"pageLabelDisplay", "pageStart", "pageEnd"} & set(item)


# ---------- REV-13 ----------

@needs_node
def test_rev_13_candidate_list_dialog_and_combined_notice(tmp_path: Path) -> None:
    script = STUB_PAGE + page_functions(
        "esc", "pageLabel", "clip", "groupRange", "friendlyError", "renderCombineCandidates",
        "openCombineDialog", "closeCombineDialog", "confirmCombine", "combinedPanel", "uncombineCurrent",
    ) + """
let combineGroups=[],combineBusy=false,combineSpent=false,combineIds=[],combineOpener=null,reviewBusy=false,reviewDirty=false,failure=null,sent=[];
const activeView='inbox',loadPages=async()=>{},openPage=async()=>{},showNotice=()=>{},loadCombineCandidates=()=>log.push('reload');
const api=async(url,options)=>{sent.push(JSON.parse(options.body).ids);if(failure)throw failure;return{pageId:'p',id:'m',pageLabel:'1–2'}};
const group=()=>({bookTitle:'<書名>',pages:[1,2],items:[{id:'a',pageLabel:'1',quote:'<本文>'},{id:'b',pageLabel:'2',quote:'次'}]});
(async()=>{
  const out={};
  renderCombineCandidates();out.emptyHidden=element('#combineSection').hidden;
  combineGroups=[group()];renderCombineCandidates();
  out.hidden=element('#combineSection').hidden;out.count=element('#combineCount').textContent;out.list=element('#combineList').innerHTML;
  log.length=0;openCombineDialog(0,null);out.opened=element('#combineDialog').open;out.openLog=log.splice(0);
  combineGroups[0].items=[{id:'changed',pageLabel:'9',quote:'x'}];
  await confirmCombine();out.success={sent:sent.splice(0),open:element('#combineDialog').open};
  out.failures=[];
  for(const status of [422,409]){
    combineGroups=[group()];failure={status,detail:'結合できません'};openCombineDialog(0,null);await confirmCombine();
    log.length=0;await confirmCombine();
    out.failures.push({status,requests:sent.splice(0).length,disabled:element('#combineConfirm').disabled,message:element('#combineError').textContent});
  }
  out.panels=[{review_state:'NEEDS_REVIEW'},{review_state:'APPROVED',approved_once:1},{review_state:'NEEDS_REVIEW',approved_once:1}]
    .map(state=>combinedPanel({combined_from:['a','b'],page_label:'1–2',...state}));
  reviewDirty=true;window.confirm=text=>{log.push(text);return false};
  globalThis.currentAnnotation=()=>({id:'m',combined_from:['a','b']});globalThis.hasDirtyReview=()=>reviewDirty;
  log.length=0;await uncombineCurrent();out.uncombine=log.slice();
  console.log(JSON.stringify(out));
})();
"""
    out = run_node(tmp_path, script)
    assert out["emptyHidden"] is True and out["hidden"] is False and out["count"] == "1件"
    assert "&lt;書名&gt;" in out["list"] and "ページ 1–2（2件）" in out["list"] and "&lt;本文&gt;" in out["list"]
    assert "<本文>" not in out["list"]
    assert out["opened"] is True and out["openLog"] == ["focus #combineCancel"]
    assert out["success"] == {"sent": [["a", "b"]], "open": False}
    # A second press re-sends after a 422 only.
    assert out["failures"] == [
        {"status": 422, "requests": 2, "disabled": False, "message": "結合できません"},
        {"status": 409, "requests": 1, "disabled": True, "message": "結合できません"},
    ]
    pending, approved, was_approved = out["panels"]
    assert all("結合した引用" in panel and "結合を解除" in panel for panel in out["panels"])
    assert "disabled" not in pending
    assert "disabled" in approved and "承認済みのため、この結合は解除できません" in approved
    assert "disabled" in was_approved and "一度承認されたため、Shelf に残っている可能性があります" in was_approved
    assert out["uncombine"][0] == "未保存の入力は破棄されます。結合を解除して、元の引用に戻しますか？"


# ---------- REV-14 / REV-17 / REV-18 ----------

def test_rev_14_four_groups_become_three_and_three_regions_stay_one_column() -> None:
    lefts = (.02, .20, .45, .75)  # gaps .08, .15, .20: the first two groups are the closest
    regions = [r(left, y, left + .10, y + .05, f"{i}{y}") for i, left in enumerate(lefts) for y in (.1, .3)]
    assert detect_columns(regions, "HORIZONTAL") == 3
    assert detect_columns(two_column_horizontal()[:3], "HORIZONTAL") == 1


def columns_setup(tmp_path: Path):
    client, headers, page_id, _ = setup(tmp_path)
    workspace = client.app.state.workspace
    annotation_id = client.get(f"/api/pages/{page_id}").json()["annotations"][0]["id"]
    regions = [{**region, "id": region["text"]} for region in two_column_horizontal()]
    blank = {"id": "blank", "left": .97, "top": .1, "right": .99, "bottom": .9, "kind": "LINE", "text": " "}

    def run_ocr() -> None:
        assert workspace.transition(page_id, {"PENDING"}, "RUNNING")
        workspace.save_ocr(page_id, [*regions, blank], {"engine": "t"}, {annotation_id: {"regions": [*regions, blank]}})

    return client, headers, page_id, run_ocr


def test_rev_17_page_json_counts_columns_of_regions_with_text(tmp_path: Path) -> None:
    client, headers, page_id, run_ocr = columns_setup(tmp_path)
    run_ocr()
    page = client.get(f"/api/pages/{page_id}").json()
    assert page["page_ocr_columns"] == 2
    assert page["annotations"][0]["candidates"]["columns"] == 2
    assert ocr_columns(two_column_horizontal(), "UNKNOWN") == 1


@needs_node
def test_rev_17_review_screen_shows_the_column_count_from_two(tmp_path: Path) -> None:
    script = page_functions("esc", "pageLabel", "reviewForm") + """
const reviewEditMode=false,manualEntryMode=false,reviewBusy=false,pageOcrText=()=>'',pageOcrLineBreaks=()=>false;
const form=n=>reviewForm({candidates:{columns:n}},{status:'NEEDS_REVIEW',page_ocr_columns:n},true);
console.log(JSON.stringify([form(1),form(2)]));
"""
    one, two = run_node(tmp_path, script)
    assert "段組み" not in one
    assert ">段組み：2段を自動判定<" in two and ">選択範囲の段組み：2段を自動判定<" in two


def test_rev_18_changing_orientation_rebuilds_the_candidates(tmp_path: Path) -> None:
    client, headers, page_id, run_ocr = columns_setup(tmp_path)

    def put(orientation: str):
        return client.put(f"/api/pages/{page_id}/ocr-orientation", headers=headers, json={"orientation": orientation})

    assert put("VERTICAL").status_code == 409  # OCR has not run
    run_ocr()
    assert put("HORIZONTAL").status_code == 200
    horizontal = client.get(f"/api/pages/{page_id}").json()
    assert horizontal["annotations"][0]["candidates"]["quote"] == "L1L2L3R1R2R3"
    assert horizontal["page_ocr_columns"] == 2
    assert put("VERTICAL").status_code == 200
    vertical = client.get(f"/api/pages/{page_id}").json()
    assert vertical["page_ocr_orientation"] == "VERTICAL"
    assert vertical["annotations"][0]["candidates"]["quote"] != "L1L2L3R1R2R3"
    assert vertical["page_ocr_columns"] != 2  # counted along y, as 段


# ---------- REV-19 .. REV-24, REV-26 ----------

def test_rev_19_soft_delete_keeps_rows_and_files_and_explains_a_running_page(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)])
    ids = annotation_ids(client)
    page_1, page_2 = page_of(client, ids["c1"]), page_of(client, ids["c2"])
    import_id = client.get(f"/api/pages/{page_1}").json()["import_id"]
    images = [Path(row[0]) for row in sql(tmp_path, "SELECT image_path FROM pages")]

    assert client.app.state.workspace.transition(page_2, {"PENDING"}, "RUNNING")
    for url in (f"/api/pages/{page_2}", f"/api/imports/{import_id}"):
        refused = delete(client, headers, url)
        assert refused.status_code == 409
        assert refused.json()["detail"] == "文字認識中のため削除できません。完了してからもう一度お試しください"
    client.app.state.workspace.transition(page_2, {"RUNNING"}, "PENDING")

    for url in (f"/api/annotations/{ids['c1']}", f"/api/pages/{page_1}", f"/api/imports/{import_id}"):
        assert delete(client, headers, url).status_code == 200
    assert [sql(tmp_path, f"SELECT COUNT(*) FROM {table}")[0][0] for table in ("imports", "pages", "annotations")] == [1, 2, 2]
    assert all(image.is_file() for image in images)


def test_rev_20_trash_list_is_newest_first_and_refusals_say_why(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)])
    ids = annotation_ids(client)
    page_2 = page_of(client, ids["c2"])
    with client.app.state.workspace.connect() as db:
        db.execute("UPDATE annotations SET highlight_quote=? WHERE id=?", ("長" * 300, ids["c1"]))

    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 200
    sql(tmp_path, "UPDATE annotations SET deleted_at_ms=1000 WHERE id=?", (ids["c1"],))
    assert delete(client, headers, f"/api/pages/{page_2}").status_code == 200
    items = trash_items(client)
    assert [item["type"] for item in items] == ["page", "annotation"]
    assert items[1]["quote"] == "長" * 200 and items[1]["deletedAtMs"] == 1000
    assert items[0]["counts"] == {"pages": 1, "annotations": 1, "approvedAnnotations": 0}

    def restore(kind: str, item_id: str):
        return client.post(f"/api/trash/{kind}/{item_id}/restore", headers=headers)

    not_trashed = restore("annotation", ids["c2"])
    assert (not_trashed.status_code, not_trashed.json()["detail"]) == (409, "この項目はゴミ箱にありません")
    sql(tmp_path, "UPDATE annotations SET deleted_at_ms=2 WHERE id=?", (ids["c2"],))
    parent = restore("annotation", ids["c2"])
    assert parent.status_code == 409
    assert parent.json()["detail"] == "このページまたは取り込みがゴミ箱にあります。先にそちらを元に戻してください"


def test_rev_21_item_under_a_trashed_parent_cannot_be_purged(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 200
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    refused = delete(client, headers, f"/api/trash/annotation/{ids['c1']}")
    assert (refused.status_code, refused.json()["detail"]) == (409, "ゴミ箱にない項目は完全に削除できません")
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations")[0][0] == 1


def test_rev_22_page_level_approval_of_old_data_needs_the_flag_and_messages_are_exact(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    # Data without a selected region follows the page's state, as search does.
    sql(tmp_path, "UPDATE annotations SET selected_region_json=NULL, review_state='PENDING' WHERE id=?", (ids["c1"],))
    sql(tmp_path, "UPDATE pages SET status='APPROVED' WHERE id=?", (page_id,))
    refused = delete(client, headers, f"/api/annotations/{ids['c1']}")
    assert refused.status_code == 409
    assert refused.json()["detail"] == (
        "承認済みの引用を含みます。削除するには確認が必要です。すでにShelfへ同期した内容は、ここで削除してもShelfからは消えません"
    )
    assert trash_items(client) == []
    allowed = delete(client, headers, f"/api/annotations/{ids['c1']}?confirmApproved=true")
    assert allowed.json()["shelfNotice"] == "すでにShelfへ同期した内容はShelfから削除されません。"


def test_rev_23_pages_and_imports_with_a_merge_cannot_be_purged(tmp_path: Path) -> None:
    client, headers, _, merged = merged_setup(tmp_path)
    page_id = merged["pageId"]
    import_id = client.get(f"/api/pages/{page_id}").json()["import_id"]
    # Not reachable through the API; force the state to prove the purge guard.
    for table, kind, item_id in (("pages", "page", page_id), ("imports", "import", import_id)):
        sql(tmp_path, f"UPDATE {table} SET deleted_at_ms=1 WHERE id=?", (item_id,))
        assert delete(client, headers, f"/api/trash/{kind}/{item_id}").status_code == 409
        assert sql(tmp_path, f"SELECT COUNT(*) FROM {table} WHERE id=?", (item_id,))[0][0] == 1
        sql(tmp_path, f"UPDATE {table} SET deleted_at_ms=NULL WHERE id=?", (item_id,))


def test_rev_24_refused_file_is_logged_by_name_only(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    page_id = page_of(client, annotation_ids(client)["c1"])
    outside = tmp_path / "precious.jpg"
    outside.write_bytes(b"keep")
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(outside), page_id))
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    with caplog.at_level(logging.INFO, logger="marginalia_reviewer"):
        response = delete(client, headers, f"/api/trash/page/{page_id}")
    assert response.status_code == 200 and str(tmp_path) not in response.text
    assert "precious.jpg" in caplog.text and str(tmp_path) not in caplog.text


def test_rev_24_failed_removal_is_logged_without_the_absolute_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    page_id = page_of(client, annotation_ids(client)["c1"])
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200

    def locked(self: Path, *args: object, **kwargs: object) -> None:
        raise PermissionError(13, "locked", str(self))  # what the OS raises: it names the full path

    monkeypatch.setattr(Path, "unlink", locked)
    with caplog.at_level(logging.INFO, logger="marginalia_reviewer"):
        response = delete(client, headers, f"/api/trash/page/{page_id}")
    monkeypatch.undo()
    assert response.json()["filesFailed"] == 1
    assert "could not remove" in caplog.text
    assert tmp_path.name not in caplog.text


def test_rev_24_failed_removal_of_an_old_copy_is_logged_without_the_absolute_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, page_id, 90).status_code == 200
    old_copy = image_file(client, page_id)

    def locked(self: Path, *args: object, **kwargs: object) -> None:
        if self == old_copy:
            raise PermissionError(13, "locked", str(self))

    monkeypatch.setattr(Path, "unlink", locked)
    with caplog.at_level(logging.INFO, logger="marginalia_reviewer"):
        assert rotate(client, headers, page_id, 90).status_code == 200
    assert "could not remove superseded" in caplog.text and old_copy.name in caplog.text
    assert tmp_path.name not in caplog.text


def test_rev_26_a_failed_move_does_not_stop_startup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    orphan = tmp_path / "workspace" / "imports" / "11111111-2222-3333-4444-555555555555"
    orphan.mkdir()
    old = orphan.stat().st_mtime - 48 * 3600
    os.utime(orphan, (old, old))

    def locked(self: Path, target: object) -> None:
        raise PermissionError("locked")

    monkeypatch.setattr(Path, "rename", locked)
    create_app(Settings(workspace=tmp_path / "workspace"))
    assert orphan.is_dir()


# ---------- REV-27 ----------

@needs_node
def test_rev_27_trash_list_delete_dialogs_and_purge_warning(tmp_path: Path) -> None:
    constants = re.findall(r"^const TRASH_LABELS=.*$", INDEX_HTML, re.M)
    assert constants
    script = STUB_PAGE + constants[0] + "\n" + page_functions(
        "esc", "clip", "pageLabel", "bookLabel", "countItems", "isApprovedAnnotation", "deleteUrl", "openDeleteDialog",
        "setDeleteApproved", "confirmDelete", "trashCountText", "trashDeletedAt", "trashName", "renderTrash",
        "openPurgeDialog", "closePurgeDialog", "confirmPurge",
    ) + """
let currentPageData={id:'p',import_id:'i',title:'本',status:'NEEDS_REVIEW',import_counts:{pages:1,annotations:1,approvedAnnotations:1}};
let deleteBusy=false,deleteTarget=null,deleteOpener=null,purgeBusy=false,purgeTarget=null,purgeOpener=null,trashItems=[];
const annotation={id:'a',review_state:'APPROVED',highlight_quote:'引用文'};
const currentAnnotation=()=>annotation,currentAnnotations=()=>[annotation],hasDirtyReview=()=>false;
const closeDeleteDialog=()=>{},afterDelete=async()=>{},loadTrash=async()=>{},loadPages=async()=>{},friendlyError=()=>({summary:'x'});
let sent=[],result={filesFailed:1};
const api=async(url,options)=>{sent.push([url,options.method,options.body||'']);return result};
const showNotice=(kind,text)=>log.push(kind+' '+text);
(async()=>{
  const out={dialogs:[]};
  for(const kind of ['annotation','page','import']){
    openDeleteDialog(kind,null);
    out.dialogs.push({title:element('#deleteDialogTitle').textContent,warned:!element('#deleteApprovedBox').hidden,
      blocked:element('#deleteConfirm').disabled,focus:log.at(-1)});
  }
  element('#deleteApprovedCheck').checked=true;
  await confirmDelete();out.deleted=sent.splice(0);
  trashItems=[{type:'import',id:'i',title:'本',deletedAtMs:0,counts:{pages:2,annotations:3}}];
  renderTrash();out.list=element('#trashList').innerHTML;out.summary=element('#trashSummary').textContent;
  openPurgeDialog(0,null);log.length=0;await confirmPurge();out.purged=sent.splice(0);out.notice=log.filter(line=>line.startsWith('error'));
  console.log(JSON.stringify(out));
})();
"""
    out = run_node(tmp_path, script)
    assert [d["title"] for d in out["dialogs"]] == [
        "この引用をゴミ箱へ移動しますか？",
        "このページをゴミ箱へ移動しますか？",
        "この取り込みをまとめてゴミ箱へ移動しますか？",
    ]
    assert all(d["warned"] and d["blocked"] and d["focus"] == "focus #deleteCancel" for d in out["dialogs"])
    assert out["deleted"] == [["/api/imports/i", "DELETE", '{"confirmApproved":true}']]
    assert out["summary"] == "1件" and "元に戻す" in out["list"] and "完全に削除" in out["list"]
    assert out["purged"] == [["/api/trash/import/i", "DELETE", ""]]
    assert len(out["notice"]) == 1 and "一部のファイルを削除できませんでした" in out["notice"][0]
    assert "この操作は元に戻せません。" in INDEX_HTML


# ---------- REV-28 .. REV-32 ----------

def test_rev_28_only_the_two_buttons_call_the_lookup() -> None:
    assert INDEX_HTML.count("/title/lookup") == 1
    # lookupTitle is defined once and called by the one-book and all-books handlers only,
    # and those two are called from the click listener only.
    assert len(re.findall(r"\blookupTitle\(", INDEX_HTML)) == 3
    assert len(re.findall(r"\brunTitleLookup\(", INDEX_HTML)) == 2
    assert len(re.findall(r"\blookupAllTitles\(", INDEX_HTML)) == 2
    listener = next(line for line in INDEX_HTML.splitlines() if line.startswith("document.addEventListener('click'"))
    assert "runTitleLookup(" in listener and "lookupAllTitles()" in listener


def test_rev_29_redirects_are_not_followed_and_the_proxy_is_left_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    import urllib.request

    handlers: list[object] = []
    seen: list[tuple[str, bytes | None, float]] = []

    class Opener:
        def open(self, request, timeout=None):  # type: ignore[no-untyped-def]
            seen.append((request.full_url, request.data, timeout))
            raise OSError("offline")

    def build(*given):  # type: ignore[no-untyped-def]
        handlers.extend(given)
        return Opener()

    monkeypatch.setattr(urllib.request, "build_opener", build)
    url = bookinfo.build_lookup_url(ISBN)
    assert url == f"https://ndlsearch.ndl.go.jp/api/opensearch?isbn={ISBN}&cnt=1"
    with pytest.raises(bookinfo.BookInfoNetworkError):
        bookinfo.default_fetcher(url)
    assert seen == [(url, None, 5.0)]
    assert handlers == [bookinfo._NoRedirect]  # no ProxyHandler given: build_opener keeps the system one
    assert bookinfo._NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://evil.example/") is None


def test_rev_30_first_item_wins_and_private_use_characters_are_refused() -> None:
    two = '<rss version="2.0"><channel><item><title>一</title></item><item><title>二</title></item></channel></rss>'
    assert bookinfo.parse_title(two.encode("utf-8")) == "一"
    with pytest.raises(bookinfo.BookInfoFormatError):
        bookinfo.parse_title(rss("a" + chr(0xE000) + "b"))


def test_rev_31_manual_title_reaches_every_row_and_refusals_say_why(tmp_path: Path) -> None:
    client, headers, database = book_client(tmp_path, FakeFetcher(rss("t")))
    add_second_page(database)
    assert client.put(f"/api/books/{ISBN}/title", headers=headers, json={"title": "手入力"}).status_code == 200
    assert titles(client) == [("手入力", "manual")] * 2
    lookup = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert (lookup.status_code, lookup.json()["detail"]) == (409, "書名は手入力済みです。変更するには書名を入力してください")
    empty = client.put(f"/api/books/{ISBN}/title", headers=headers, json={"title": "   "})
    assert (empty.status_code, empty.json()["detail"]) == (422, "書名を入力してください（使えない文字が含まれています）")
    missing = client.put("/api/books/9784101010014/title", headers=headers, json={"title": "x"})
    assert (missing.status_code, missing.json()["detail"]) == (404, "本が見つかりません")


@pytest.mark.parametrize("payload, status, detail", [
    (OSError("refused"), 503, "国立国会図書館サーチに接続できませんでした。書名を入力できます"),
    (b"<rss><channel>", 502, "国立国会図書館サーチから書名を読み取れませんでした。書名を入力できます"),
    (b'<rss version="2.0"><channel/></rss>', 404, "書名が見つかりませんでした。書名を入力できます"),
])
def test_rev_32_messages_are_fixed(tmp_path: Path, payload: object, status: int, detail: str) -> None:
    client, headers, _ = book_client(tmp_path, FakeFetcher(payload))  # type: ignore[arg-type]
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert (response.status_code, response.json()["detail"]) == (status, detail)


@needs_node
def test_rev_32_looking_up_all_titles_stops_when_offline_and_says_how_many_are_left(tmp_path: Path) -> None:
    script = STUB_PAGE + page_functions("untitledIsbns", "lookupTitle", "lookupAllTitles") + """
const pages=[{isbn13:'1'},{isbn13:'2'},{isbn13:'3'},{isbn13:'4'}];
let titleBusy=false,asked=[];
const afterTitleChange=async()=>{},settleTitleFocus=()=>{};
const showNotice=(kind,text)=>log.push(kind+' '+text);
const api=async url=>{asked.push(url);if(asked.length===2)throw{status:503}};
lookupAllTitles().then(()=>console.log(JSON.stringify({asked:asked.length,last:log.at(-1)})));
"""
    out = run_node(tmp_path, script)
    assert out["asked"] == 2
    assert out["last"] == (
        "error 書名を 1 冊取得しました。通信できなかったため中断しました（残り 3 冊）。取得できない本は書名を入力できます。"
    )


# ---------- REV-39 ----------

@needs_node
def test_rev_39_shelf_dialog_states_matches_busy_and_errors(tmp_path: Path) -> None:
    constants = [
        re.findall(rf"^const {name}=.*$", INDEX_HTML, re.M)[0] for name in ("SHELF_STATE_LABELS", "SHELF_SYNC_NOTE")
    ]
    script = STUB_PAGE + "\n".join(constants) + "\n" + page_functions(
        "esc", "friendlyError", "shelfBridge", "shelfRow", "renderShelfStatus", "showShelfError", "showShelfNote",
        "changeShelf",
    ) + """
let shelfBusy=false,answer,during=null;
const window_={};
window.maginaliaReviewer={getShelfStatus(){},async requestShelfChange(){during={busy:shelfBusy,disabled:element('#shelfChange').disabled};return answer}};
(async()=>{
  const out={states:[],matches:[],errors:{}};
  for(const state of ['configured','unconfigured','identity-problem','unavailable']){renderShelfStatus({state});out.states.push(element('#shelfDialogRows').innerHTML)}
  for(const matches of [true,false,undefined]){renderShelfStatus({state:'configured',matches});out.matches.push(element('#shelfDialogRows').innerHTML)}
  for(const outcome of ['failed','unavailable','changed-during-confirm','busy','cancelled']){
    answer={kind:'result',outcome,status:{state:'configured'}};await changeShelf();
    out.errors[outcome]=element('#shelfDialogError').textContent;
  }
  out.during=during;out.focus=log.at(-1);
  console.log(JSON.stringify(out));
})();
"""
    out = run_node(tmp_path, script)
    for html, label in zip(out["states"], ("利用できます", "まだ設定されていません", "識別マーカーを確認できません", "Shelf の設定を確認できません")):
        assert f"<dt>状態</dt><dd>{label}</dd>" in html
    for html, text in zip(out["matches"], ("一致しています", "一致していません。変更してください", "まだ確認できません")):
        assert f">{text}</dd>" in html
    assert out["errors"] == {
        "failed": "Shelf を変更できませんでした。",
        "unavailable": "Shelf を変更できませんでした。",
        "changed-during-confirm": "Shelf を変更できませんでした。",
        "busy": "Shelf の変更はすでに実行中です。",
        "cancelled": "",
    }
    assert out["during"] == {"busy": True, "disabled": True}
    assert out["focus"] == "focus #shelfClose"
    # While a change runs, neither the close button nor Esc closes the dialog.
    assert "if(!shelfBusy)closeShelfDialog()" in INDEX_HTML
    assert "'cancel',event=>{if(shelfBusy)event.preventDefault()}" in INDEX_HTML


# ---------- REV-59 ----------

@needs_node
def test_rev_59_link_opens_the_quotation_asks_before_leaving_and_reports_a_missing_one(tmp_path: Path) -> None:
    script = STUB_PAGE + """
const id='123e4567-e89b-42d3-a456-426614174000';
const calls=[],notices=[];
let answer={pageId:'page-1'},dirty=false;
const location={hash:'',pathname:'/'};
const history={replaceState(){location.hash=''}};
window.confirm=text=>{log.push('confirm '+text);return false};
async function api(url){calls.push(url);if(answer instanceof Error)throw answer;return answer}
function hasDirtyReview(){return dirty}
function showNotice(kind,summary){notices.push([kind,summary])}
function friendlyError(){return{summary:'other'}}
async function openPage(pageId,annotationId){if(!confirmLeaveReview())return;calls.push('open '+pageId+' '+annotationId)}
""" + page_functions("confirmLeaveReview", "openLinkedAnnotation") + """
const run=async()=>{calls.length=0;notices.length=0;log.length=0;location.hash='#annotation='+id;await openLinkedAnnotation();
  return{calls:[...calls],notices:[...notices],log:[...log],hash:location.hash}};
(async()=>{
  const found=await run();
  dirty=true;const kept=await run();dirty=false;
  answer=Object.assign(new Error('not found'),{status:404});const missing=await run();
  console.log(JSON.stringify({found,kept,missing}));
})();
"""
    result = run_node(tmp_path, script)
    lookup = "/api/annotations/123e4567-e89b-42d3-a456-426614174000/page"
    assert result["found"]["calls"] == [lookup, "open page-1 123e4567-e89b-42d3-a456-426614174000"]
    assert result["found"]["hash"] == ""
    assert result["kept"]["calls"] == [lookup] and result["kept"]["log"][0].startswith("confirm 保存していない変更")
    kind, summary = result["missing"]["notices"][0]
    assert kind == "error" and "見つかりません" in summary
    # The real screen function asks before it leaves unsaved input.
    assert page_functions("openPage").split("{", 1)[1].startswith("if(!confirmLeaveReview())return;")
