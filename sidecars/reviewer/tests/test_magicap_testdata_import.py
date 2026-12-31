# 仕様: REV-53, REV-54, REV-55, REV-56
"""Import the fictional newest-format test data (magicap_testdata.py) through the real HTTP API.

Covers multi-book v3.1 Bundles, a multi-page v3 package and a schema-1 package end to end:
import -> review -> approve -> /api/search, with a temporary workspace and no network.
"""

from __future__ import annotations

import dataclasses
import json
import sqlite3
import subprocess
import sys
import zipfile
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from magicap_testdata import (
    BUNDLE_BOOKS,
    ISBN_BUNDLE_BOOK,
    ISBN_LEGACY,
    ISBN_SINGLE,
    SAME_BOOK_TWICE,
    SINGLE_BOOK,
    BookSpec,
    build_all,
    build_bundle,
    build_v3_package,
    isbn13_with_check,
    package_id,
)
from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.importer import _valid_isbn13

# magicap_testdata puts sidecars/contracts/test_tools on sys.path, so import it first.
from build_magicap_bundle_fixtures import Member, _archive, _zip_bytes, package_record

DATA = build_all()


class Api:
    def __init__(self, workspace: Path) -> None:
        self.settings = Settings(workspace=workspace)
        self.client = TestClient(create_app(self.settings), base_url="http://127.0.0.1")
        self.headers = {"X-CSRF-Token": self.client.get("/api/session").json()["csrfToken"]}

    def upload(self, name: str, data: bytes):  # type: ignore[no-untyped-def]
        return self.client.post("/api/import", headers=self.headers, files={"bundle": (name, BytesIO(data), "application/zip")})

    def rows(self, sql: str, *args: object) -> list[sqlite3.Row]:
        db = sqlite3.connect(self.settings.database_path)
        db.row_factory = sqlite3.Row
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def counts(self) -> tuple[int, int, int, int]:
        return tuple(  # type: ignore[return-value]
            self.rows(f"SELECT COUNT(*) AS n FROM {table}")[0]["n"] for table in ("imports", "books", "pages", "annotations")
        )

    def staged_dirs(self) -> list[str]:
        root = self.settings.imports_path
        return sorted(item.name for item in root.iterdir()) if root.exists() else []

    def approve_all(self, labels: dict[str, str] | None = None) -> None:
        """Review-and-approve every capture, optionally overriding the page label per capture ID."""
        for row in self.rows("SELECT * FROM annotations ORDER BY created_at, rowid"):
            label = (labels or {}).get(row["source_capture_id"], row["page_label"])
            response = self.client.put(f"/api/annotations/{row['id']}", headers=self.headers, json={
                "quote": row["highlight_quote"], "contextBefore": "", "contextAfter": "",
                "pageLabel": label, "chapterLabel": "", "comment": row["comment"],
            })
            assert response.status_code == 200, response.text
            assert self.client.post(f"/api/captures/{row['id']}/approve", headers=self.headers).status_code == 200

    def approved(self) -> dict[str, dict[str, Any]]:
        body = self.client.get("/api/search", params={"status": "APPROVED", "limit": 100}).json()
        assert body["total"] == len(body["results"])
        return {item["captureId"]: item for item in body["results"]}


@pytest.fixture
def api(tmp_path: Path) -> Api:
    return Api(tmp_path / "workspace")


def spec_quotes(spec: BookSpec) -> dict[str, str]:
    return {quote.capture_id: quote.quote for quote in spec.quotes}


def test_generated_isbns_have_correct_check_digits() -> None:
    assert isbn13_with_check("978400000000") == "9784000000000"  # worked example: 50 % 10 == 0
    for isbn in (ISBN_SINGLE, ISBN_BUNDLE_BOOK, ISBN_LEGACY):
        assert _valid_isbn13(isbn) and isbn.startswith("9784000")
    assert len({ISBN_SINGLE, ISBN_BUNDLE_BOOK, ISBN_LEGACY}) == 3


