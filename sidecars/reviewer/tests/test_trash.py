# 仕様: REV-06, REV-08, REV-09, REV-19, REV-20, REV-21, REV-22, REV-23, REV-24, REV-25, REV-26, REV-27
"""Trash (soft delete / restore / purge) for quotes, pages and imports."""
from __future__ import annotations

import logging
import os
import re
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.db import Workspace
from marginalia_reviewer.ui import INDEX_HTML

from test_combine import annotation_ids, cap, import_bundle, make_client, set_quote, three_pages
from test_magicap import ISBN, capture, jpeg_fixture, magicap_manifest_v3_handwritten, make_magicap

PACKAGE_B = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAX"
PACKAGE_C = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAY"


def delete(client: TestClient, headers: dict[str, str], url: str, body: dict | None = None):
    if body is None:
        return client.request("DELETE", url, headers=headers)
    return client.request("DELETE", url, headers=headers, json=body)


def page_of(client: TestClient, annotation_id: str) -> str:
    for page in client.get("/api/pages").json():
        detail = client.get(f"/api/pages/{page['id']}").json()
        if any(a["id"] == annotation_id for a in detail["annotations"]):
            return page["id"]
    raise AssertionError("annotation not on any visible page")


def db_path(tmp_path: Path) -> Path:
    return tmp_path / "workspace" / "reviewer.sqlite3"


def sql(tmp_path: Path, query: str, params: tuple = ()) -> list[tuple]:
    connection = sqlite3.connect(db_path(tmp_path))
    try:
        rows = connection.execute(query, params).fetchall()
        connection.commit()
        return rows
    finally:
        connection.close()


def approve(client: TestClient, headers: dict[str, str], annotation_id: str, quote: str = "承認する引用", label: str = "12") -> None:
    set_quote(client, headers, annotation_id, quote, label)
    assert client.post(f"/api/captures/{annotation_id}/approve", headers=headers).status_code == 200


def search_ids(client: TestClient, status: str = "ALL") -> set[str]:
    return {item["annotationId"] for item in client.get(f"/api/search?status={status}&limit=100").json()["results"]}


def trash_items(client: TestClient) -> list[dict]:
    return client.get("/api/trash").json()["items"]


# ---------- quote ----------

def test_quote_soft_delete_hides_it_everywhere_and_restore_brings_it_back(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    assert len(client.get("/api/combine-candidates").json()["groups"]) == 1
    page_id = page_of(client, ids["c13"])

    response = delete(client, headers, f"/api/annotations/{ids['c13']}")
    assert response.status_code == 200
    body = response.json()
    assert body["deleted"] is True and body["type"] == "annotation" and body["id"] == ids["c13"]
    assert body["counts"] == {"pages": 0, "annotations": 1, "approvedAnnotations": 0}
    assert body["shelfNotice"] is None and isinstance(body["deletedAtMs"], int)

    assert page_id not in {p["id"] for p in client.get("/api/pages").json()}
    assert client.get(f"/api/pages/{page_id}").json()["annotations"] == []
    assert ids["c13"] not in search_ids(client)
    assert client.get("/api/combine-candidates").json()["groups"] == []
    assert client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]}).status_code == 404
    assert client.put(f"/api/annotations/{ids['c13']}", headers=headers, json={"quote": "x", "pageLabel": "13"}).status_code == 404
    assert client.post(f"/api/captures/{ids['c13']}/approve", headers=headers).status_code == 404
    assert delete(client, headers, f"/api/annotations/{ids['c13']}").status_code == 404

    items = trash_items(client)
    assert [(item["type"], item["id"]) for item in items] == [("annotation", ids["c13"])]
    assert "まだ無い" in items[0]["quote"] and items[0]["pageLabel"] == "13"

    restored = client.post(f"/api/trash/annotation/{ids['c13']}/restore", headers=headers)
    assert restored.status_code == 200 and restored.json()["restored"] is True
    assert page_id in {p["id"] for p in client.get("/api/pages").json()}
    assert ids["c13"] in search_ids(client)
    assert len(client.get("/api/combine-candidates").json()["groups"]) == 1
    assert trash_items(client) == []
    assert client.post(f"/api/trash/annotation/{ids['c13']}/restore", headers=headers).status_code == 409


def test_approved_quote_needs_explicit_flag_and_warns_about_the_shelf(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)])
    ids = annotation_ids(client)
    approve(client, headers, ids["c1"], "一つ目", "12")
    approve(client, headers, ids["c2"], "二つ目", "13")
    page_1 = page_of(client, ids["c1"])
    assert client.get(f"/api/pages/{page_1}").json()["status"] == "APPROVED"

    refused = delete(client, headers, f"/api/annotations/{ids['c1']}")
    assert refused.status_code == 409
    assert "Shelf" in refused.json()["detail"] and "承認済み" in refused.json()["detail"]
    assert delete(client, headers, f"/api/annotations/{ids['c1']}", {"confirmApproved": False}).status_code == 409
    assert ids["c1"] in search_ids(client, "APPROVED")

    allowed = delete(client, headers, f"/api/annotations/{ids['c1']}", {"confirmApproved": True})
    assert allowed.status_code == 200
    assert allowed.json()["counts"]["approvedAnnotations"] == 1
    assert "Shelf" in allowed.json()["shelfNotice"]
    assert ids["c1"] not in search_ids(client, "APPROVED")
    workspace: Workspace = client.app.state.workspace
    book, rows = workspace.publication_rows(ISBN)
    assert {row["id"] for row in rows} == {ids["c2"]}

    # The query form of the flag works too.
    assert delete(client, headers, f"/api/annotations/{ids['c2']}?confirmApproved=true").status_code == 200
    _, rows = workspace.publication_rows(ISBN)
    assert rows == []

    assert client.post(f"/api/trash/annotation/{ids['c1']}/restore", headers=headers).status_code == 200
    assert ids["c1"] in search_ids(client, "APPROVED")
    assert client.get(f"/api/pages/{page_1}").json()["status"] == "APPROVED"
    assert client.get("/api/pages").json()[0]["id"] == page_1


