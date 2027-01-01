# 仕様: REV-05, REV-08, REV-09, REV-10, REV-11, REV-12, REV-13, REV-57
from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from marginalia_reviewer.app import create_app
from marginalia_reviewer.combine import (
    find_combine_candidates,
    join_quotes,
    parse_page_number,
    parse_page_range,
)
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML

from test_magicap import capture, make_magicap

EN = "–"


def cap(capture_id: str, page: int | None, *, book: str = "source-book-id", created: str = "2026-08-27T00:00:00.000Z"):
    item = capture(capture_id, page_id=f"page-{capture_id}")
    item["pageNumber"] = page
    item["bookId"] = book
    item["createdAt"] = created
    item["comment"] = ""
    return item


def make_client(tmp_path: Path) -> tuple[TestClient, dict[str, str]]:
    app = create_app(Settings(workspace=tmp_path / "workspace"))
    client = TestClient(app, base_url="http://127.0.0.1")
    return client, {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}


def import_bundle(client: TestClient, headers: dict[str, str], tmp_path: Path, captures: list[dict], name: str = "a", package_id: str | None = None) -> None:
    from test_magicap import PACKAGE_ID, magicap_manifest

    manifest = magicap_manifest(len(captures))
    if package_id:
        manifest["packageId"] = package_id
    bundle = tmp_path / f"{name}.magicap"
    make_magicap(bundle, captures, manifest=manifest)
    with bundle.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")})
    assert response.status_code == 201, response.text


def annotation_ids(client: TestClient) -> dict[str, str]:
    """source capture id -> annotation id (the first-listed capture per page)."""
    result: dict[str, str] = {}
    for page in client.get("/api/pages").json():
        detail = client.get(f"/api/pages/{page['id']}").json()
        for annotation in detail["annotations"]:
            result[annotation["source_capture_id"]] = annotation["id"]
    return result


def set_quote(client: TestClient, headers: dict[str, str], annotation_id: str, quote: str, label: str | None = None) -> None:
    page_id = next(
        p["id"] for p in client.get("/api/pages").json()
        if any(a["id"] == annotation_id for a in client.get(f"/api/pages/{p['id']}").json()["annotations"])
    )
    annotation = next(a for a in client.get(f"/api/pages/{page_id}").json()["annotations"] if a["id"] == annotation_id)
    body = {
        "quote": quote, "contextBefore": annotation["sentence_before"], "contextAfter": annotation["sentence_after"],
        "pageLabel": label if label is not None else annotation["page_label"], "chapterLabel": "", "comment": annotation["comment"],
    }
    assert client.put(f"/api/annotations/{annotation_id}", headers=headers, json=body).status_code == 200


def three_pages(tmp_path: Path):
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c12", 12), cap("c13", 13), cap("c14", 14)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c12"], "吾輩は猫である。名前は")
    set_quote(client, headers, ids["c13"], "まだ無い。どこで生れたか")
    set_quote(client, headers, ids["c14"], "とんと見当がつかぬ。")
    return client, headers, ids


# ---------- pure helpers ----------

def row(row_id: str, label: str, quote: str = "本文", book: str = "isbn:1", **extra):
    return {"id": row_id, "page_id": "p" + row_id, "page_label": label, "quote": quote, "book_key": book, "book_title": "書名", **extra}


def test_parse_page_number_and_range() -> None:
    assert parse_page_number("12") == 12
    assert parse_page_number("１２") == 12  # full-width digits
    for bad in ("", "不明", "xii", "12a", "0", "12–13", None):
        assert parse_page_number(bad) is None
    assert parse_page_range(f"12{EN}13") == (12, 13)
    assert parse_page_range("12-13") == (12, 13)
    assert parse_page_range(f"13{EN}12") is None
    assert parse_page_range("12") is None


