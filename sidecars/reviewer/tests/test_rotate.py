# 仕様: REV-02, REV-03, REV-04, REV-05, REV-06, REV-07
from __future__ import annotations

import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.rotate import normalize_degrees, rotate_geometry
from marginalia_reviewer.ui import INDEX_HTML

from test_magicap import capture, make_magicap

REGION = {"left": 0.1, "top": 0.2, "right": 0.8, "bottom": 0.4}


def marked_jpeg() -> bytes:
    """100x200 white page with a red block in the top-left corner."""
    image = Image.new("RGB", (100, 200), "white")
    image.paste((255, 0, 0), (0, 0, 30, 30))
    output = io.BytesIO()
    image.save(output, format="JPEG", quality=100)
    return output.getvalue()


def setup(tmp_path: Path) -> tuple[TestClient, dict[str, str], str, Path]:
    bundle = tmp_path / "book.magicap"
    make_magicap(bundle, [capture("capture-1", region=REGION)], image=marked_jpeg())
    app = create_app(Settings(workspace=tmp_path / "workspace"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        response = client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")})
        assert response.status_code == 201
    page_id = client.get("/api/pages").json()[0]["id"]
    return client, headers, page_id, tmp_path / "workspace"


def seed_ocr(client: TestClient, page_id: str) -> None:
    workspace = client.app.state.workspace
    annotation_id = client.get(f"/api/pages/{page_id}").json()["annotations"][0]["id"]
    assert workspace.transition(page_id, {"PENDING"}, "RUNNING")
    regions = [{"id": "ndl:1", "left": 0.1, "top": 0.1, "right": 0.3, "bottom": 0.2, "kind": "LINE", "text": "x"}]
    workspace.save_ocr(page_id, regions, {"engine": "t"}, {annotation_id: {"regions": [], "pixelBounds": {"left": 1}}})


def rotate(client: TestClient, headers: dict[str, str], page_id: str, degrees: int):
    return client.post(f"/api/pages/{page_id}/rotate", headers=headers, json={"degrees": degrees})


def served_image(client: TestClient, page_id: str) -> Image.Image:
    return Image.open(io.BytesIO(client.get(f"/api/pages/{page_id}/image").content)).convert("RGB")


@pytest.mark.parametrize("degrees,size", [(90, (200, 100)), (270, (200, 100)), (-90, (200, 100)), (180, (100, 200))])
def test_dimensions_follow_rotation(tmp_path: Path, degrees: int, size: tuple[int, int]) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    response = rotate(client, headers, page_id, degrees)
    assert response.status_code == 200, response.text
    page = client.get(f"/api/pages/{page_id}").json()
    assert (page["width"], page["height"]) == size
    # ocr.py compares stored width/height with the file; both must agree.
    assert served_image(client, page_id).size == size
    assert client.get(f"/api/pages/{page_id}/image").headers["content-type"].startswith("image/jpeg")


def test_pixels_rotate_clockwise(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, page_id, 90).status_code == 200
    image = served_image(client, page_id)
    # The top-left red block moves to the top-right after a clockwise quarter turn.
    red = image.getpixel((190, 10))
    assert red[0] > 200 and red[1] < 80
    assert min(image.getpixel((10, 10))) > 240


def test_minus_90_is_counter_clockwise(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, page_id, -90).status_code == 200
    red = served_image(client, page_id).getpixel((10, 90))
    assert red[0] > 200 and red[1] < 80  # top-left block moves to bottom-left


@pytest.mark.parametrize("degrees,expected", [
    (90, {"left": 0.6, "top": 0.1, "right": 0.8, "bottom": 0.8}),
    (180, {"left": 0.2, "top": 0.6, "right": 0.9, "bottom": 0.8}),
    (270, {"left": 0.2, "top": 0.2, "right": 0.4, "bottom": 0.9}),
])
def test_selected_region_transform(tmp_path: Path, degrees: int, expected: dict[str, float]) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, page_id, degrees).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    assert page["annotations"][0]["selected_region"] == pytest.approx(expected)


def test_pure_geometry_transform() -> None:
    assert rotate_geometry({"x": 0.1, "y": 0.2, "order": 3}, 90) == pytest.approx({"x": 0.8, "y": 0.1, "order": 3})
    assert rotate_geometry([{"x": 0.1, "y": 0.2}], 180) == pytest.approx([{"x": 0.9, "y": 0.8}])
    assert rotate_geometry({"x": 0.1, "y": 0.2}, 270) == pytest.approx({"x": 0.2, "y": 0.9})
    nested = [{"id": "a", "left": 0.1, "top": 0.2, "right": 0.3, "bottom": 0.4, "text": "t"}]
    assert rotate_geometry(nested, 90)[0] == pytest.approx({"id": "a", "left": 0.6, "top": 0.1, "right": 0.8, "bottom": 0.3, "text": "t"})
    four = nested
    for _ in range(4):
        four = rotate_geometry(four, 90)
    assert four[0] == pytest.approx(nested[0])
    assert rotate_geometry(rotate_geometry(nested, 90), 270)[0] == pytest.approx(nested[0])
    assert normalize_degrees(-90) == 270
    with pytest.raises(ValueError):
        normalize_degrees(45)


def test_four_quarter_turns_restore_page_and_region(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    for _ in range(4):
        assert rotate(client, headers, page_id, 90).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    assert (page["width"], page["height"]) == (100, 200)
    assert page["annotations"][0]["selected_region"] == pytest.approx(REGION)
    assert served_image(client, page_id).size == (100, 200)


def test_stroke_and_mobile_geometry_are_rotated(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    with client.app.state.workspace.connect() as db:
        db.execute("UPDATE annotations SET geometry_json=?", (json.dumps([{"x": 0.1, "y": 0.2, "order": 0}, {"x": 0.5, "y": 0.5, "order": 1}]),))
        db.execute("UPDATE pages SET mobile_ocr_regions_json=?", (json.dumps([{"id": "mobile:p:0", "left": 0.1, "top": 0.2, "right": 0.3, "bottom": 0.4}]),))
    assert rotate(client, headers, page_id, 90).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    assert page["annotations"][0]["geometry"] == pytest.approx([{"x": 0.8, "y": 0.1, "order": 0}, {"x": 0.5, "y": 0.5, "order": 1}])
    assert page["mobile_ocr_regions"][0] == pytest.approx({"id": "mobile:p:0", "left": 0.6, "top": 0.1, "right": 0.8, "bottom": 0.3})


def test_rotation_invalidates_ocr_and_keeps_status_flow_valid(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    seed_ocr(client, page_id)
    before = client.get(f"/api/pages/{page_id}").json()
    assert before["status"] == "NEEDS_REVIEW" and before["ocr_regions"] and before["ocr_provenance"]
    assert before["annotations"][0]["capture_ocr"] is not None
    body = rotate(client, headers, page_id, 90).json()
    assert body["rotated"] is True and body["ocrInvalidated"] is True
    after = client.get(f"/api/pages/{page_id}").json()
    assert after["ocr_regions"] == [] and after["ocr_provenance"] is None
    assert after["annotations"][0]["capture_ocr"] is None
    assert after["status"] == "NEEDS_REVIEW"
    assert client.put(f"/api/pages/{page_id}/regions", headers=headers, json={"regions": []}).status_code == 200


def test_failed_page_returns_to_pending_for_ocr_retry(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    workspace = client.app.state.workspace
    assert workspace.transition(page_id, {"PENDING"}, "RUNNING")
    workspace.fail_ocr(page_id, "boom")
    assert rotate(client, headers, page_id, 180).status_code == 200
    page = client.get(f"/api/pages/{page_id}").json()
    assert page["status"] == "PENDING" and page["error_summary"] is None


def test_approved_and_running_pages_are_rejected_without_changes(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    annotation_id = client.get(f"/api/pages/{page_id}").json()["annotations"][0]["id"]
    review = {"quote": "q", "pageLabel": "1"}
    assert client.put(f"/api/annotations/{annotation_id}", headers=headers, json=review).status_code == 200
    assert client.post(f"/api/captures/{annotation_id}/approve", headers=headers).status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "APPROVED"
    assert rotate(client, headers, page_id, 90).status_code == 409
    page = client.get(f"/api/pages/{page_id}").json()
    assert (page["width"], page["height"]) == (100, 200) and served_image(client, page_id).size == (100, 200)
    assert page["annotations"][0]["selected_region"] == REGION
    with client.app.state.workspace.connect() as db:
        db.execute("UPDATE pages SET status='RUNNING'")
    assert rotate(client, headers, page_id, 90).status_code == 409


@pytest.mark.parametrize("payload", [{"degrees": 45}, {"degrees": 0}, {"degrees": "90"}, {"degrees": 360}, {}, {"degrees": 90, "extra": 1}])
def test_invalid_degrees_are_rejected(tmp_path: Path, payload: dict[str, object]) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    response = client.post(f"/api/pages/{page_id}/rotate", headers=headers, json=payload)
    assert 400 <= response.status_code < 500
    assert client.get(f"/api/pages/{page_id}").json()["width"] == 100


def test_unknown_page_csrf_and_host_are_enforced(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, "missing", 90).status_code == 404
    assert client.post(f"/api/pages/{page_id}/rotate", json={"degrees": 90}).status_code == 403
    assert client.post(f"/api/pages/{page_id}/rotate", headers={**headers, "host": "evil.example"}, json={"degrees": 90}).status_code == 400


def test_only_latest_rotated_copy_is_kept(tmp_path: Path) -> None:
    client, headers, page_id, workspace_dir = setup(tmp_path)
    for _ in range(3):
        assert rotate(client, headers, page_id, 90).status_code == 200
    assert len(list(workspace_dir.rglob(".rotated/*"))) == 1


def test_ui_has_rotate_buttons_and_cache_busting(tmp_path: Path) -> None:
    for text in ('id="rotateLeft"', "左へ回転", 'id="rotateRight"', "右へ回転", "/rotate", "回転しました。必要なら Page OCR をやり直してください", "未保存の入力と OCR 領域の編集は破棄されます。回転しますか？", "ページの状態が変わったため回転できません", "画像を回転できませんでした", "rotateBlocked"):
        assert text in INDEX_HTML
    client = TestClient(create_app(Settings(workspace=tmp_path / "w")), base_url="http://127.0.0.1")
    assert "左へ回転" in client.get("/").text


def image_file(client: TestClient, page_id: str) -> Path:
    with client.app.state.workspace.connect() as db:
        return Path(db.execute("SELECT image_path FROM pages WHERE id=?", (page_id,)).fetchone()[0])


def test_original_named_like_a_rotated_copy_is_never_deleted(tmp_path: Path) -> None:
    bundle = tmp_path / "book.magicap"
    make_magicap(bundle, [capture("capture-1", page_id="page.rot-abc123", region=REGION)], image=marked_jpeg())
    client = TestClient(create_app(Settings(workspace=tmp_path / "workspace")), base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    page_id = client.get("/api/pages").json()[0]["id"]
    original = image_file(client, page_id)
    assert ".rot-" in original.name
    for _ in range(2):
        assert rotate(client, headers, page_id, 90).status_code == 200
    assert original.is_file()
    assert image_file(client, page_id).parent.name == ".rotated"


def test_concurrent_change_returns_conflict_and_removes_new_file(tmp_path: Path) -> None:
    client, headers, page_id, workspace_dir = setup(tmp_path)
    workspace = client.app.state.workspace
    from marginalia_reviewer.db import PageRotationConflict
    from marginalia_reviewer.rotate import rotate_image_file

    def racing(path: Path):
        result = rotate_image_file(path, 90)
        with workspace.connect() as db:
            db.execute("UPDATE pages SET status='RUNNING' WHERE id=?", (page_id,))
        return result

    with pytest.raises(PageRotationConflict):
        workspace.rotate_page(page_id, 90, racing)
    assert list(workspace_dir.rglob(".rotated/*")) == []
    assert client.get(f"/api/pages/{page_id}").json()["width"] == 100


def test_page_with_an_approved_capture_is_rejected(tmp_path: Path) -> None:
    bundle = tmp_path / "book.magicap"
    make_magicap(bundle, [capture("capture-1", region=REGION), capture("capture-2", region={"left": 0.2, "top": 0.5, "right": 0.7, "bottom": 0.8})], image=marked_jpeg())
    client = TestClient(create_app(Settings(workspace=tmp_path / "workspace")), base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    page_id = client.get("/api/pages").json()[0]["id"]
    first = client.get(f"/api/pages/{page_id}").json()["annotations"][0]["id"]
    assert client.put(f"/api/annotations/{first}", headers=headers, json={"quote": "q", "pageLabel": "1"}).status_code == 200
    assert client.post(f"/api/captures/{first}/approve", headers=headers).status_code == 200
    assert client.get(f"/api/pages/{page_id}").json()["status"] == "NEEDS_REVIEW"
    response = rotate(client, headers, page_id, 90)
    assert response.status_code == 409 and response.json()["detail"] == "承認済みの引用を含むページは回転できません"
    assert client.get(f"/api/pages/{page_id}").json()["width"] == 100


def test_failure_to_delete_old_file_is_swallowed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    assert rotate(client, headers, page_id, 90).status_code == 200  # now a .rotated copy
    real_unlink = Path.unlink

    def failing(self: Path, *args: object, **kwargs: object) -> None:
        if self.parent.name == ".rotated" and not self.name.endswith(".tmp"):
            raise PermissionError("locked")
        real_unlink(self, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(Path, "unlink", failing)
    assert rotate(client, headers, page_id, 90).status_code == 200


def test_database_failure_removes_new_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, headers, page_id, workspace_dir = setup(tmp_path)
    import marginalia_reviewer.db as db_module

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("db failure")

    monkeypatch.setattr(db_module, "rotate_geometry", boom)
    with pytest.raises(RuntimeError):
        client.app.state.workspace.rotate_page(page_id, 90, lambda path: __import__("marginalia_reviewer.rotate", fromlist=["x"]).rotate_image_file(path, 90))
    assert list(workspace_dir.rglob(".rotated/*")) == []


def test_image_url_changes_with_file_and_image_is_not_cached(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    before = client.get(f"/api/pages/{page_id}").json()["imageUrl"]
    assert rotate(client, headers, page_id, 90).status_code == 200
    after = client.get(f"/api/pages/{page_id}").json()["imageUrl"]
    assert before != after and "?v=" in after
    assert client.get(after).headers["cache-control"] == "no-cache"


def test_rotation_refuses_while_ocr_lock_is_held(tmp_path: Path) -> None:
    client, headers, page_id, _ = setup(tmp_path)
    lock = client.app.state.ocr_lock
    assert lock.acquire(blocking=False)
    try:
        response = rotate(client, headers, page_id, 90)
    finally:
        lock.release()
    assert response.status_code == 409 and "OCR 実行中" in response.json()["detail"]
    assert rotate(client, headers, page_id, 90).status_code == 200


def test_coordinates_are_rounded_to_nine_decimals() -> None:
    result = rotate_geometry({"x": 1 / 3, "y": 0.1 + 0.2}, 90)
    assert result["x"] == round(result["x"], 9) and result["y"] == round(result["y"], 9)
    assert rotate_geometry({"left": 0.1, "top": 0.2, "right": 0.3, "bottom": 0.7}, 180)["left"] == 0.7


def test_icc_profile_is_preserved(tmp_path: Path) -> None:
    from marginalia_reviewer.rotate import rotate_image_file

    source = tmp_path / "page.png"
    profile = b"fake-icc-profile-bytes"
    Image.new("RGB", (4, 2), "white").save(source, format="PNG", icc_profile=profile)
    target, width, height = rotate_image_file(source, 90)
    assert (width, height) == (2, 4) and source.is_file()
    with Image.open(target) as rotated:
        assert rotated.info.get("icc_profile") == profile