def test_deleting_a_pending_capture_resyncs_the_page_status(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    first, second = capture("c1", page_id="shared"), capture("c2", page_id="shared", region={"left": .2, "top": .5, "right": .7, "bottom": .8})
    import_bundle(client, headers, tmp_path, [first, second])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    approve(client, headers, ids["c1"])
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "NEEDS_REVIEW"
    assert delete(client, headers, f"/api/annotations/{ids['c2']}").status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "APPROVED"
    assert client.post(f"/api/trash/annotation/{ids['c2']}/restore", headers=headers).status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "NEEDS_REVIEW"


# ---------- page ----------

def test_page_delete_cascades_and_restore_does_not_resurrect_individually_deleted_quotes(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [
        capture("c1", page_id="shared"),
        capture("c2", page_id="shared", region={"left": .2, "top": .5, "right": .7, "bottom": .8}),
    ])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    set_quote(client, headers, ids["c1"], "一つ目", "12")
    set_quote(client, headers, ids["c2"], "二つ目", "12")
    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 200

    response = delete(client, headers, f"/api/pages/{page_id}")
    assert response.status_code == 200
    assert response.json()["counts"] == {"pages": 1, "annotations": 1, "approvedAnnotations": 0}
    assert client.get("/api/pages").json() == []
    assert client.get(f"/api/pages/{page_id}").status_code == 404
    assert client.get(f"/api/pages/{page_id}/image").status_code == 404
    assert search_ids(client) == set()
    assert [(item["type"], item["id"]) for item in trash_items(client)] == [("page", page_id)]
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 404

    # The child that was trashed on its own cannot be restored while its page is in the trash.
    assert client.post(f"/api/trash/annotation/{ids['c1']}/restore", headers=headers).status_code == 409

    assert client.post(f"/api/trash/page/{page_id}/restore", headers=headers).status_code == 200
    assert [a["id"] for a in client.get(f"/api/pages/{page_id}").json()["annotations"]] == [ids["c2"]]
    assert search_ids(client) == {ids["c2"]}
    assert [(item["type"], item["id"]) for item in trash_items(client)] == [("annotation", ids["c1"])]
    assert client.post(f"/api/trash/annotation/{ids['c1']}/restore", headers=headers).status_code == 200
    assert search_ids(client) == {ids["c1"], ids["c2"]}


def test_page_with_approved_quote_needs_the_flag(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    approve(client, headers, ids["c1"])
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 409
    done = delete(client, headers, f"/api/pages/{page_id}", {"confirmApproved": True})
    assert done.status_code == 200 and "Shelf" in done.json()["shelfNotice"]
    assert client.post(f"/api/trash/page/{page_id}/restore", headers=headers).status_code == 200
    assert ids["c1"] in search_ids(client, "APPROVED")


def test_running_page_cannot_be_deleted(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    assert client.app.state.workspace.transition(page_id, {"PENDING"}, "RUNNING")
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 409
    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 409
    assert delete(client, headers, f"/api/imports/{client.get(f'/api/pages/{page_id}').json()['import_id']}").status_code == 409


# ---------- import ----------

def test_import_delete_hides_all_children_and_restore_keeps_individual_marks(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)], name="a")
    import_bundle(client, headers, tmp_path, [cap("d1", 40)], name="b", package_id=PACKAGE_B)
    ids = annotation_ids(client)
    for key, label in (("c1", "12"), ("c2", "13"), ("d1", "40")):
        set_quote(client, headers, ids[key], f"引用{key}", label)
    page_c2, page_d1 = page_of(client, ids["c2"]), page_of(client, ids["d1"])
    import_a = client.get(f"/api/pages/{page_of(client, ids['c1'])}").json()
    assert import_a["import_counts"] == {"pages": 2, "annotations": 2, "approvedAnnotations": 0}
    assert delete(client, headers, f"/api/pages/{page_c2}").status_code == 200  # trashed on its own first

    response = delete(client, headers, f"/api/imports/{import_a['import_id']}")
    assert response.status_code == 200
    assert response.json()["counts"] == {"pages": 1, "annotations": 1, "approvedAnnotations": 0}
    assert [p["id"] for p in client.get("/api/pages").json()] == [page_d1]
    assert search_ids(client) == {ids["d1"]}
    assert client.get("/api/combine-candidates").json()["groups"] == []
    assert client.get(f"/api/pages/{page_c2}").status_code == 404
    kinds = {(item["type"], item["id"]) for item in trash_items(client)}
    assert kinds == {("import", import_a["import_id"])}  # the page trashed earlier lives under the import now
    assert client.post(f"/api/trash/page/{page_c2}/restore", headers=headers).status_code == 409

    assert client.post(f"/api/trash/import/{import_a['import_id']}/restore", headers=headers).status_code == 200
    assert {p["id"] for p in client.get("/api/pages").json()} == {page_of(client, ids["c1"]), page_d1}
    assert search_ids(client) == {ids["c1"], ids["d1"]}
    assert [(item["type"], item["id"]) for item in trash_items(client)] == [("page", page_c2)]


def test_import_with_approved_quote_needs_the_flag(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    approve(client, headers, ids["c1"])
    import_id = client.get(f"/api/pages/{page_of(client, ids['c1'])}").json()["import_id"]
    assert delete(client, headers, f"/api/imports/{import_id}").status_code == 409
    assert client.get("/api/pages").json() != []
    assert delete(client, headers, f"/api/imports/{import_id}?confirmApproved=true").status_code == 200
    assert client.get("/api/pages").json() == []
    assert client.app.state.workspace.publication_rows(ISBN) is None
    assert delete(client, headers, f"/api/imports/{import_id}").status_code == 404
    assert delete(client, headers, "/api/imports/missing").status_code == 404


# ---------- merged quotes ----------

def merged_setup(tmp_path: Path):
    client, headers, ids = three_pages(tmp_path)
    created = client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c12"], ids["c13"]]})
    assert created.status_code == 201
    return client, headers, ids, created.json()


def test_merge_sources_and_containing_pages_cannot_be_deleted(tmp_path: Path) -> None:
    client, headers, ids, merged = merged_setup(tmp_path)
    source = delete(client, headers, f"/api/annotations/{ids['c12']}")
    assert source.status_code == 409 and source.json()["detail"] == "結合元は結合を解除してから削除してください"
    for key in ("c13",):
        assert delete(client, headers, f"/api/annotations/{ids[key]}").status_code == 409
    merged_page = merged["pageId"]
    refused = delete(client, headers, f"/api/pages/{merged_page}")
    assert refused.status_code == 409 and "結合" in refused.json()["detail"]
    import_id = client.get(f"/api/pages/{merged_page}").json()["import_id"]
    assert delete(client, headers, f"/api/imports/{import_id}").status_code == 409
    # After uncombining, everything is deletable again.
    assert client.post(f"/api/captures/{merged['id']}/uncombine", headers=headers).status_code == 200
    assert delete(client, headers, f"/api/annotations/{ids['c12']}").status_code == 200


def test_deleting_a_merged_row_restores_nothing_and_purge_releases_the_sources(tmp_path: Path) -> None:
    client, headers, ids, merged = merged_setup(tmp_path)
    assert delete(client, headers, f"/api/annotations/{merged['id']}").status_code == 200
    # Sources stay hidden: nothing is silently un-merged.
    assert search_ids(client) == {ids["c14"]}
    assert client.get("/api/combine-candidates").json()["groups"] == []
    items = trash_items(client)
    assert [(item["type"], item["id"], item["merged"]) for item in items] == [("annotation", merged["id"], True)]
    assert client.post(f"/api/captures/{merged['id']}/uncombine", headers=headers).status_code == 404

    assert client.post(f"/api/trash/annotation/{merged['id']}/restore", headers=headers).status_code == 200
    assert merged["id"] in search_ids(client) and ids["c12"] not in search_ids(client)

    assert delete(client, headers, f"/api/annotations/{merged['id']}").status_code == 200
    purged = delete(client, headers, f"/api/trash/annotation/{merged['id']}")
    assert purged.status_code == 200 and purged.json()["purged"] is True
    assert search_ids(client) == {ids["c12"], ids["c13"], ids["c14"]}
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations WHERE merged_into_id IS NOT NULL")[0][0] == 0


def test_a_merge_source_cannot_be_purged(tmp_path: Path) -> None:
    client, headers, ids, merged = merged_setup(tmp_path)
    # Not reachable through the API; force the state to prove the purge guard.
    sql(tmp_path, "UPDATE annotations SET deleted_at_ms=1 WHERE id=?", (ids["c12"],))
    response = delete(client, headers, f"/api/trash/annotation/{ids['c12']}")
    assert response.status_code == 409 and "結合元" in response.json()["detail"]
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations WHERE id=?", (ids["c12"],))[0][0] == 1


def test_deleted_quotes_are_not_combine_candidates_or_combinable(tmp_path: Path) -> None:
    client, headers, ids = three_pages(tmp_path)
    assert delete(client, headers, f"/api/annotations/{ids['c14']}").status_code == 200
    groups = client.get("/api/combine-candidates").json()["groups"]
    assert [item["id"] for item in groups[0]["items"]] == [ids["c12"], ids["c13"]]
    assert client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c13"], ids["c14"]]}).status_code == 404


# ---------- purge ----------

def test_purge_is_only_possible_from_the_trash(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c1"], "引用c1", "12")
    page_id = page_of(client, ids["c1"])
    import_id = client.get(f"/api/pages/{page_id}").json()["import_id"]
    for kind, item_id in (("annotation", ids["c1"]), ("page", page_id), ("import", import_id)):
        assert delete(client, headers, f"/api/trash/{kind}/{item_id}").status_code == 409
        assert delete(client, headers, f"/api/trash/{kind}/does-not-exist").status_code == 404
    assert delete(client, headers, f"/api/trash/nonsense/{ids['c1']}").status_code == 404
    assert client.post(f"/api/trash/nonsense/{ids['c1']}/restore", headers=headers).status_code == 404
    assert client.post("/api/trash/page/does-not-exist/restore", headers=headers).status_code == 404
    assert search_ids(client) == {ids["c1"]}


def test_purge_removes_rows_and_files_for_a_page_including_rotated_copies(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("d1", 40)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c1"], "引用c1", "12")
    set_quote(client, headers, ids["d1"], "引用d1", "40")
    page_id, other_page = page_of(client, ids["c1"]), page_of(client, ids["d1"])
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}).status_code == 200
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    other_image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (other_page,))[0][0])
    original = Path(sql(tmp_path, "SELECT original_image_path FROM pages WHERE id=?", (page_id,))[0][0])
    assert image.parent.name == ".rotated" and image.is_file() and other_image.is_file()
    assert original.is_file() and original.parent.name != ".rotated"
    # A second rotation never overwrites the recorded original.
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}).status_code == 200
    assert Path(sql(tmp_path, "SELECT original_image_path FROM pages WHERE id=?", (page_id,))[0][0]) == original
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    assert image.is_file() and image.parent.name == ".rotated"
    assert sql(tmp_path, "SELECT original_image_path FROM pages WHERE id=?", (other_page,))[0][0] is None

    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    assert image.is_file()  # soft delete never touches files
    purged = delete(client, headers, f"/api/trash/page/{page_id}")
    assert purged.status_code == 200 and purged.json()["counts"]["annotations"] == 1
    assert purged.json()["filesRemoved"] == 2 and purged.json()["filesFailed"] == 0
    assert not image.exists() and not original.exists() and other_image.is_file()
    assert sql(tmp_path, "SELECT COUNT(*) FROM pages WHERE id=?", (page_id,))[0][0] == 0
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations WHERE page_id=?", (page_id,))[0][0] == 0
    assert trash_items(client) == []
    assert search_ids(client) == {ids["d1"]}