def test_single_v3_with_range_pages_imports_reviews_and_searches(api: Api) -> None:
    response = api.upload(DATA["single_v3"].filename, DATA["single_v3"].data)
    assert response.status_code == 201 and set(response.json()) == {"importId"}
    assert api.counts() == (1, 1, 3, 4)  # 3 page images, 4 quotes (two share a page)
    book = api.rows("SELECT * FROM books")[0]
    assert (book["isbn13"], book["title"], book["title_source"]) == (ISBN_SINGLE, "架空の読書録 第一巻", "manifest")
    assert json.loads(book["authors_json"]) == ["架空 太郎", "試験 花子"]

    api.approve_all({"single-q1": "12–13", "single-q3": "110ｰ112"})  # en dash; U+FF70 halfwidth prolonged-sound mark
    found = api.approved()
    assert set(found) == set(spec_quotes(SINGLE_BOOK))
    for capture_id, quote in spec_quotes(SINGLE_BOOK).items():
        item = found[capture_id]
        assert item["quote"] == quote
        assert item["packageId"] == SINGLE_BOOK.pid
        assert (item["sourceKind"], item["getDate"], item["isbn13"]) == ("book", "202611151030", ISBN_SINGLE)
        assert (item["title"], item["authors"]) == ("架空の読書録 第一巻", ["架空 太郎", "試験 花子"])
        assert (item["publisher"], item["year"]) == ("テスト出版", 2020)
        assert "provenanceDerived" not in item
    # Ranges reach the Desktop bridge as their start page, with the original label kept alongside.
    assert (found["single-q1"]["pageLabel"], found["single-q1"]["pageLabelDisplay"]) == ("12", "12–13")
    assert (found["single-q1"]["pageStart"], found["single-q1"]["pageEnd"]) == (12, 13)
    assert (found["single-q3"]["pageLabel"], found["single-q3"]["pageLabelDisplay"]) == ("110", "110ｰ112")
    assert (found["single-q3"]["pageStart"], found["single-q3"]["pageEnd"]) == (110, 112)
    assert found["single-q2"]["pageLabel"] == "12" and "pageLabelDisplay" not in found["single-q2"]
    assert found["single-q4"]["pageLabel"] == "200"
    assert len({item["pageId"] for item in found.values()}) == 3


def test_four_book_bundle_keeps_every_book_page_and_quote_apart(api: Api) -> None:
    bundle = DATA["bundle_v31"]
    response = api.upload(bundle.filename, bundle.data)
    assert response.status_code == 201
    body = response.json()
    assert body["bookCount"] == 4 and len(set(body["importIds"])) == 4 and body["importId"] == body["importIds"][0]
    assert api.counts() == (4, 4, 8, 10)
    assert len(api.staged_dirs()) == 4  # one extracted tree per child, no stage leftovers

    for spec in BUNDLE_BOOKS:
        imported = api.rows(
            "SELECT books.*, imports.source_name AS source_name FROM books JOIN imports ON imports.id=books.import_id "
            "WHERE imports.package_id=?", spec.pid,
        )
        assert len(imported) == 1, spec.key
        assert (imported[0]["isbn13"], imported[0]["title"]) == (spec.isbn13, spec.title)
        assert imported[0]["source_name"].startswith(f"{bundle.filename}::packages/package-")
        captures = api.rows(
            "SELECT annotations.source_capture_id AS cid, annotations.source_book_id AS bid FROM annotations "
            "JOIN pages ON pages.id=annotations.page_id WHERE pages.book_id=?", imported[0]["id"],
        )
        assert {row["cid"] for row in captures} == set(spec_quotes(spec))
        assert {row["bid"] for row in captures} == {spec.capture_book_id}  # opaque Capture bookId, verbatim
        assert api.rows("SELECT COUNT(*) AS n FROM pages WHERE book_id=?", imported[0]["id"])[0]["n"] == len(spec.pages)

    api.approve_all()
    found = api.approved()
    assert len(found) == 10
    for spec in BUNDLE_BOOKS:
        for capture_id, quote in spec_quotes(spec).items():
            item = found[capture_id]
            assert item["quote"] == quote and item["packageId"] == spec.pid
            assert item["sourceKind"] == spec.source["kind"] and item["getDate"] == spec.get_date
            assert item["title"] == spec.title and item["isbn13"] == spec.isbn13
            assert item["authors"] == spec.source.get("authors", []) or "authors" not in item
            for key in ("url", "publisher", "circleName", "eventName", "year"):
                assert item.get(key) == spec.source.get(key), (spec.key, key)
            declared = [page for page in spec.pages] if spec.handwritten_files else list(spec.pages)[:1] if spec.canonical_first_page else []
            assert [file["path"] for file in item.get("sourceFiles", [])] == [f"images/{page}.jpg" for page in declared]
    assert {item["sourceKind"] for item in found.values()} == {"book", "Handwritten", "selfpublish", "bookwithoutisbn"}
    assert sum(1 for item in found.values() if item["isbn13"] is None) == 7  # only the printed book has an ISBN


