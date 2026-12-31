# 仕様: REV-40, REV-41
"""Search payload compatibility with the Desktop Shelf reconciliation (schema-1 provenance, page ranges)."""
from __future__ import annotations

import json
import re
from datetime import UTC, timedelta, timezone, tzinfo
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.db import Workspace, _derived_get_date, _manifest_provenance

from test_magicap import (
    ISBN,
    PACKAGE_ID,
    capture,
    importer,
    make_magicap,
    magicap_manifest,
    magicap_manifest_v2,
)

RECONCILIATION_TS = Path(__file__).resolve().parents[3] / "apps" / "desktop" / "src" / "reviewer-shelf-reconciliation.ts"
# Hardcoded copy of GET_DATE in apps/desktop/src/reviewer-shelf-reconciliation.ts (const GET_DATE = ...);
# test_get_date_pattern_matches_desktop asserts it still equals the real source.
GET_DATE_FALLBACK = r"^(?:[0-9]{4}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])(?:[01][0-9]|2[0-3])(?:[0-5][0-9])|oldversionplaceholder)$"


def desktop_get_date_source() -> str | None:
    if not RECONCILIATION_TS.is_file():
        return None
    match = re.search(r"const GET_DATE = /(.+)/u;", RECONCILIATION_TS.read_text(encoding="utf-8"))
    return match.group(1) if match else None


def desktop_get_date() -> re.Pattern[str]:
    return re.compile(desktop_get_date_source() or GET_DATE_FALLBACK)


def approve(workspace: Workspace, page_label: str = "12", quote: str = "引用") -> str:
    annotation = workspace.get_page(str(workspace.list_pages()[0]["id"]))["annotations"][0]  # type: ignore[index]
    annotation_id = str(annotation["id"])
    assert workspace.update_annotation(annotation_id, {
        "highlight_quote": quote, "sentence_before": "", "sentence_after": "",
        "page_label": page_label, "chapter_label": "", "comment": "",
    })
    assert workspace.approve_capture(annotation_id, 1_800_000_000_000)
    return annotation_id


def search_one(workspace: Workspace) -> dict[str, object]:
    results, total = workspace.search_quotes(status="APPROVED")
    assert total == 1
    return results[0]


def import_manifest(tmp_path: Path, manifest: dict[str, object]) -> Workspace:
    workspace, service = importer(tmp_path)
    bundle = tmp_path / "b.magicap"
    make_magicap(bundle, manifest=manifest)
    service.import_magicap(bundle, bundle.name)
    return workspace


def v1_manifest(**changes: object) -> dict[str, object]:
    manifest = magicap_manifest(1) | {"book": {"isbn13": ISBN, "title": "旧書名", "authors": ["旧著者"]}}
    for key, value in changes.items():
        if value is None:
            manifest.pop(key, None)
        else:
            manifest[key] = value
    return manifest


def test_get_date_pattern_matches_desktop() -> None:
    source = desktop_get_date_source()
    assert source is not None, "GET_DATE not found in reviewer-shelf-reconciliation.ts"
    assert source == GET_DATE_FALLBACK


def test_v1_import_derives_book_provenance(tmp_path: Path) -> None:
    # A naive createdAt is read as local time, so the expected day does not depend on the machine zone.
    workspace = import_manifest(tmp_path, v1_manifest(createdAt="2026-08-27T09:00:00"))
    approve(workspace)
    row = search_one(workspace)
    assert row["sourceKind"] == "book"
    assert row["getDate"] == "202608270000"
    assert desktop_get_date().fullmatch(str(row["getDate"]))
    assert row["packageId"] == PACKAGE_ID
    assert row["provenanceDerived"] is True
    assert row["isbn13"] == ISBN


JST = timezone(timedelta(hours=9))
LA = timezone(timedelta(hours=-8))


@pytest.mark.parametrize("created, tz, expected", [
    # Aware timestamps are converted to the (injected) local zone; the time of day is always 0000.
    ("2026-08-27T09:30:15+09:00", JST, "202608270000"),
    ("2026-08-27T23:59:59.999Z", JST, "202608280000"),
    ("2026-08-27T15:00:00Z", JST, "202608280000"),
    ("2026-08-27T14:59:59Z", JST, "202608270000"),
    ("2026-08-27T01:00:00Z", LA, "202608260000"),
    ("2026-08-27T09:30:15+09:00", UTC, "202608270000"),
    # Naive timestamps are read as local time (no conversion).
    ("2026-08-27T23:59:59", JST, "202608270000"),
    ("2026-08-27T01:02:03", LA, "202608270000"),
])
def test_derived_get_date_is_local_day_and_matches_desktop(created: str, tz: tzinfo, expected: str) -> None:
    value = _derived_get_date(created, tz)
    assert value == expected
    assert desktop_get_date().fullmatch(value)


def test_derived_get_date_defaults_to_system_zone_without_error() -> None:
    value = _derived_get_date("2026-08-27T12:00:00Z")
    assert value is not None and value.endswith("0000")
    assert desktop_get_date().fullmatch(value)


@pytest.mark.parametrize("created", [None, "", "legacy timestamp accepted by the v1 reader", 20260827, "2026-13-40T00:00:00Z"])
def test_derived_get_date_rejects_unusable_values(created: object) -> None:
    assert _derived_get_date(created) is None