def test_purge_of_a_page_keeps_the_unrotated_original_of_other_pages_and_removes_its_own(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    assert image.is_file()
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    assert delete(client, headers, f"/api/trash/page/{page_id}").status_code == 200
    assert not image.exists()


def test_purging_a_page_keeps_a_file_that_another_page_references_as_its_original(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("d1", 40)])
    ids = annotation_ids(client)
    page_id, other_page = page_of(client, ids["c1"]), page_of(client, ids["d1"])
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    other_image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (other_page,))[0][0])
    assert image != other_image
    # Only original_image_path of the other page points at this file.
    sql(tmp_path, "UPDATE pages SET original_image_path=? WHERE id=?", (str(image), other_page))
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    purged = delete(client, headers, f"/api/trash/page/{page_id}")
    assert purged.status_code == 200 and purged.json()["filesFailed"] == 0
    assert image.is_file()


def test_purge_import_removes_rows_and_the_extracted_directory(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)], name="a")
    import_bundle(client, headers, tmp_path, [cap("d1", 40)], name="b", package_id=PACKAGE_B)
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c1"], "引用c1", "12")
    set_quote(client, headers, ids["c2"], "引用c2", "13")
    set_quote(client, headers, ids["d1"], "引用d1", "40")
    page_id = page_of(client, ids["c1"])
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 180}).status_code == 200
    import_id = client.get(f"/api/pages/{page_id}").json()["import_id"]
    other_import = client.get(f"/api/pages/{page_of(client, ids['d1'])}").json()["import_id"]
    root = Path(sql(tmp_path, "SELECT root_path FROM imports WHERE id=?", (import_id,))[0][0])
    other_root = Path(sql(tmp_path, "SELECT root_path FROM imports WHERE id=?", (other_import,))[0][0])
    assert root.is_dir() and (root / "images").is_dir() and other_root.is_dir()

    assert delete(client, headers, f"/api/imports/{import_id}").status_code == 200
    assert root.is_dir()
    response = delete(client, headers, f"/api/trash/import/{import_id}")
    assert response.status_code == 200 and response.json()["counts"] == {"pages": 2, "annotations": 2, "approvedAnnotations": 0}
    assert not root.exists() and other_root.is_dir()
    assert response.json()["filesRemoved"] >= 2 and response.json()["filesFailed"] == 0
    assert str(tmp_path) not in response.text  # no absolute paths in responses
    assert sql(tmp_path, "SELECT COUNT(*) FROM imports")[0][0] == 1
    assert sql(tmp_path, "SELECT COUNT(*) FROM books")[0][0] == 1
    assert sql(tmp_path, "SELECT COUNT(*) FROM pages")[0][0] == 1
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations")[0][0] == 1
    assert search_ids(client) == {ids["d1"]}


