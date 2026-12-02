"""Reviewer import of the provisional MAGICAP v3.1 Bundle (atomic, one book per child)."""

from __future__ import annotations

import json
import sqlite3
import sys
import zipfile
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.db import Workspace
from marginalia_reviewer.importer import DuplicateCapturePackageError, ImportLimits, UnsupportedCapturePackageVersion
from marginalia_reviewer.importer_bundle import BundleV31Importer, BundleV31ValidationError, peek_is_bundle_v31

CONTRACTS = Path(__file__).resolve().parents[3] / "sidecars" / "contracts"
sys.path.insert(0, str(CONTRACTS / "test_tools"))

from build_magicap_bundle_fixtures import (  # noqa: E402
    PACKAGE_IDS,
    Member,
    _archive,
    inner_package,
    package_record,
    outer_manifest,
    _zip_bytes,
)

FIXTURES = CONTRACTS / "fixtures"
LIMITS = ImportLimits(512 * 1024 * 1024, 2 * 1024 * 1024 * 1024, 5000)


def retitle(child: bytes, title: str) -> bytes:
    """Give a generated inner package its own user-given source.title (bytes of other members unchanged)."""
    members = []
    with zipfile.ZipFile(BytesIO(child)) as archive:
        for info in archive.infolist():
            data = archive.read(info)
            if info.filename == "manifest.json":
                manifest = json.loads(data)
                manifest["source"]["title"] = title
                data = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            members.append(Member(info.filename, data))
    return _zip_bytes(members)


def child_and_record(index: int, title: str, *, book: str, date: str, capture: str, **record: object) -> tuple[bytes, dict[str, object]]:
    child = retitle(
        inner_package(package_id=PACKAGE_IDS[index], book_id=book, get_date=date, capture_ids=[capture]),
        title,
    )
    kwargs = {"package_id": PACKAGE_IDS[index], "path": f"packages/package-{index + 1:03d}.magicap",
              "book_id": book, "get_date": date, "capture_ids": [capture], **record}
    return child, package_record(child, **kwargs)  # type: ignore[arg-type]


def make_bundle(path: Path, pairs: list[tuple[bytes, dict[str, object]]], *, manifest_edit=None) -> Path:  # type: ignore[no-untyped-def]
    manifest = outer_manifest([record for _, record in pairs])
    if manifest_edit:
        manifest_edit(manifest)
    path.write_bytes(_archive(manifest, {record["path"]: child for child, record in pairs}))  # type: ignore[index]
    return path


def two_books(tmp_path: Path, name: str = "bundle.magicap") -> Path:
    return make_bundle(tmp_path / name, [
        child_and_record(0, "スマホで付けた書名A", book="book-a", date="202610120930", capture="cap-a"),
        child_and_record(1, "スマホで付けた書名B", book="book-b", date="202610120945", capture="cap-b"),
    ])


@pytest.fixture
def service(tmp_path: Path) -> tuple[Workspace, BundleV31Importer, Path]:
    workspace = Workspace(tmp_path / "reviewer.sqlite3")
    workspace.initialize()
    imports = tmp_path / "imports"
    return workspace, BundleV31Importer(workspace, imports, LIMITS), imports


def counts(workspace: Workspace) -> tuple[int, int, int, int]:
    with workspace.connect() as db:
        return tuple(  # type: ignore[return-value]
            db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("imports", "books", "pages", "annotations")
        )


def leftover_dirs(imports: Path) -> list[str]:
    return sorted(item.name for item in imports.iterdir()) if imports.exists() else []


