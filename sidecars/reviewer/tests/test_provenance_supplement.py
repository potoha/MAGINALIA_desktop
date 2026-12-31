"""REV-45, REV-46, REV-47: the sidecar keeps a per-import provenance supplement and shows what still needs one."""
from __future__ import annotations

import json
import re
import shutil
import sqlite3
import subprocess
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import marginalia_reviewer.db as db_module
from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML

from test_magicap import capture, make_magicap, magicap_manifest_v2
from test_reviewer_requirements import STUB_PAGE, needs_node, page_functions, run_node
from test_shelf_payload_compat import v1_manifest

JST_DAY = "2026-08-27"


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db_module, "_local_today", lambda: date(2026, 12, 2))


class Client:
    def __init__(self, tmp_path: Path) -> None:
        self.http = TestClient(create_app(Settings(workspace=tmp_path / "workspace")), base_url="http://127.0.0.1")
        self.headers = {"X-CSRF-Token": self.http.get("/api/session").json()["csrfToken"]}
        self.tmp = tmp_path

    def import_bundle(
        self, manifest: dict[str, object], name: str = "b.magicap", captures: tuple[str, ...] = ("c1",)
    ) -> None:
        bundle = self.tmp / name
        make_magicap(bundle, [capture(item) for item in captures], manifest=manifest)
        with bundle.open("rb") as source:
            response = self.http.post(
                "/api/import", headers=self.headers, files={"bundle": (bundle.name, source, "application/zip")}
            )
        assert response.status_code == 201, response.text

    def approve_all(self) -> None:
        for page in self.http.get("/api/pages").json():
            for annotation in self.http.get(f"/api/pages/{page['id']}").json()["annotations"]:
                body = {"quote": "引用", "contextBefore": "", "contextAfter": "", "pageLabel": "12",
                        "chapterLabel": "", "comment": ""}
                assert self.http.put(f"/api/annotations/{annotation['id']}", headers=self.headers, json=body).status_code == 200
                assert self.http.post(f"/api/captures/{annotation['id']}/approve", headers=self.headers).status_code == 200

    def needed(self) -> dict[str, object]:
        return self.http.get("/api/provenance/supplements-needed").json()

    def put(self, import_id: str, **body: object):
        return self.http.put(f"/api/imports/{import_id}/provenance-supplement", headers=self.headers, json=body)

    def search(self) -> list[dict[str, object]]:
        return self.http.get("/api/search").json()["results"]


def v1_client(tmp_path: Path) -> tuple[Client, str]:
    client = Client(tmp_path)
    client.import_bundle(v1_manifest(createdAt="2026-08-27T09:00:00"))
    client.approve_all()
    return client, client.needed()["items"][0]["importId"]  # type: ignore[index]