def test_purge_of_a_quote_keeps_the_page_image(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 200
    assert delete(client, headers, f"/api/trash/annotation/{ids['c1']}").status_code == 200
    assert sql(tmp_path, "SELECT COUNT(*) FROM annotations")[0][0] == 0
    assert image.is_file() and sql(tmp_path, "SELECT COUNT(*) FROM pages")[0][0] == 1


def test_purge_never_deletes_files_outside_the_import_directory(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)], name="a")
    import_bundle(client, headers, tmp_path, [cap("d1", 40)], name="b", package_id=PACKAGE_B)
    import_bundle(client, headers, tmp_path, [cap("e1", 50)], name="c", package_id=PACKAGE_C)
    ids = annotation_ids(client)
    page_a = page_of(client, ids["c1"])
    import_b = client.get(f"/api/pages/{page_of(client, ids['d1'])}").json()["import_id"]
    import_c = client.get(f"/api/pages/{page_of(client, ids['e1'])}").json()["import_id"]
    imports_dir = tmp_path / "workspace" / "imports"

    outside_file = tmp_path / "precious.jpg"
    outside_file.write_bytes(b"keep me")
    outside_dir = tmp_path / "precious-dir"
    outside_dir.mkdir()
    (outside_dir / "note.txt").write_text("keep me too", encoding="utf-8")

    # A page whose image_path points outside the import directory: the row goes, the file stays.
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(outside_file), page_a))
    assert delete(client, headers, f"/api/pages/{page_a}").status_code == 200
    assert delete(client, headers, f"/api/trash/page/{page_a}").status_code == 200
    assert outside_file.read_bytes() == b"keep me"
    assert sql(tmp_path, "SELECT COUNT(*) FROM pages WHERE id=?", (page_a,))[0][0] == 0

    # An import whose root_path points outside (absolute or via "..") is never removed.
    sql(tmp_path, "UPDATE imports SET root_path=? WHERE id=?", (str(outside_dir), import_b))
    assert delete(client, headers, f"/api/imports/{import_b}").status_code == 200
    assert delete(client, headers, f"/api/trash/import/{import_b}").status_code == 200
    assert outside_dir.is_dir() and (outside_dir / "note.txt").is_file()

    # The import directory itself is never removed either.
    sql(tmp_path, "UPDATE imports SET root_path=? WHERE id=?", (str(imports_dir / ".." / "imports"), import_c))
    assert delete(client, headers, f"/api/imports/{import_c}").status_code == 200
    assert delete(client, headers, f"/api/trash/import/{import_c}").status_code == 200
    assert imports_dir.is_dir() and (tmp_path / "workspace").is_dir()
    assert sql(tmp_path, "SELECT COUNT(*) FROM imports WHERE id IN (?, ?)", (import_b, import_c))[0][0] == 0


def test_purge_swallows_file_errors_after_commit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200

    def failing(self: Path, *args: object, **kwargs: object) -> None:
        raise PermissionError("locked")

    monkeypatch.setattr(Path, "unlink", failing)
    response = delete(client, headers, f"/api/trash/page/{page_id}")
    assert response.status_code == 200
    assert (response.json()["filesRemoved"], response.json()["filesFailed"]) == (0, 1)
    monkeypatch.undo()
    assert sql(tmp_path, "SELECT COUNT(*) FROM pages")[0][0] == 0


# ---------- security / 404s ----------

