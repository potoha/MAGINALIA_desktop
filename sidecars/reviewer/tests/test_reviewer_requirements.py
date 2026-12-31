# 仕様: REV-01, REV-02, REV-04, REV-05, REV-06, REV-07, REV-08, REV-09, REV-10, REV-11, REV-12, REV-13, REV-14, REV-17, REV-18
"""Acceptance criteria of specs/reviewer.md (REV-01..18) that the feature tests did not check.

Screen behaviour is checked by running the page's own JavaScript functions in node against a stub page.
"""
from __future__ import annotations

import json
import re
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from marginalia_reviewer.app import create_app
from marginalia_reviewer.candidates import ocr_columns
from marginalia_reviewer.columns import detect_columns
from marginalia_reviewer.combine import book_key, find_combine_candidates, parse_page_number
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML

from test_columns import r, two_column_horizontal
from test_combine import annotation_ids, cap, import_bundle, make_client, merged_row, row, three_pages
from test_rotate import image_file, rotate, setup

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