def test_derived_quote_is_listed_as_needing_a_supplement(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    body = client.needed()
    assert body["neededQuotes"] == 1
    item = body["items"][0]  # type: ignore[index]
    assert item["importId"] == import_id and item["quoteCount"] == 1 and item["supplemented"] is False
    assert item["supplement"] is None and item["title"] == "旧書名"
    assert all("path" not in key.lower() for key in item)


def test_unapproved_or_explicit_provenance_is_not_listed(tmp_path: Path) -> None:
    client = Client(tmp_path)
    client.import_bundle(v1_manifest(createdAt="2026-08-27T09:00:00"))
    assert client.needed() == {"items": [], "neededQuotes": 0}  # derived but nothing approved
    (tmp_path / "v2").mkdir()
    other = Client(tmp_path / "v2")
    other.import_bundle(magicap_manifest_v2(1))
    other.approve_all()
    assert other.needed() == {"items": [], "neededQuotes": 0}


def test_saving_a_supplement_changes_search_and_clears_the_count(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    response = client.put(import_id, sourceKind="selfpublish", acquiredDate="2026-03-04")
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["getDate"] == "202603040000" and saved["sourceKind"] == "selfpublish" and saved["annotationId"]
    row = client.search()[0]
    assert row["sourceKind"] == "selfpublish" and row["getDate"] == "202603040000"
    assert row["provenanceSupplemented"] is True and "provenanceDerived" not in row
    # The original derived values ride along so an interrupted provisional write can be rebuilt.
    assert row["derivedSourceKind"] == "book" and row["derivedGetDate"] == JST_DAY.replace("-", "") + "0000"
    body = client.needed()
    assert body["neededQuotes"] == 0
    assert body["items"][0]["supplemented"] is True  # kept so it can be corrected again (PO decision 1)
    assert body["items"][0]["supplement"] == {"sourceKind": "selfpublish", "getDate": "202603040000"}


def test_a_supplement_can_be_corrected_again(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 200
    assert client.put(import_id, sourceKind="selfpublish", acquiredDate=JST_DAY).status_code == 200
    row = client.search()[0]
    assert row["sourceKind"] == "selfpublish" and row["getDate"] == "202608270000"


def test_supplement_survives_restart(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 200
    again = Client.__new__(Client)
    again.http = TestClient(create_app(Settings(workspace=tmp_path / "workspace")), base_url="http://127.0.0.1")
    assert again.http.get("/api/search").json()["results"][0]["getDate"] == "202603040000"


@pytest.mark.parametrize("body", [
    {"sourceKind": "book", "acquiredDate": "2026-02-30"},      # not a real day
    {"sourceKind": "book", "acquiredDate": "2026-12-03"},      # future
    {"sourceKind": "book", "acquiredDate": "0999-01-01"},      # year out of range
    {"sourceKind": "book", "acquiredDate": "20260304"},        # wrong shape
    {"sourceKind": "book", "acquiredDate": ""},
    {"sourceKind": "book", "acquiredDate": 20260304},
    {"sourceKind": "book"},
    {"sourceKind": "website", "acquiredDate": "2026-03-04"},   # kind not allowed here
    {"sourceKind": "", "acquiredDate": "2026-03-04"},
    {"acquiredDate": "2026-03-04"},
])
def test_invalid_supplement_is_rejected_and_nothing_is_stored(tmp_path: Path, body: dict[str, object]) -> None:
    client, import_id = v1_client(tmp_path)
    response = client.put(import_id, **body)
    assert response.status_code == 422, response.text
    assert re.search(r"[぀-ヿ㐀-鿿]", str(response.json()["detail"]))
    assert client.needed()["neededQuotes"] == 1
    assert client.search()[0]["provenanceDerived"] is True
    assert not {"derivedSourceKind", "derivedGetDate"} & set(client.search()[0])


def test_rev_45_every_quote_of_the_package_carries_the_supplement(tmp_path: Path) -> None:
    client = Client(tmp_path)
    client.import_bundle(v1_manifest(createdAt="2026-08-27T09:00:00", captureCount=3), captures=("c1", "c2", "c3"))
    client.approve_all()
    item = client.needed()["items"][0]  # type: ignore[index]
    assert item["quoteCount"] == 3
    assert client.put(item["importId"], sourceKind="selfpublish", acquiredDate="2026-03-04").status_code == 200
    rows = client.search()
    assert len(rows) == 3
    assert [(row["provenanceSupplemented"], row["sourceKind"], row["getDate"]) for row in rows] == [
        (True, "selfpublish", "202603040000")] * 3


@needs_node
def test_rev_47_screen_counts_lists_opens_the_form_and_drops_the_count_on_save(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    before = client.needed()
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 200
    after = client.needed()
    script = STUB_PAGE + f"""
const responses={json.dumps([before, {"annotationId": "a-1"}, after])};
const calls=[];
async function api(url,options={{}}){{calls.push([options.method||'GET',url,options.body||null]);return responses.shift()}}
function esc(value){{return String(value??'')}}
function notifyDesktopShelfApproval(id){{log.push('notify '+id)}}
function showNotice(){{}}
function friendlyError(){{return{{summary:'error'}}}}
let supplementItems=[],supplementNeeded=0,supplementBusy=false,supplementOpener=null,supplementImportId=null;
""" + page_functions(
        "loadSupplementsNeeded", "supplementDateText", "renderSupplements", "localTodayText",
        "openSupplementDialog", "closeSupplementDialog", "saveSupplement",
    ) + """
const text=()=>({hidden:element('#supplementSection').hidden,title:element('#supplementTitle').textContent,
  count:element('#supplementCount').textContent,list:element('#supplementList').innerHTML});
(async()=>{
  await loadSupplementsNeeded();const shown=text();
  openSupplementDialog(0,null);const opened=element('#supplementDialog').open;
  element('#supplementDate').value='2026-03-04';element('#supplementKind').value='book';
  await saveSupplement();
  console.log(JSON.stringify({shown,opened,saved:text(),open:element('#supplementDialog').open,calls,log}));
})();
"""
    result = run_node(tmp_path, script)
    assert result["shown"]["hidden"] is False
    assert (result["shown"]["title"], result["shown"]["count"]) == ("入手情報の補足が必要", "(1)")
    assert 'data-supplement="0"' in result["shown"]["list"] and "旧書名" in result["shown"]["list"]
    assert result["opened"] is True and result["open"] is False
    method, url, body = result["calls"][1]
    assert (method, url) == ("PUT", f"/api/imports/{import_id}/provenance-supplement")
    assert json.loads(body) == {"sourceKind": "book", "acquiredDate": "2026-03-04"}
    assert result["saved"]["count"] == "" and result["saved"]["title"] != "入手情報の補足が必要"
    assert "notify a-1" in result["log"]


def test_today_is_accepted(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-12-02").status_code == 200


def test_unknown_extra_field_is_rejected(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04", getDate="x").status_code == 422
    assert _supplement_rows(tmp_path) == []


def test_unknown_import_is_404_and_requires_csrf(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put("00000000-0000-0000-0000-000000000000", sourceKind="book", acquiredDate="2026-03-04").status_code == 404
    response = client.http.put(
        f"/api/imports/{import_id}/provenance-supplement", json={"sourceKind": "book", "acquiredDate": "2026-03-04"}
    )
    assert response.status_code == 403


def test_explicit_provenance_import_cannot_be_supplemented(tmp_path: Path) -> None:
    client = Client(tmp_path)
    client.import_bundle(magicap_manifest_v2(1))
    client.approve_all()
    with sqlite3.connect(Settings(workspace=tmp_path / "workspace").database_path) as db:
        import_id = db.execute("SELECT id FROM imports").fetchone()[0]
    response = client.put(import_id, sourceKind="book", acquiredDate="2026-03-04")
    assert response.status_code == 409 and "補足" in response.json()["detail"]
    assert "provenanceSupplemented" not in client.search()[0]
    assert not {"derivedSourceKind", "derivedGetDate"} & set(client.search()[0])


def test_trashed_import_is_not_listed(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.http.delete(f"/api/imports/{import_id}?confirmApproved=true", headers=client.headers).status_code == 200
    assert client.needed() == {"items": [], "neededQuotes": 0}
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 404


def _supplement_rows(tmp_path: Path) -> list[tuple[str, str]]:
    with sqlite3.connect(Settings(workspace=tmp_path / "workspace").database_path) as db:
        return db.execute("SELECT import_id, source_kind FROM import_provenance_supplements").fetchall()


def test_purging_a_trashed_import_cascades_its_supplement_row(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 200
    assert len(_supplement_rows(tmp_path)) == 1
    assert client.http.delete(f"/api/imports/{import_id}?confirmApproved=true", headers=client.headers).status_code == 200
    assert len(_supplement_rows(tmp_path)) == 1  # kept while in the trash
    purged = client.http.delete(f"/api/trash/import/{import_id}", headers=client.headers)
    assert purged.status_code == 200, purged.text
    assert _supplement_rows(tmp_path) == []


def test_supplement_survives_trash_and_restore(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="selfpublish", acquiredDate="2026-03-04").status_code == 200
    assert client.http.delete(f"/api/imports/{import_id}?confirmApproved=true", headers=client.headers).status_code == 200
    restored = client.http.post(f"/api/trash/import/{import_id}/restore", headers=client.headers)
    assert restored.status_code == 200, restored.text
    row = client.search()[0]
    assert row["sourceKind"] == "selfpublish" and row["getDate"] == "202603040000"
    assert row["provenanceSupplemented"] is True


def test_initialize_twice_keeps_the_supplement(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    assert client.put(import_id, sourceKind="book", acquiredDate="2026-03-04").status_code == 200
    workspace = db_module.Workspace(Settings(workspace=tmp_path / "workspace").database_path)
    workspace.initialize()
    workspace.initialize()
    assert _supplement_rows(tmp_path) == [(import_id, "book")]


def test_a_supplement_does_not_leak_to_another_import(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    client.import_bundle(
        v1_manifest(packageId="capkg:01ARZ3NDEKTSV4RRFFQ69G5FAW", createdAt="2026-09-01T09:00:00"), name="second.magicap"
    )
    client.approve_all()
    assert client.needed()["neededQuotes"] == 2
    assert client.put(import_id, sourceKind="selfpublish", acquiredDate="2026-03-04").status_code == 200
    rows = client.search()
    assert sorted(bool(row.get("provenanceSupplemented")) for row in rows) == [False, True]
    untouched = next(row for row in rows if not row.get("provenanceSupplemented"))
    assert untouched["provenanceDerived"] is True and untouched["sourceKind"] == "book"
    assert untouched["getDate"] == "202609010000"
    assert client.needed()["neededQuotes"] == 1


def test_schema_2_search_row_keys_have_no_provenance_marks(tmp_path: Path) -> None:
    client = Client(tmp_path)
    client.import_bundle(magicap_manifest_v2(1))
    client.approve_all()
    row = client.search()[0]
    assert "provenanceDerived" not in row and "provenanceSupplemented" not in row
    assert not {"derivedSourceKind", "derivedGetDate"} & set(row)
    assert {"sourceKind", "getDate", "packageId"} <= set(row)


def test_array_body_is_rejected_with_422(tmp_path: Path) -> None:
    client, import_id = v1_client(tmp_path)
    response = client.http.put(
        f"/api/imports/{import_id}/provenance-supplement", headers=client.headers, json=["book", "2026-03-04"]
    )
    assert response.status_code == 422
    assert client.needed()["neededQuotes"] == 1


def test_ui_shows_the_supplement_surface() -> None:
    for text in (
        'id="supplementSection"', "入手情報の補足が必要", 'id="supplementDialog"',
        'aria-labelledby="supplementDialogTitle"', 'id="supplementKind"', 'id="supplementDate" type="date"',
        "書籍", "自費出版", "/api/provenance/supplements-needed", "/provenance-supplement",
        "notifyDesktopShelfApproval(result.annotationId)", "context==='supplement'",
        'id="supplementLead"', "すべて入力済み",
    ):
        assert text in INDEX_HTML, text
    # Date only: no time input and no free text for the acquisition time.
    dialog = INDEX_HTML[INDEX_HTML.index('id="supplementDialog"'):INDEX_HTML.index('id="titleDialog"')]
    assert 'type="time"' not in dialog and 'type="datetime-local"' not in dialog


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_inline_script_is_syntactically_valid(tmp_path: Path) -> None:
    script = INDEX_HTML[INDEX_HTML.rindex("<script>") + 8:INDEX_HTML.rindex("</script>")]
    path = tmp_path / "ui.js"
    path.write_text(script, encoding="utf-8")
    result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