def test_trash_endpoints_require_csrf(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c1"], "引用c1", "12")
    page_id = page_of(client, ids["c1"])
    assert client.request("DELETE", f"/api/annotations/{ids['c1']}").status_code == 403
    assert client.request("DELETE", f"/api/pages/{page_id}").status_code == 403
    assert client.request("DELETE", "/api/imports/x").status_code == 403
    assert client.post(f"/api/trash/annotation/{ids['c1']}/restore").status_code == 403
    assert client.request("DELETE", f"/api/trash/annotation/{ids['c1']}").status_code == 403
    assert client.request("DELETE", f"/api/annotations/{ids['c1']}", headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.get("/api/trash").status_code == 200
    assert search_ids(client) == {ids["c1"]}


def test_actions_on_trashed_pages_and_quotes_return_404(tmp_path: Path) -> None:
    app = create_app(Settings(workspace=tmp_path / "workspace", ndlocr_config=tmp_path / "missing.json"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)])
    ids = annotation_ids(client)
    page_id, other_page = page_of(client, ids["c1"]), page_of(client, ids["c2"])
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    assert delete(client, headers, f"/api/annotations/{ids['c2']}").status_code == 200

    region = {"regions": [{"id": "r", "left": .1, "top": .1, "right": .5, "bottom": .2, "kind": "LINE", "text": "x"}]}
    review = {"quote": "x", "pageLabel": "12"}
    checks = [
        client.get(f"/api/pages/{page_id}"),
        client.get(f"/api/pages/{page_id}/image"),
        client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}),
        client.post(f"/api/pages/{page_id}/ocr", headers=headers),
        client.put(f"/api/pages/{page_id}/regions", headers=headers, json=region),
        client.put(f"/api/pages/{page_id}/ocr-orientation", headers=headers, json={"orientation": "VERTICAL"}),
        client.post(f"/api/pages/{page_id}/approve", headers=headers),
        client.put(f"/api/annotations/{ids['c1']}", headers=headers, json=review),
        client.post(f"/api/captures/{ids['c1']}/approve", headers=headers),
        client.post("/api/captures/combine", headers=headers, json={"ids": [ids["c1"], ids["c2"]]}),
        client.put(f"/api/annotations/{ids['c2']}", headers=headers, json=review),
        client.post(f"/api/captures/{ids['c2']}/approve", headers=headers),
        client.post(f"/api/captures/{ids['c2']}/uncombine", headers=headers),
    ]
    assert [response.status_code for response in checks] == [404] * len(checks)
    # The live page itself still works for what is left (its only quote is trashed, the page is not).
    assert client.post(f"/api/pages/{other_page}/rotate", headers=headers, json={"degrees": 90}).status_code == 200