def test_happy_path_two_books_become_separate_books_with_user_titles(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    bundle = two_books(tmp_path)
    assert peek_is_bundle_v31(bundle)
    ids = importer.import_bundle(bundle, bundle.name)
    assert len(ids) == len(set(ids)) == 2
    assert counts(workspace) == (2, 2, 2, 2)
    with workspace.connect() as db:
        titles = [row["title"] for row in db.execute("SELECT title FROM books ORDER BY title")]
        package_ids = {row["package_id"] for row in db.execute("SELECT package_id FROM imports")}
        capture_book_ids = {row["source_book_id"] for row in db.execute("SELECT source_book_id FROM annotations")}
    assert titles == ["スマホで付けた書名A", "スマホで付けた書名B"]
    assert package_ids == set(PACKAGE_IDS[:2])
    assert capture_book_ids == {"book-a", "book-b"}  # opaque Capture bookId preserved exactly
    assert sorted(leftover_dirs(imports)) == sorted(ids)  # staging removed, one dir per child


def test_checked_in_valid_fixture_imports_four_books(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, _ = service
    ids = importer.import_bundle(FIXTURES / "magicap-bundle-v3.1.valid.magicap", "valid.magicap")
    assert len(ids) == 4
    imports, books, _, annotations = counts(workspace)
    assert (imports, books, annotations) == (4, 4, 5)


def test_api_imports_bundle_and_queue_shows_books_separately(tmp_path: Path) -> None:
    app = create_app(Settings(workspace=tmp_path / "workspace"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    bundle = two_books(tmp_path)
    with bundle.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")})
    assert response.status_code == 201
    body = response.json()
    assert body["bookCount"] == 2 and body["importId"] == body["importIds"][0]
    titles = sorted(page["title"] for page in client.get("/api/pages").json())
    assert titles == ["スマホで付けた書名A", "スマホで付けた書名B"]


def test_api_rejection_has_japanese_summary_and_imports_nothing(tmp_path: Path) -> None:
    app = create_app(Settings(workspace=tmp_path / "workspace"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    bad = FIXTURES / "magicap-bundle-v3.1.invalid-outer-hash.magicap"
    with bad.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bad.name, source, "application/zip")})
    assert response.status_code == 400
    assert "何も取り込まれていません" in response.json()["detail"]
    assert client.get("/api/pages").json() == []


def test_duplicate_book_and_date_group_is_rejected(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    bundle = make_bundle(tmp_path / "dup.magicap", [
        child_and_record(0, "A", book="book-a", date="202610120930", capture="cap-a"),
        child_and_record(1, "B", book="book-a", date="202610120930", capture="cap-b"),
    ])
    with pytest.raises(BundleV31ValidationError, match="duplicate exact"):
        importer.import_bundle(bundle, bundle.name)
    assert counts(workspace) == (0, 0, 0, 0)
    assert leftover_dirs(imports) == []


def test_tampered_sha256_is_rejected(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    first = child_and_record(0, "A", book="book-a", date="202610120930", capture="cap-a")
    second = child_and_record(1, "B", book="book-b", date="202610120945", capture="cap-b", sha256="0" * 64)
    bundle = make_bundle(tmp_path / "sha.magicap", [first, second])
    with pytest.raises(BundleV31ValidationError, match="SHA-256 mismatch"):
        importer.import_bundle(bundle, bundle.name)
    assert counts(workspace) == (0, 0, 0, 0)
    assert leftover_dirs(imports) == []


def test_corrupt_second_child_imports_nothing(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    good = child_and_record(0, "A", book="book-a", date="202610120930", capture="cap-a")
    broken = inner_package(package_id=PACKAGE_IDS[1], book_id="book-b", get_date="202610120945",
                           capture_ids=["cap-b"], include_page_image=False)  # references a missing image
    pair = (broken, package_record(broken, package_id=PACKAGE_IDS[1], path="packages/package-002.magicap",
                                   book_id="book-b", get_date="202610120945", capture_ids=["cap-b"]))
    bundle = make_bundle(tmp_path / "corrupt.magicap", [good, pair])
    with pytest.raises(BundleV31ValidationError, match="package-002"):
        importer.import_bundle(bundle, bundle.name)
    assert counts(workspace) == (0, 0, 0, 0)
    assert leftover_dirs(imports) == []  # the already-extracted first child is cleaned up too


def test_database_failure_on_later_child_rolls_back_everything(tmp_path: Path, service, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    original = importer.magicap._persist
    calls = {"n": 0}

    def flaky(*args, **kwargs):  # type: ignore[no-untyped-def]
        calls["n"] += 1
        original(*args, **kwargs)
        if calls["n"] == 2:
            raise sqlite3.OperationalError("simulated failure after second child rows")

    monkeypatch.setattr(importer.magicap, "_persist", flaky)
    bundle = two_books(tmp_path)
    with pytest.raises(sqlite3.OperationalError):
        importer.import_bundle(bundle, bundle.name)
    assert counts(workspace) == (0, 0, 0, 0)
    assert leftover_dirs(imports) == []


def test_replay_of_same_bundle_is_rejected_without_changes(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    bundle = two_books(tmp_path)
    ids = importer.import_bundle(bundle, bundle.name)
    before = counts(workspace)
    with pytest.raises(DuplicateCapturePackageError):
        importer.import_bundle(bundle, "renamed.magicap")
    assert counts(workspace) == before
    assert sorted(leftover_dirs(imports)) == sorted(ids)


def test_one_already_imported_child_rejects_the_whole_bundle(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, _ = service
    importer.import_bundle(two_books(tmp_path, "first.magicap"), "first.magicap")
    other = make_bundle(tmp_path / "other.magicap", [
        child_and_record(1, "B", book="book-b", date="202610120945", capture="cap-b"),  # same packageId as before
        child_and_record(2, "C", book="book-c", date="202610121000", capture="cap-c"),
    ])
    with pytest.raises(DuplicateCapturePackageError):
        importer.import_bundle(other, other.name)
    assert counts(workspace) == (2, 2, 2, 2)


def test_unsupported_bundle_version_and_non_bundle_are_not_routed(tmp_path: Path) -> None:
    standalone = tmp_path / "standalone.magicap"
    standalone.write_bytes(inner_package())
    assert not peek_is_bundle_v31(standalone)
    not_zip = tmp_path / "x.magicap"
    not_zip.write_bytes(b"not a zip")
    assert not peek_is_bundle_v31(not_zip)


def test_unsupported_bundle_version_is_rejected_without_fallback(tmp_path: Path, service) -> None:  # type: ignore[no-untyped-def]
    workspace, importer, imports = service
    bundle = make_bundle(
        tmp_path / "v32.magicap",
        [child_and_record(0, "A", book="book-a", date="202610120930", capture="cap-a")],
        manifest_edit=lambda manifest: manifest.__setitem__("version", "3.2"),
    )
    with pytest.raises(UnsupportedCapturePackageVersion):
        importer.import_bundle(bundle, bundle.name)
    assert counts(workspace) == (0, 0, 0, 0)