def test_same_book_acquired_twice_stays_two_separate_books(api: Api) -> None:
    bundle = DATA["bundle_same_book_two_dates"]
    assert api.upload(bundle.filename, bundle.data).status_code == 201
    assert api.counts() == (2, 2, 2, 2)
    api.approve_all()
    found = api.approved()
    assert {item["isbn13"] for item in found.values()} == {ISBN_BUNDLE_BOOK}
    assert {item["getDate"] for item in found.values()} == {"202611170900", "202612010900"}
    assert len({item["packageId"] for item in found.values()}) == 2


def test_schema1_package_is_imported_with_derived_provenance_for_comparison(api: Api) -> None:
    legacy = DATA["legacy_v1"]
    assert api.upload(legacy.filename, legacy.data).status_code == 201
    assert api.counts() == (1, 1, 1, 2)
    assert api.rows("SELECT package_id FROM imports")[0]["package_id"] == package_id(31)
    # v1 carries no quote: the reviewer types it in, then approves.
    for index, row in enumerate(api.rows("SELECT * FROM annotations ORDER BY created_at")):
        assert row["highlight_quote"] == ""
        api.client.put(f"/api/annotations/{row['id']}", headers=api.headers, json={
            "quote": f"旧形式で後から入力した引用{index}", "contextBefore": "", "contextAfter": "",
            "pageLabel": row["page_label"], "chapterLabel": "", "comment": row["comment"],
        })
        assert api.client.post(f"/api/captures/{row['id']}/approve", headers=api.headers).status_code == 200
    found = api.approved()
    assert len(found) == 2
    for item in found.values():
        assert item["provenanceDerived"] is True and item["sourceKind"] == "book"
        assert len(item["getDate"]) == 12 and item["getDate"].isdigit()
        assert (item["isbn13"], item["title"], item["authors"]) == (ISBN_LEGACY, "旧形式の架空本", ["旧 著者"])


def test_replays_and_cross_path_duplicates_are_rejected_without_changes(api: Api) -> None:
    bundle = DATA["bundle_v31"]
    assert api.upload(bundle.filename, bundle.data).status_code == 201
    before, staged = api.counts(), api.staged_dirs()
    replay = api.upload("renamed-copy.magicap", bundle.data)
    assert replay.status_code == 409 and "すでに取り込まれています" in replay.json()["detail"]
    with zipfile.ZipFile(BytesIO(bundle.data)) as archive:  # a child, extracted unchanged and sent on its own
        child = archive.read("packages/package-002.magicap")
    standalone = api.upload("child-alone.magicap", child)
    assert standalone.status_code == 409 and BUNDLE_BOOKS[1].pid in standalone.json()["detail"]
    assert (api.counts(), api.staged_dirs()) == (before, staged)

    # And the other way round: a Bundle whose child was already imported on its own imports nothing at all.
    other = Api(api.settings.workspace.parent / "second-workspace")
    assert other.upload("single.magicap", DATA["single_v3"].data).status_code == 201
    clash = dataclasses.replace(BUNDLE_BOOKS[0], package_number=SINGLE_BOOK.package_number)
    mixed = build_bundle((BUNDLE_BOOKS[1], clash, BUNDLE_BOOKS[2]))
    response = other.upload("mixed.magicap", mixed)
    assert response.status_code == 409
    assert other.counts() == (1, 1, 3, 4) and len(other.staged_dirs()) == 1