@pytest.mark.parametrize("parts,expected", [
    (["吾輩は猫である。", "名前はまだ無い。"], "吾輩は猫である。名前はまだ無い。"),
    (["Hello world.", "Next page."], "Hello world. Next page."),
    (["日本語の終わり", "English start"], "日本語の終わり English start"),
    (["English end.", "日本語"], "English end. 日本語"),
    ([" a ", "", "b"], "a b"),
])
def test_join_quotes(parts: list[str], expected: str) -> None:
    assert join_quotes(parts) == expected


def test_candidates_consecutive_gap_unknown_books_approved_single() -> None:
    rows = [
        row("a", "12"), row("b", "13"), row("c", "14"),          # run of three
        row("d", "20"), row("e", "22"),                          # gap: no group
        row("f", "不明"), row("g", "xii"), row("h", "7"),         # unknown/roman/single
        row("i", "30", book="isbn:2"), row("j", "31", book="isbn:3"),  # different books
        row("k", "40"), row("l", "41", review_state="APPROVED"),  # approved excluded
        row("m", "50"), row("n", "51", merged_into_id="x"),       # already merged excluded
        row("o", "60", book=None), row("p", "61", book=None),     # unknown book skipped
        row("q", "70", quote="  "), row("r", "71"),               # blank quote skipped
    ]
    groups = find_combine_candidates(rows)
    assert [g["pages"] for g in groups] == [[12, 13, 14]]
    assert [i["id"] for i in groups[0]["items"]] == ["a", "b", "c"]
    assert groups[0]["bookTitle"] == "書名"
    assert set(groups[0]["items"][0]) == {"id", "pageLabel", "quote", "pageId"}


def test_candidates_split_runs_and_ambiguous_pages() -> None:
    rows = [row("a", "1"), row("b", "2"), row("c", "4"), row("d", "5"), row("e", "5"), row("f", "6"), row("g", "10"), row("h", "11")]
    groups = find_combine_candidates(rows)
    # page 5 appears twice -> ambiguous, dropped; 6 becomes a single and is skipped.
    assert [g["pages"] for g in groups] == [[1, 2], [10, 11]]


def test_candidates_order_follows_page_then_capture_order() -> None:
    rows = [row("late", "13"), row("early", "12")]
    assert [i["id"] for i in find_combine_candidates(rows)[0]["items"]] == ["early", "late"]


# ---------- API ----------

def test_candidates_endpoint_requires_quotes_and_lists_group(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    groups = client.get("/api/combine-candidates").json()["groups"]
    assert len(groups) == 1 and groups[0]["pages"] == [12, 13, 14]
    assert [i["id"] for i in groups[0]["items"]] == [ids["c12"], ids["c13"], ids["c14"]]
    assert groups[0]["items"][0]["quote"].startswith("吾輩は猫")


def test_candidates_exclude_unknown_pages_and_other_books(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("a", 5), cap("b", 6, book="other"), cap("c", None)])
    ids = annotation_ids(client)
    for key in ids:
        set_quote(client, headers, ids[key], "本文" + key, label=("不明" if key == "c" else None))
    # same ISBN across both (manifest isbn), so book key is the ISBN: pages 5 and 6 are one book.
    groups = client.get("/api/combine-candidates").json()["groups"]
    assert [g["pages"] for g in groups] == [[5, 6]]