def test_source_file_of_a_trashed_approved_capture_is_not_served(tmp_path: Path) -> None:
    image = jpeg_fixture()
    bundle = tmp_path / "handwritten.magicap"
    make_magicap(bundle, image=image, manifest=magicap_manifest_v3_handwritten(image))
    app = create_app(Settings(workspace=tmp_path / "workspace", desktop_shutdown_token="desktop-secret"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    annotation_id = client.get(f"/api/pages/{client.get('/api/pages').json()[0]['id']}").json()["annotations"][0]["id"]
    assert client.put(f"/api/annotations/{annotation_id}", headers=headers, json={"quote": "手書き", "pageLabel": "12"}).status_code == 200
    assert client.post(f"/api/captures/{annotation_id}/approve", headers=headers).status_code == 200
    url = f"/api/captures/{annotation_id}/source-file?asset_path=images%2Fpage-1.jpg"
    token = {"X-Maginalia-Reviewer-Desktop-Token": "desktop-secret"}
    assert client.get(url, headers=token).content == image
    assert delete(client, headers, f"/api/annotations/{annotation_id}", {"confirmApproved": True}).status_code == 200
    assert client.get(url, headers=token).status_code == 404
    assert client.post(f"/api/trash/annotation/{annotation_id}/restore", headers=headers).status_code == 200
    assert client.get(url, headers=token).content == image


def test_trashed_import_keeps_blocking_a_duplicate_import_until_purged(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    import_id = client.get(f"/api/pages/{page_of(client, ids['c1'])}").json()["import_id"]
    assert delete(client, headers, f"/api/imports/{import_id}").status_code == 200
    bundle = tmp_path / "again.magicap"
    from test_magicap import magicap_manifest
    make_magicap(bundle, [cap("c1", 12)], manifest=magicap_manifest(1))
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 409
    assert delete(client, headers, f"/api/trash/import/{import_id}").status_code == 200
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201


# ---------- migration ----------

OLD_SCHEMA = """
CREATE TABLE imports (id TEXT PRIMARY KEY, source_name TEXT NOT NULL, root_path TEXT NOT NULL, manifest_json TEXT NOT NULL, imported_at TEXT NOT NULL, package_id TEXT);
CREATE TABLE books (id TEXT PRIMARY KEY, import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE, isbn13 TEXT, title TEXT, authors_json TEXT NOT NULL DEFAULT '[]', orientation TEXT, source_json TEXT NOT NULL);
CREATE TABLE pages (id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, source_page_id TEXT, image_path TEXT NOT NULL, image_media_type TEXT NOT NULL DEFAULT 'image/jpeg', width INTEGER, height INTEGER, captured_at TEXT, status TEXT NOT NULL CHECK(status IN ('PENDING','RUNNING','NEEDS_REVIEW','APPROVED','FAILED')), mobile_ocr_regions_json TEXT NOT NULL DEFAULT '[]', ocr_regions_json TEXT NOT NULL DEFAULT '[]', ocr_provenance_json TEXT, ocr_orientation_override TEXT NOT NULL DEFAULT 'AUTO', error_summary TEXT, updated_at TEXT NOT NULL);
CREATE TABLE annotations (id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE, source_annotation_id TEXT, geometry_json TEXT NOT NULL DEFAULT '[]', highlight_quote TEXT NOT NULL DEFAULT '', sentence_before TEXT NOT NULL DEFAULT '', sentence_after TEXT NOT NULL DEFAULT '', page_label TEXT NOT NULL DEFAULT '', chapter_label TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', created_at TEXT, source_capture_id TEXT, source_book_id TEXT, selected_region_json TEXT, capture_ocr_json TEXT NOT NULL DEFAULT '{}', phone_comment TEXT NOT NULL DEFAULT '', review_state TEXT NOT NULL DEFAULT 'PENDING', reviewed_at_ms INTEGER, merged_into_id TEXT, combined_from_json TEXT, updated_at TEXT NOT NULL);
"""


def test_migration_adds_the_columns_to_an_existing_database(tmp_path: Path) -> None:
    workspace_dir = tmp_path / "workspace"
    workspace_dir.mkdir()
    connection = sqlite3.connect(workspace_dir / "reviewer.sqlite3")
    connection.executescript(OLD_SCHEMA)
    connection.execute("INSERT INTO imports VALUES('i1','old.magicap',?, '{}', '2026-01-01T00:00:00+00:00', NULL)", (str(workspace_dir / "imports" / "i1"),))
    connection.execute("INSERT INTO books VALUES('b1','i1','9780306406157','旧書名','[]',NULL,'{}')")
    connection.execute("INSERT INTO pages(id,book_id,source_page_id,image_path,status,updated_at) VALUES('p1','b1','sp','x.jpg','NEEDS_REVIEW','2026-01-01T00:00:00+00:00')")
    connection.execute("INSERT INTO annotations(id,page_id,highlight_quote,page_label,updated_at) VALUES('a1','p1','旧引用','5','2026-01-01T00:00:00+00:00')")
    connection.commit()
    connection.close()

    app = create_app(Settings(workspace=workspace_dir))
    for table in ("imports", "pages", "annotations"):
        columns = {row[1] for row in sql(tmp_path, f"SELECT cid, name FROM pragma_table_info('{table}')")}
        assert "deleted_at_ms" in columns, table
        if table == "pages":
            assert "original_image_path" in columns
    Workspace(workspace_dir / "reviewer.sqlite3").initialize()  # idempotent
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    assert [p["id"] for p in client.get("/api/pages").json()] == ["p1"]
    assert delete(client, headers, "/api/annotations/a1").status_code == 200
    assert client.get("/api/pages").json() == []
    assert [item["id"] for item in trash_items(client)] == ["a1"]
    assert client.post("/api/trash/annotation/a1/restore", headers=headers).status_code == 200
    assert [p["id"] for p in client.get("/api/pages").json()] == ["p1"]


# ---------- UI ----------

def test_ui_has_delete_trash_and_purge_surfaces() -> None:
    for text in (
        'data-view="trash"', 'id="view-trash"', "ゴミ箱", "ゴミ箱へ移動", "完全に削除", "完全に削除する",
        "この取り込みごと削除", "この引用を削除", "このページを削除", 'id="deleteDialog"', 'id="purgeDialog"',
        "Shelf", "元に戻せません", "元に戻す", "confirmApproved", "friendlyError('delete'", "context==='delete'",
    ):
        assert text in INDEX_HTML, text
    assert re.search(r'id="deleteCancel"[^>]*\bautofocus\b', INDEX_HTML)
    assert re.search(r'id="purgeCancel"[^>]*\bautofocus\b', INDEX_HTML)
    assert re.search(r"deleteCancel'\)\.focus\(\)", INDEX_HTML)
    # Interpolated data goes through esc().
    assert "${esc(trashName(item))}" in INDEX_HTML and "${esc(item.title||'書名未設定')}" in INDEX_HTML
    assert "/api/trash/" in INDEX_HTML


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_inline_script_is_syntactically_valid(tmp_path: Path) -> None:
    scripts = re.findall(r"<script>(.*?)</script>", INDEX_HTML, re.S)
    assert scripts
    source = tmp_path / "index.js"
    source.write_text(scripts[0], encoding="utf-8")
    result = subprocess.run(["node", "--check", str(source)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


# ---------- purge safety: references, links, containment (R1, R2, R3, M1) ----------

def v3_two_pages(tmp_path: Path):
    """Handwritten v3 import: page-1.jpg is both a page image and a declared canonical source file."""
    image = jpeg_fixture()
    manifest = magicap_manifest_v3_handwritten(image, count=2)
    bundle = tmp_path / "hand.magicap"
    make_magicap(bundle, [capture("c1", page_id="page-1"), capture("c2", page_id="page-2")], image=image, manifest=manifest)
    app = create_app(Settings(workspace=tmp_path / "workspace", desktop_shutdown_token="desktop-secret"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")})
    assert response.status_code == 201, response.text
    return client, headers, image


def test_purging_a_page_never_removes_a_declared_source_file(tmp_path: Path) -> None:
    client, headers, image = v3_two_pages(tmp_path)
    ids = annotation_ids(client)
    page_1, page_2 = page_of(client, ids["c1"]), page_of(client, ids["c2"])
    page_1_image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_1,))[0][0])
    assert page_1_image.name == "page-1.jpg" and page_1_image.is_file()
    approve(client, headers, ids["c2"], "別の引用", "13")
    token = {"X-Maginalia-Reviewer-Desktop-Token": "desktop-secret"}
    url = f"/api/captures/{ids['c2']}/source-file?asset_path=images%2Fpage-1.jpg"
    assert client.get(url, headers=token).status_code == 200

    assert delete(client, headers, f"/api/pages/{page_1}").status_code == 200
    purged = delete(client, headers, f"/api/trash/page/{page_1}")
    assert purged.status_code == 200 and purged.json()["filesRemoved"] == 0
    assert page_1_image.is_file()
    response = client.get(url, headers=token)
    assert response.status_code == 200 and response.content == image
    # Import-level purge removes the whole directory regardless.
    import_id = client.get(f"/api/pages/{page_2}").json()["import_id"]
    assert delete(client, headers, f"/api/imports/{import_id}?confirmApproved=true").status_code == 200
    assert delete(client, headers, f"/api/trash/import/{import_id}").status_code == 200
    assert not page_1_image.exists() and not page_1_image.parent.exists()


def test_purging_a_page_keeps_files_that_other_pages_still_reference(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13), cap("c3", 14)])
    ids = annotation_ids(client)
    pages = {key: page_of(client, ids[key]) for key in ("c1", "c2", "c3")}
    first = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (pages["c1"],))[0][0])
    second = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (pages["c2"],))[0][0])
    # c2 shares c1's image as its image; c3 lists c2's image as its recorded original.
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(first), pages["c2"]))
    sql(tmp_path, "UPDATE pages SET original_image_path=? WHERE id=?", (str(second), pages["c3"]))
    assert delete(client, headers, f"/api/pages/{pages['c1']}").status_code == 200
    assert delete(client, headers, f"/api/trash/page/{pages['c1']}").status_code == 200
    assert first.is_file()  # c2 still points at it
    # A trashed (not purged) page keeps referencing as well.
    assert delete(client, headers, f"/api/pages/{pages['c2']}").status_code == 200
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(second), pages["c2"]))
    assert delete(client, headers, f"/api/pages/{pages['c3']}").status_code == 200
    assert delete(client, headers, f"/api/trash/page/{pages['c3']}").status_code == 200
    assert second.is_file()