def test_a_broken_last_child_or_truncated_bundle_imports_nothing(api: Api) -> None:
    good = [build_v3_package(spec) for spec in BUNDLE_BOOKS]
    # The last child declares an image width its JPEG does not have, found only after three valid children.
    with zipfile.ZipFile(BytesIO(good[3])) as archive:
        members = []
        for info in archive.infolist():
            data = archive.read(info)
            if info.filename == "captures/noisbn-q2.json":
                record = json.loads(data)
                record["pageImage"]["width"] = 999
                data = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            members.append(Member(info.filename, data))
    good[3] = _zip_bytes(members)
    records = [
        package_record(child, package_id=spec.pid, path=f"packages/package-{index + 1:03d}.magicap",
                       book_id=spec.capture_book_id, get_date=spec.get_date,
                       capture_ids=[quote.capture_id for quote in spec.quotes])
        for index, (child, spec) in enumerate(zip(good, BUNDLE_BOOKS))
    ]
    manifest = {"format": "maginalia-capture-bundle", "version": "3.1", "bundleId": "capbundle:01TESTDATA0000000000000009",
                "createdAt": "2026-11-16T06:00:00Z", "packages": records}
    broken = _archive(manifest, {record["path"]: child for record, child in zip(records, good)})  # type: ignore[index]

    response = api.upload("broken-last-child.magicap", broken)
    assert response.status_code == 400
    assert "何も取り込まれていません" in response.json()["detail"] and "package-004" in response.json()["detail"]
    assert api.counts() == (0, 0, 0, 0) and api.staged_dirs() == []
    assert api.client.get("/api/pages").json() == []

    # A file cut off before any ZIP end record is a 400 with a Japanese summary, not an unhandled server error.
    for cut in (200, 3000):
        cut_off = api.upload("truncated.magicap", DATA["bundle_v31"].data[:cut])
        assert cut_off.status_code == 400 and "何も取り込まれていません" in cut_off.json()["detail"]
    assert api.upload("not-a-zip.magicap", b"not a zip").status_code == 400
    assert api.counts() == (0, 0, 0, 0) and api.staged_dirs() == []

    # The same data, unbroken, still imports afterwards: the failed attempt left no state behind.
    assert api.upload("fine.magicap", DATA["bundle_v31"].data).status_code == 201
    assert api.counts() == (4, 4, 8, 10)