def test_combine_result_hides_sources_and_exposes_merged_row(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    response = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"], ids["c14"]]})
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["pageLabel"] == f"12{EN}14" and (body["pageStart"], body["pageEnd"]) == (12, 14)
    assert body["quote"] == "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。"
    page = client.get(f"/api/pages/{body['pageId']}").json()
    visible = {a["id"]: a for a in page["annotations"]}
    assert set(visible) == {body["id"]}  # the first page now shows only the merged row
    merged = visible[body["id"]]
    assert merged["page_label"] == f"12{EN}14" and merged["combined_from"] == [ids["c12"], ids["c13"], ids["c14"]]
    assert merged["highlight_quote"] == body["quote"] and merged["review_state"] == "NEEDS_REVIEW"
    assert merged["selected_region"] is not None
    # Pages whose only capture was merged away leave the queue; the merged page stays.
    assert [p["id"] for p in client.get("/api/pages").json()] == [body["pageId"]]
    # Sources are no longer candidates and never show up in search.
    assert client.get("/api/combine-candidates").json()["groups"] == []
    assert client.get("/api/search", params={"status": "ALL"}).json()["total"] == 1


def test_combine_two_of_three_keeps_comment_and_context(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    for key, comment, before, after in (("c12", "メモ1", "前A", "後A"), ("c13", "メモ2", "前B", "後B")):
        assert client.put(f"/api/annotations/{ids[key]}", headers=headers, json={
            "quote": "Q" + key, "contextBefore": before, "contextAfter": after, "pageLabel": key[1:], "chapterLabel": "", "comment": comment,
        }).status_code == 200
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    merged = next(a for a in client.get(f"/api/pages/{body['pageId']}").json()["annotations"] if a["id"] == body["id"])
    assert merged["comment"] == "メモ1\nメモ2"
    assert (merged["sentence_before"], merged["sentence_after"]) == ("前A", "後B")
    assert merged["highlight_quote"] == "Qc12 Qc13"  # non-CJK neighbours are separated by one space
    assert body["pageLabel"] == f"12{EN}13"
    # c14 is untouched and stays a visible single capture.
    assert any(p["id"] != body["pageId"] for p in client.get("/api/pages").json())


def test_approved_merged_quote_search_output_for_shelf(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.post(f"/api/captures/{body['id']}/approve", headers=headers).status_code == 200
    results = client.get("/api/search").json()["results"]
    assert len(results) == 1
    item = results[0]
    # The Desktop Shelf bridge only accepts /^[1-9][0-9]*$/ as pageLabel, so it receives the start page.
    assert item["annotationId"] == body["id"] and item["captureId"]
    assert item["pageLabel"] == "12"
    assert item["pageLabelDisplay"] == f"12{EN}13" and (item["pageStart"], item["pageEnd"]) == (12, 13)
    assert item["quote"] == body["quote"] and item["reviewState"] == "APPROVED"
    # The approved merged page is APPROVED even though hidden sources are not.
    assert client.get(f"/api/pages/{body['pageId']}").json()["status"] == "APPROVED"
    # Ordinary quotes keep exactly their stored label and gain no range fields.
    plain = client.get("/api/search", params={"status": "ALL", "q": "とんと"}).json()["results"][0]
    assert plain["pageLabel"] == "14" and "pageStart" not in plain and "pageLabelDisplay" not in plain
    # Cannot be un-combined while approved.
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.status_code == 409 and "承認済み" in response.json()["detail"]


def test_uncombine_restores_sources_and_removes_merged_row(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    before_pages = sorted(p["id"] for p in client.get("/api/pages").json())
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"], ids["c14"]]}).json()
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["restored"] == [ids["c12"], ids["c13"], ids["c14"]]
    assert sorted(p["id"] for p in client.get("/api/pages").json()) == before_pages
    assert annotation_ids(client) == ids
    assert len(client.get("/api/combine-candidates").json()["groups"]) == 1  # suggested again
    assert client.post(f"/api/captures/{body['id']}/uncombine", headers=headers).status_code == 404


def test_uncombine_never_approved_row_still_works_after_edit(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    set_quote(client, headers, body["id"], "編集後", label=f"12{EN}13")
    merged = next(a for a in client.get(f"/api/pages/{body['pageId']}").json()["annotations"] if a["id"] == body["id"])
    assert not merged["approved_once"]
    assert client.post(f"/api/captures/{body['id']}/uncombine", headers=headers).status_code == 200


def test_uncombine_refused_for_row_that_was_ever_approved(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.post(f"/api/captures/{body['id']}/approve", headers=headers).status_code == 200
    # Still approved: the existing message applies.
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.status_code == 409 and "Shelf に残っている可能性" in response.json()["detail"]
    set_quote(client, headers, body["id"], "編集後", label=f"12{EN}13")  # editing drops the approval...
    merged = next(a for a in client.get(f"/api/pages/{body['pageId']}").json()["annotations"] if a["id"] == body["id"])
    assert merged["review_state"] == "NEEDS_REVIEW" and merged["approved_once"] == 1  # ...but not the history
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.status_code == 409 and "Shelf に残っている可能性" in response.json()["detail"]
    # Nothing was changed by the refusal.
    still = next(a for a in client.get(f"/api/pages/{body['pageId']}").json()["annotations"] if a["id"] == body["id"])
    assert still["combined_from"] == [ids["c12"], ids["c13"]]
    assert client.post(f"/api/captures/{body['id']}/uncombine", headers=headers).status_code == 409


def approved_then_edited_merged(client: TestClient, headers: dict[str, str], ids: dict[str, str]) -> dict:
    body = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.post(f"/api/captures/{body['id']}/approve", headers=headers).status_code == 200
    set_quote(client, headers, body["id"], "編集後", label=f"12{EN}13")
    return body


def merged_row(client: TestClient, body: dict) -> dict:
    return next(a for a in client.get(f"/api/pages/{body['pageId']}").json()["annotations"] if a["id"] == body["id"])


def assert_still_refused(client: TestClient, headers: dict[str, str], body: dict) -> None:
    assert merged_row(client, body)["approved_once"] == 1
    response = client.post(f"/api/captures/{body['id']}/uncombine", headers=headers)
    assert response.status_code == 409 and "Shelf に残っている可能性" in response.json()["detail"]


def test_approved_once_survives_rotation_reocr_and_trash_restore(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    body = approved_then_edited_merged(client, headers, ids)
    workspace = client.app.state.workspace
    assert_still_refused(client, headers, body)
    # Page rotation.
    assert client.post(f"/api/pages/{body['pageId']}/rotate", headers=headers, json={"degrees": 90}).status_code == 200
    assert_still_refused(client, headers, body)
    # Page re-OCR.
    assert workspace.transition(body["pageId"], {"NEEDS_REVIEW", "PENDING"}, "RUNNING")
    workspace.save_ocr(body["pageId"], [], {"engine": "t"}, {body["id"]: ocr_evidence("新しい")})
    assert_still_refused(client, headers, body)
    # Move to the trash and restore.
    assert client.delete(f"/api/annotations/{body['id']}", headers=headers).status_code == 200
    assert client.post(f"/api/trash/annotation/{body['id']}/restore", headers=headers).status_code == 200
    assert_still_refused(client, headers, body)


def test_migration_keeps_unapproved_combined_row_unlockable_and_is_idempotent(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    pending = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    path = tmp_path / "workspace" / "reviewer.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("ALTER TABLE annotations DROP COLUMN approved_once")
    workspace = client.app.state.workspace
    workspace.initialize()
    workspace.initialize()  # a second start changes nothing
    with sqlite3.connect(path) as db:
        flags = dict(db.execute("SELECT id, approved_once FROM annotations WHERE combined_from_json IS NOT NULL"))
    assert flags == {pending["id"]: 0}
    assert client.post(f"/api/captures/{pending['id']}/uncombine", headers=headers).status_code == 200


def test_migration_twice_keeps_approved_flag(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    approved = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.post(f"/api/captures/{approved['id']}/approve", headers=headers).status_code == 200
    path = tmp_path / "workspace" / "reviewer.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("ALTER TABLE annotations DROP COLUMN approved_once")
    client.app.state.workspace.initialize()
    set_quote(client, headers, approved["id"], "編集後", label=f"12{EN}13")  # approval drops, history stays
    client.app.state.workspace.initialize()
    assert merged_row(client, approved)["approved_once"] == 1


def test_uncombine_rejects_plain_capture(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    response = client.post(f"/api/captures/{ids['c12']}/uncombine", headers=headers)
    assert response.status_code == 409 and "結合された引用ではありません" in response.json()["detail"]


def test_combine_rejections(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)

    def post(selected: list[str]):
        return client.post("/api/captures/combine", headers=headers, json={"ids": selected})

    r = post([ids["c12"]])
    assert r.status_code == 422 and "2件以上" in r.json()["detail"]
    r = post([ids["c12"], ids["c12"]])
    assert r.status_code == 422 and "重複" in r.json()["detail"]
    r = post([ids["c12"], ids["c14"]])  # gap
    assert r.status_code == 422 and "連続" in r.json()["detail"]
    r = post([ids["c13"], ids["c12"]])  # wrong order
    assert r.status_code == 422 and "連続" in r.json()["detail"]
    r = post([ids["c12"], "no-such-id"])
    assert r.status_code == 404 and "見つかりません" in r.json()["detail"]
    assert client.post("/api/captures/combine", json={"ids": [ids["c12"], ids["c13"]]}).status_code == 403  # CSRF
    assert client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]], "x": 1}).status_code == 422
    # Approved sources are refused.
    assert client.post(f"/api/captures/{ids['c13']}/approve", headers=headers).status_code == 200
    r = post([ids["c12"], ids["c13"]])
    assert r.status_code == 409 and "承認済み" in r.json()["detail"]
    # Already merged sources are refused.
    assert post([ids["c12"], ids["c13"]]).status_code == 409
    set_quote(client, headers, ids["c13"], "再編集")  # un-approve c13
    assert post([ids["c12"], ids["c13"]]).status_code == 201
    r = post([ids["c12"], ids["c13"]])
    assert r.status_code == 409 and "すでに結合" in r.json()["detail"]
    assert sqlite3.connect(tmp_path / "workspace" / "reviewer.sqlite3").execute(
        "SELECT COUNT(*) FROM annotations WHERE combined_from_json IS NOT NULL"
    ).fetchone()[0] == 1


def test_combine_rejects_different_books_and_unknown_pages(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("a", 5), cap("b", 6), cap("c", None)], name="one")
    ids = annotation_ids(client)
    for key in ids:
        set_quote(client, headers, ids[key], "本文" + key, label=("不明" if key == "c" else None))
    r = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["b"], ids["c"]]})
    assert r.status_code == 422 and "連続" in r.json()["detail"]
    # A second package with another ISBN is a different book.
    other = tmp_path / "other"
    other.mkdir()
    from test_magicap import magicap_manifest

    manifest = magicap_manifest(1)
    manifest["book"] = {"isbn13": "9784003101018"}
    manifest["packageId"] = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAX"
    bundle = other / "x.magicap"
    make_magicap(bundle, [cap("z", 7)], manifest=manifest)
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    ids = annotation_ids(client)
    set_quote(client, headers, ids["z"], "別の本")
    r = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["b"], ids["z"]]})
    assert r.status_code == 422 and "同じ本" in r.json()["detail"]