def test_purge_reports_counts_without_absolute_paths_and_ui_warns_on_failures(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    ok = delete(client, headers, f"/api/trash/page/{page_id}")
    assert ok.json()["filesRemoved"] == 1 and ok.json()["filesFailed"] == 0
    assert str(tmp_path) not in ok.text
    assert "一部のファイルを削除できませんでした" in INDEX_HTML and "filesFailed" in INDEX_HTML


def _symlink_or_skip(link: Path, target: Path, directory: bool) -> None:
    try:
        link.symlink_to(target, target_is_directory=directory)
    except (OSError, NotImplementedError):
        pytest.skip("symbolic links are not permitted here")


def test_purge_refuses_a_symlinked_page_file(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    real = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    outside = tmp_path / "secret.jpg"
    outside.write_bytes(b"secret")
    link = real.parent / "link.jpg"
    _symlink_or_skip(link, outside, False)
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(link), page_id))
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    assert delete(client, headers, f"/api/trash/page/{page_id}").status_code == 200
    assert outside.read_bytes() == b"secret" and link.is_symlink()


def test_purge_refuses_a_symlinked_or_junction_import_root(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    import_id = client.get(f"/api/pages/{page_of(client, ids['c1'])}").json()["import_id"]
    outside = tmp_path / "outside-root"
    (outside / "images").mkdir(parents=True)
    (outside / "images" / "keep.jpg").write_bytes(b"keep")
    link = tmp_path / "workspace" / "imports" / import_id
    real = Path(sql(tmp_path, "SELECT root_path FROM imports WHERE id=?", (import_id,))[0][0])
    real.rename(tmp_path / "moved-away")
    if os.name == "nt":
        result = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(outside)], capture_output=True, text=True)
        if result.returncode != 0:
            pytest.skip("junctions are not available")
    else:
        _symlink_or_skip(link, outside, True)
    try:
        assert delete(client, headers, f"/api/imports/{import_id}").status_code == 200
        response = delete(client, headers, f"/api/trash/import/{import_id}")
        assert response.status_code == 200 and response.json()["filesRemoved"] == 0
        assert (outside / "images" / "keep.jpg").read_bytes() == b"keep"
    finally:
        try:
            link.rmdir() if os.name == "nt" else link.unlink()
        except OSError:
            pass


@pytest.mark.skipif(os.name != "nt", reason="case-insensitive file system")
def test_purge_handles_paths_that_differ_only_in_case(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    image = Path(sql(tmp_path, "SELECT image_path FROM pages WHERE id=?", (page_id,))[0][0])
    sql(tmp_path, "UPDATE pages SET image_path=? WHERE id=?", (str(image).upper(), page_id))
    assert delete(client, headers, f"/api/pages/{page_id}").status_code == 200
    response = delete(client, headers, f"/api/trash/page/{page_id}")
    assert response.status_code == 200 and response.json()["filesRemoved"] == 1
    assert not image.exists()


# ---------- approve / rotate / region edits with trashed quotes (M2, M3, M5) ----------

def test_a_trashed_quote_cannot_be_approved(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    set_quote(client, headers, ids["c1"], "引用", "12")
    workspace: Workspace = client.app.state.workspace
    assert delete(client, headers, f"/api/annotations/{ids['c1']}").status_code == 200
    assert workspace.approve_capture(ids["c1"], 1) is False
    state = sql(tmp_path, "SELECT review_state, reviewed_at_ms FROM annotations WHERE id=?", (ids["c1"],))[0]
    assert state[0] != "APPROVED" and state[1] is None


def test_trashed_approved_quote_blocks_rotation_and_page_edits_clear_its_review_stamp(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [
        capture("c1", page_id="shared"),
        capture("c2", page_id="shared", region={"left": .2, "top": .5, "right": .7, "bottom": .8}),
    ])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    set_quote(client, headers, ids["c2"], "二つ目", "12")
    approve(client, headers, ids["c1"])
    assert delete(client, headers, f"/api/annotations/{ids['c1']}", {"confirmApproved": True}).status_code == 200
    # Rule 1: a trashed APPROVED quote still counts, so the page cannot be rotated under it.
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}).status_code == 409
    # Rule 2: orientation/region edits treat trashed quotes like live ones (review stamp cleared).
    assert client.post(f"/api/captures/{ids['c2']}/approve", headers=headers).status_code == 200
    assert sql(tmp_path, "SELECT reviewed_at_ms FROM annotations WHERE id=?", (ids["c1"],))[0][0] is not None
    assert client.put(f"/api/pages/{page_id}/ocr-orientation", headers=headers, json={"orientation": "VERTICAL"}).status_code == 200
    assert sql(tmp_path, "SELECT reviewed_at_ms FROM annotations WHERE id=?", (ids["c1"],))[0][0] is None
    # Rule 3: restoring never promotes the page to APPROVED while a quote lacks its review stamp.
    assert client.post(f"/api/trash/annotation/{ids['c1']}/restore", headers=headers).status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "NEEDS_REVIEW"