def test_v1_manifest_without_created_at_has_no_derived_provenance() -> None:
    # The importer requires createdAt for schema 1, so exercise the derivation on the stored JSON directly.
    manifest = v1_manifest(createdAt=None)
    result = _manifest_provenance(json.dumps(manifest))
    assert result["packageId"] == PACKAGE_ID
    for key in ("sourceKind", "getDate", "provenanceDerived"):
        assert key not in result


def test_v1_with_unparseable_created_at_has_no_derived_provenance(tmp_path: Path) -> None:
    workspace = import_manifest(tmp_path, v1_manifest(createdAt="legacy timestamp accepted by the v1 reader"))
    approve(workspace)
    row = search_one(workspace)
    for key in ("sourceKind", "getDate", "provenanceDerived"):
        assert key not in row


def test_v2_explicit_values_are_not_overridden_or_flagged(tmp_path: Path) -> None:
    workspace = import_manifest(tmp_path, magicap_manifest_v2(1))
    approve(workspace)
    row = search_one(workspace)
    assert row["sourceKind"] == "book"
    assert row["getDate"] == "202602011230"
    assert "provenanceDerived" not in row


def test_v3_handwritten_unchanged(tmp_path: Path) -> None:
    from test_magicap import jpeg_fixture, magicap_manifest_v3_handwritten

    image = jpeg_fixture()
    workspace, service = importer(tmp_path)
    bundle = tmp_path / "hw.magicap"
    make_magicap(bundle, image=image, manifest=magicap_manifest_v3_handwritten(image))
    service.import_magicap(bundle, bundle.name)
    approve(workspace)
    row = search_one(workspace)
    assert row["sourceKind"] == "Handwritten"
    assert row["getDate"] == "202603021415"
    assert "provenanceDerived" not in row


@pytest.mark.parametrize("label, start, end", [
    ("110-112", 110, 112),
    ("209–210", 209, 210),
    ("12—14", 12, 14),
    ("12−14", 12, 14),
    ("12‐14", 12, 14),  # U+2010 hyphen
    ("12―14", 12, 14),  # U+2015 horizontal bar
    ("110ｰ112", 110, 112),  # U+FF70 half-width prolonged sound mark (seen in a real import)
    ("110ー112", 110, 112),  # U+30FC prolonged sound mark
    ("12~14", 12, 14),
    ("12〜14", 12, 14),
    ("12～14", 12, 14),
    ("１２－１４", 12, 14),
    ("  12 - 14  ", 12, 14),
    ("5-5", 5, 5),
    ("99998-99999", 99998, 99999),
])
def test_ordinary_range_label_exposes_start_page(tmp_path: Path, label: str, start: int, end: int) -> None:
    workspace = import_manifest(tmp_path, v1_manifest())
    approve(workspace, page_label=label)
    row = search_one(workspace)
    assert row["pageLabel"] == str(start)
    assert row["pageLabelDisplay"] == label  # the label is exposed exactly as stored
    assert row["pageStart"] == start
    assert row["pageEnd"] == end


@pytest.mark.parametrize("label", ["12", "42a", "14-12", "1-2-3", "1ー2ー3", "ーー", "12ー", "abc-def", "1-100000", "100000-100001", "0-5", "xii", "12-"])
def test_other_labels_are_unchanged(tmp_path: Path, label: str) -> None:
    workspace = import_manifest(tmp_path, v1_manifest())
    approve(workspace, page_label=label)
    row = search_one(workspace)
    assert row["pageLabel"] == label
    for key in ("pageLabelDisplay", "pageStart", "pageEnd"):
        assert key not in row


def test_ordinary_single_page_row_gains_no_new_fields(tmp_path: Path) -> None:
    workspace = import_manifest(tmp_path, magicap_manifest_v2(1))
    approve(workspace)
    row = search_one(workspace)
    assert not {"pageLabelDisplay", "pageStart", "pageEnd", "provenanceDerived"} & set(row)


def test_http_search_lists_approved_capture_on_unapproved_page_with_derived_fields(tmp_path: Path) -> None:
    """Search filters on the capture's own state, so an APPROVED capture on a non-APPROVED page is listed."""
    client = TestClient(create_app(Settings(workspace=tmp_path / "workspace")), base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    bundle = tmp_path / "v1.magicap"
    make_magicap(
        bundle,
        [capture("c1"), capture("c2", region={"left": .2, "top": .5, "right": .7, "bottom": .8})],
        manifest=v1_manifest(captureCount=2),
    )
    with bundle.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")})
    assert response.status_code == 201, response.text
    page_id = client.get("/api/pages").json()[0]["id"]
    annotations = client.get(f"/api/pages/{page_id}").json()["annotations"]
    first = next(item for item in annotations if item["source_capture_id"] == "c1")
    body = {"quote": "引用", "contextBefore": "", "contextAfter": "", "pageLabel": "110–112", "chapterLabel": "", "comment": ""}
    assert client.put(f"/api/annotations/{first['id']}", headers=headers, json=body).status_code == 200
    assert client.post(f"/api/captures/{first['id']}/approve", headers=headers).status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] != "APPROVED"
    results = client.get("/api/search").json()["results"]
    assert len(results) == 1
    assert results[0]["sourceKind"] == "book" and results[0]["provenanceDerived"] is True
    assert results[0]["pageLabel"] == "110" and results[0]["pageLabelDisplay"] == "110–112"