def test_combine_rejects_blank_quote(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("a", 5), cap("b", 6)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["a"], "本文あ")
    r = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["a"], ids["b"]]})
    assert r.status_code == 422 and "空" in r.json()["detail"]


def test_old_database_is_migrated(tmp_path: Path) -> None:
    app = create_app(Settings(workspace=tmp_path / "workspace"))
    path = tmp_path / "workspace" / "reviewer.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("DROP INDEX IF EXISTS idx_annotations_merged_into")
        db.execute("ALTER TABLE annotations DROP COLUMN merged_into_id")
        db.execute("ALTER TABLE annotations DROP COLUMN combined_from_json")
    app.state.workspace.initialize()
    with sqlite3.connect(path) as db:
        columns = {r[1] for r in db.execute("PRAGMA table_info(annotations)")}
    assert {"merged_into_id", "combined_from_json"} <= columns


def test_migration_marks_currently_approved_combined_rows(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    approved = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.post(f"/api/captures/{approved['id']}/approve", headers=headers).status_code == 200
    path = tmp_path / "workspace" / "reviewer.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("ALTER TABLE annotations DROP COLUMN approved_once")  # database from before REV-57
    client.app.state.workspace.initialize()
    with sqlite3.connect(path) as db:
        flags = dict(db.execute("SELECT id, approved_once FROM annotations WHERE combined_from_json IS NOT NULL"))
    assert flags[approved["id"]] == 1
    assert client.post(f"/api/captures/{approved['id']}/uncombine", headers=headers).status_code == 409


# ---------- UI ----------

def test_ui_has_combine_strings_and_escapes() -> None:
    for text in (
        "結合候補", "結合する…", "結合する", "キャンセル", "結合を解除", "引用を結合しますか？",
        "/api/combine-candidates", "/api/captures/combine", "/uncombine", "pageLabelDisplay", "context==='combine'",
    ):
        assert text in INDEX_HTML, text
    assert 'id="combineDialog"' in INDEX_HTML and 'aria-labelledby="combineDialogTitle"' in INDEX_HTML
    assert "aria-label=\"${esc((group.bookTitle" in INDEX_HTML  # accessible name on the opener button
    assert "esc(clip(item.quote,40))" in INDEX_HTML and "esc(item.quote)" in INDEX_HTML
    assert "esc(group.bookTitle" in INDEX_HTML


def test_ui_disables_uncombine_for_rows_approved_once() -> None:
    assert "wasApproved=!approved&&!!annotation.approved_once" in INDEX_HTML
    assert "approved||wasApproved||reviewBusy?'disabled':''}>結合を解除" in INDEX_HTML
    assert "一度承認されたため、Shelf に残っている可能性があります。この結合は解除できません。" in INDEX_HTML


# ---------- review-fix regressions ----------

def test_combine_rejects_overlong_quote_and_comment(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("a", 5), cap("b", 6)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["a"], "あ" * 3000)
    set_quote(client, headers, ids["b"], "い" * 3000)
    r = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["a"], ids["b"]]})
    assert r.status_code == 422 and "5000" in r.json()["detail"]
    set_quote(client, headers, ids["a"], "あ")
    set_quote(client, headers, ids["b"], "い")
    for key in ("a", "b"):
        assert client.put(f"/api/annotations/{ids[key]}", headers=headers, json={
            "quote": "x", "contextBefore": "", "contextAfter": "", "pageLabel": "5" if key == "a" else "6",
            "chapterLabel": "", "comment": "メ" * 6000,
        }).status_code == 200
    r = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["a"], ids["b"]]})
    assert r.status_code == 422 and "10000" in r.json()["detail"]
    assert client.get("/api/combine-candidates").json()["groups"]  # nothing was merged