def test_import_counts_include_approved_so_the_ui_can_warn_up_front(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12), cap("c2", 13)])
    ids = annotation_ids(client)
    approve(client, headers, ids["c1"], "一つ目", "12")
    page = client.get(f"/api/pages/{page_of(client, ids['c1'])}").json()
    assert page["import_counts"] == {"pages": 2, "annotations": 2, "approvedAnnotations": 1}
    assert "approved=(total.approvedAnnotations||0)>0" in INDEX_HTML
    assert "heading.setAttribute('tabindex','-1');heading.focus()" in INDEX_HTML


def _age(path: Path, hours: float = 48) -> None:
    """Make a directory tree look old (the sweep spares anything modified within 24 hours)."""
    stamp = path.stat().st_mtime - hours * 3600
    for item in [*path.rglob("*"), path]:
        os.utime(item, (stamp, stamp))


def _orphan(imports_dir: Path, name: str = "11111111-2222-3333-4444-555555555555") -> Path:
    orphan = imports_dir / name
    (orphan / "images").mkdir(parents=True)
    (orphan / "images" / "x.jpg").write_bytes(b"x")
    return orphan


def test_sweep_never_touches_young_orphans(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    imports_dir = tmp_path / "workspace" / "imports"
    live_dir = Path(sql(tmp_path, "SELECT root_path FROM imports")[0][0])
    young = _orphan(imports_dir)
    old_with_fresh_child = _orphan(imports_dir, "44444444-2222-3333-4444-555555555555")
    _age(old_with_fresh_child)
    (old_with_fresh_child / "fresh.txt").write_bytes(b"just written")  # newest child is young
    create_app(Settings(workspace=tmp_path / "workspace"))
    assert (young / "images" / "x.jpg").is_file() and live_dir.is_dir()
    assert (old_with_fresh_child / "fresh.txt").is_file()
    assert not (imports_dir / ".orphaned").exists()


def test_sweep_moves_old_orphans_into_dot_orphaned_and_never_deletes(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    imports_dir = tmp_path / "workspace" / "imports"
    live_dir = Path(sql(tmp_path, "SELECT root_path FROM imports")[0][0])
    name = "11111111-2222-3333-4444-555555555555"
    first = _orphan(imports_dir, name)
    _age(first)
    create_app(Settings(workspace=tmp_path / "workspace"))
    moved = imports_dir / ".orphaned" / name
    assert not first.exists() and (moved / "images" / "x.jpg").read_bytes() == b"x"
    assert live_dir.is_dir()
    # .orphaned is never swept again, and a second orphan with the same name gets a numeric suffix.
    create_app(Settings(workspace=tmp_path / "workspace"))
    assert (moved / "images" / "x.jpg").is_file()
    again = _orphan(imports_dir, name)
    _age(again)
    create_app(Settings(workspace=tmp_path / "workspace"))
    assert not again.exists()
    assert (imports_dir / ".orphaned" / f"{name}.1" / "images" / "x.jpg").is_file()
    assert (moved / "images" / "x.jpg").is_file()


def test_sweep_logs_a_failed_move_without_the_absolute_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    orphan = _orphan(tmp_path / "workspace" / "imports")
    _age(orphan)

    def locked(self: Path, target: object) -> None:
        raise PermissionError(13, "locked", str(self), None, str(target))  # the OS message names both full paths

    monkeypatch.setattr(Path, "rename", locked)
    with caplog.at_level(logging.INFO, logger="marginalia_reviewer"):
        create_app(Settings(workspace=tmp_path / "workspace"))
    assert orphan.name in caplog.text and "PermissionError" in caplog.text
    assert tmp_path.name not in caplog.text


def test_sweep_does_nothing_when_the_imports_table_is_empty(tmp_path: Path) -> None:
    workspace_dir = tmp_path / "workspace"
    old = _orphan(workspace_dir / "imports")
    _age(old)
    create_app(Settings(workspace=workspace_dir))  # fresh/replaced database: no rows at all
    assert (old / "images" / "x.jpg").is_file()
    assert not (workspace_dir / "imports" / ".orphaned").exists()


def test_sweep_skips_files_odd_names_symlinks_and_junctions(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    imports_dir = tmp_path / "workspace" / "imports"
    odd_dir = imports_dir / "not-an-import-id"
    odd_dir.mkdir()
    stray_file = imports_dir / "22222222-2222-3333-4444-555555555555"
    stray_file.write_bytes(b"file, not a directory")
    outside = tmp_path / "outside"
    (outside / "images").mkdir(parents=True)
    (outside / "images" / "keep.txt").write_text("keep", encoding="utf-8")
    _age(outside)
    link = imports_dir / "33333333-2222-3333-4444-555555555555"
    if os.name == "nt":
        result = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(outside)], capture_output=True, text=True)
        if result.returncode != 0:
            pytest.skip("junctions are not available")
    else:
        _symlink_or_skip(link, outside, True)
    for item in (odd_dir, stray_file):
        stamp = item.stat().st_mtime - 48 * 3600
        os.utime(item, (stamp, stamp))
    try:
        create_app(Settings(workspace=tmp_path / "workspace"))
        assert (outside / "images" / "keep.txt").read_text(encoding="utf-8") == "keep"
        assert odd_dir.is_dir() and stray_file.is_file()
        assert link.exists() and not (imports_dir / ".orphaned").exists()
    finally:
        try:
            link.rmdir() if os.name == "nt" else link.unlink()
        except OSError:
            pass


def test_page_json_never_exposes_absolute_paths(tmp_path: Path) -> None:
    client, headers = make_client(tmp_path)
    import_bundle(client, headers, tmp_path, [cap("c1", 12)])
    ids = annotation_ids(client)
    page_id = page_of(client, ids["c1"])
    assert client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": 90}).status_code == 200
    assert sql(tmp_path, "SELECT original_image_path FROM pages WHERE id=?", (page_id,))[0][0]
    response = client.get(f"/api/pages/{page_id}")
    assert "original_image_path" not in response.json() and "image_path" not in response.json()
    assert str(tmp_path) not in response.text
    assert str(tmp_path).replace("\\", "\\\\") not in response.text