def test_magicap_with_extra_bytes_around_the_zip_is_rejected(api: Api) -> None:
    """REV-56: a cut-off Bundle must not be imported as a single child package (PO decision b)."""
    bundle = DATA["bundle_v31"].data
    single = DATA["single_v3"].data
    broken = {
        "bundle cut by 10 bytes": bundle[:-10],
        "bundle cut to 3/4": bundle[: len(bundle) * 3 // 4],
        "bundle with leading junk": b"JUNK" + bundle,
        "bundle with trailing junk": bundle + b"JUNK",
        "single with leading junk": b"JUNK" + single,
        "single with trailing junk": single + b"JUNK",
        "single cut by 10 bytes": single[:-10],
    }
    for label, data in broken.items():
        response = api.upload("broken.magicap", data)
        assert response.status_code == 400, label
        assert "何も取り込まれていません" in response.json()["detail"], label
        assert api.counts() == (0, 0, 0, 0) and api.staged_dirs() == [], label

    # Well-formed data is unaffected (single v3, Bundle, and the fixtures for older formats).
    assert api.upload("single.magicap", single).status_code == 201
    assert api.upload("bundle.magicap", bundle).status_code == 201
    assert api.upload("legacy.magicap", DATA["legacy_v1"].data).status_code == 201
    assert api.upload("same.magicap", DATA["bundle_same_book_two_dates"].data).status_code == 201


def test_valid_zip_with_comment_containing_pk_is_not_rejected(api: Api) -> None:
    """REV-56: the end-record search must use the full signature, not a bare 'PK'."""
    import io
    import zipfile

    source = zipfile.ZipFile(io.BytesIO(DATA["single_v3"].data))
    for comment in (b"", b"PKWARE comment", b"PK" * 40):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                target.writestr(info.filename, source.read(info))
            target.comment = comment
        for name in ("commented.magicap", "commented.magicap.zip"):
            fresh = api.upload(name, out.getvalue())
            assert fresh.status_code in (201, 409), (name, comment, fresh.text)
            assert "余分なデータ" not in fresh.text, (name, comment)


def test_handoff_testdata_files_still_import(tmp_path: Path) -> None:
    folder = Path(__file__).resolve().parents[3] / "docs" / "handoff" / "testdata"
    files = sorted(folder.glob("*.magicap"))
    if not files:
        pytest.skip("docs/handoff/testdata is not present")
    for file in files:
        fresh = Api(tmp_path / file.stem)
        assert fresh.upload(file.name, file.read_bytes()).status_code == 201, file.name


def test_extra_zip_bytes_check_applies_to_magicap_names_only(api: Api, tmp_path: Path) -> None:
    """REV-56: the legacy Android .zip name is exempt from the extra-bytes check; .magicap.zip is not."""
    from test_reviewer import make_zip

    legacy = tmp_path / "legacy-source.zip"
    make_zip(legacy)
    data = legacy.read_bytes()

    # A legacy .zip with trailing junk still imports (no extra-bytes check is applied to this name).
    accepted = api.upload("legacy-android.zip", data + b"JUNK")
    assert accepted.status_code == 201, accepted.text
    assert api.counts()[0] == 1

    # The same bytes under a .magicap.zip name are rejected by the check, before any import.
    for payload in (data + b"JUNK", b"JUNK" + data):
        rejected = api.upload("legacy-android.magicap.zip", payload)
        assert rejected.status_code == 400, rejected.text
        assert "何も取り込まれていません" in rejected.json()["detail"]
    assert api.counts()[0] == 1


def test_rev_53_generates_the_four_fictional_datasets_and_the_cli_writes_them(tmp_path: Path) -> None:
    assert set(DATA) == {"single_v3", "bundle_v31", "bundle_same_book_two_dates", "legacy_v1"}
    for book in (SINGLE_BOOK, *BUNDLE_BOOKS, *SAME_BOOK_TWICE):
        assert book.isbn13 is None or (book.isbn13.startswith("978400000") and _valid_isbn13(book.isbn13))
        assert book.source.get("url", "https://example.org/").startswith("https://example.org/")
    assert {book.source["kind"] for book in BUNDLE_BOOKS} == {"book", "Handwritten", "selfpublish", "bookwithoutisbn"}
    for book in (SINGLE_BOOK, *BUNDLE_BOOKS):
        assert len(book.pages) > 1 and len(book.quotes) > 1
    for books in ((SINGLE_BOOK,), BUNDLE_BOOKS):
        assert any(len(book.quotes) > len({quote.page for quote in book.quotes}) for book in books)

    with zipfile.ZipFile(BytesIO(DATA["single_v3"].data)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["version"] == 3 and manifest["source"] and manifest["get"]["date"]
        images = [archive.read(name) for name in archive.namelist() if name.endswith(".jpg")]
    assert images and all(data.startswith(b"\xff\xd8") and len(data) < 5_000 for data in images)
    with zipfile.ZipFile(BytesIO(DATA["legacy_v1"].data)) as archive:
        assert json.loads(archive.read("manifest.json"))["version"] == 1

    script = Path(__file__).with_name("magicap_testdata.py")
    result = subprocess.run([sys.executable, str(script), str(tmp_path / "out")], capture_output=True)
    assert result.returncode == 0, result.stderr
    assert sorted(path.name for path in (tmp_path / "out").iterdir()) == sorted(item.filename for item in DATA.values())