def ocr_evidence(text: str) -> dict:
    return {"regions": [{"id": "r", "left": 0.1, "top": 0.1, "right": 0.3, "bottom": 0.2, "kind": "LINE", "text": text}]}


def blank_source_setup(tmp_path: Path):
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("a", 5), cap("b", 6)])
    ids = annotation_ids(client)
    workspace = client.app.state.workspace
    page_id = next(p["id"] for p in client.get("/api/pages").json() if client.get(f"/api/pages/{p['id']}").json()["annotations"][0]["id"] == ids["a"])
    assert workspace.transition(page_id, {"PENDING"}, "RUNNING")
    workspace.save_ocr(page_id, [], {"engine": "t"}, {ids["a"]: ocr_evidence("OCR本文あ")})
    assert workspace.update_ocr_orientation_override(page_id, "HORIZONTAL")
    set_quote(client, headers, ids["b"], "本文い")
    return client, headers, ids, workspace, page_id


def hidden_candidate_quote(client: TestClient, page_id: str, source_id: str) -> str | None:
    with sqlite3.connect(client.app.state.workspace.database_path) as db:
        raw = db.execute("SELECT capture_ocr_json FROM annotations WHERE id=?", (source_id,)).fetchone()[0]
    return raw


def test_hidden_source_keeps_ocr_evidence_across_page_reocr_and_uncombine(tmp_path: Path) -> None:
    client, headers, ids, workspace, page_id = blank_source_setup(tmp_path)
    resp = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["a"], ids["b"]]})
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert "OCR本文あ" in body["quote"]  # blank saved quote falls back to the OCR candidate
    assert workspace.transition(page_id, {"NEEDS_REVIEW"}, "RUNNING")
    workspace.save_ocr(page_id, [], {"engine": "t"}, {body["id"]: ocr_evidence("新しい")})
    assert "OCR本文あ" in hidden_candidate_quote(client, page_id, ids["a"])  # untouched by re-OCR
    assert client.post(f"/api/captures/{body['id']}/uncombine", headers=headers).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    restored = next(a for a in page["annotations"] if a["id"] == ids["a"])
    assert restored["candidates"]["quote"] == "OCR本文あ"


def test_rotation_clears_ocr_evidence_even_for_hidden_sources(tmp_path: Path) -> None:
    # Pinned behaviour: rotate_page transforms/clears every annotation on the page, merged sources
    # included, because the evidence describes the old orientation. Page OCR must be re-run.
    client, headers, ids, workspace, page_id = blank_source_setup(tmp_path)
    resp = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["a"], ids["b"]]})
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}).status_code == 200
    assert hidden_candidate_quote(client, page_id, ids["a"]) == "{}"
    assert client.get(f"/api/pages/{page_id}").json()["annotations"][0]["id"] == body["id"]


def test_hidden_sources_cannot_be_edited_or_approved(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    assert client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).status_code == 201
    edit = {"quote": "x", "contextBefore": "", "contextAfter": "", "pageLabel": "12", "chapterLabel": "", "comment": ""}
    assert client.put(f"/api/annotations/{ids['c12']}", headers=headers, json=edit).status_code == 404
    assert client.post(f"/api/captures/{ids['c13']}/approve", headers=headers).status_code == 404
    # Hidden sources are unchanged.
    with sqlite3.connect(client.app.state.workspace.database_path) as db:
        assert db.execute("SELECT highlight_quote, review_state FROM annotations WHERE id=?", (ids["c12"],)).fetchone() == ("吾輩は猫である。名前は", "NEEDS_REVIEW")


def test_ui_combine_submits_ids_captured_at_open_and_blocks_close_while_busy() -> None:
    assert "combineIds=group.items.map(item=>item.id)" in INDEX_HTML
    assert "JSON.stringify({ids})" in INDEX_HTML
    assert "dataset.group" not in INDEX_HTML  # never re-read combineGroups at submit
    assert "combineSpent" in INDEX_HTML and "![422].includes(error?.status)" in INDEX_HTML
    assert "addEventListener('cancel',event=>{if(combineBusy)event.preventDefault()})" in INDEX_HTML
    assert "{if(!combineBusy)closeCombineDialog()}" in INDEX_HTML


def test_page_of_annotation_follows_combine_and_trash(tmp_path: Path) -> None:
    """The Desktop opens the Reviewer at one quotation (REV-59)."""
    client, headers, ids = three_pages(tmp_path)
    found = client.get(f"/api/annotations/{ids['c13']}/page")
    assert found.status_code == 200
    page = client.get(f"/api/pages/{found.json()['pageId']}").json()
    assert ids["c13"] in [item["id"] for item in page["annotations"]]

    combined = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).json()
    assert client.get(f"/api/annotations/{combined['id']}/page").json() == {"pageId": combined["pageId"]}
    assert client.get(f"/api/annotations/{ids['c13']}/page").status_code == 404

    deleted = client.request("DELETE", f"/api/annotations/{ids['c14']}", headers=headers, json={"confirmApproved": False})
    assert deleted.status_code == 200
    assert client.get(f"/api/annotations/{ids['c14']}/page").status_code == 404
    assert client.get("/api/annotations/unknown/page").status_code == 404
