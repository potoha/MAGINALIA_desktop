"""ORQ-01 (read-only OCR details API) and ORQ-02 (per-段 provenance)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from marginalia_reviewer.layout_probe import ocr_details, recognize_page
from test_layout_probe import line, needs_font, render_page


def make_client(tmp_path: Path):  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient
    from test_reviewer import make_zip

    from marginalia_reviewer.app import create_app
    from marginalia_reviewer.config import Settings

    app = create_app(Settings(workspace=tmp_path / "workspace"))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    bundle = tmp_path / "book.zip"
    make_zip(bundle)
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": ("book.zip", source, "application/zip")}).status_code == 201
    return app, client, client.get("/api/pages").json()[0]["id"]


def store(app, page_id: str, regions: list, provenance: dict | None) -> None:  # type: ignore[no-untyped-def]
    with app.state.workspace.connect() as db:
        db.execute(
            "UPDATE pages SET ocr_regions_json=?, ocr_provenance_json=? WHERE id=?",
            (json.dumps(regions, ensure_ascii=False), json.dumps(provenance, ensure_ascii=False) if provenance else None, page_id),
        )


ENGINE = {"engine": "NDLOCR-Lite", "version": "1.0", "commit": "abc", "executedAt": "2026-12-20T00:00:00+00:00"}


def test_ocr_details_before_ocr_is_not_run(tmp_path: Path) -> None:
    app, client, page_id = make_client(tmp_path)
    assert client.get(f"/api/pages/{page_id}/ocr-details").json() == {"status": "NOT_RUN"}
    assert client.get("/api/pages/missing/ocr-details").status_code == 404


def test_ocr_details_whole_page(tmp_path: Path) -> None:
    app, client, page_id = make_client(tmp_path)
    provenance = {**ENGINE, "raw": {"secret": "C:/Users/someone/engine.json"},
                  "layout": {"orientation": "VERTICAL", "columns": 2, "confidence": 0.3, "skewDegrees": 1.5,
                             "mode": "whole-page", "reason": "single 段 or low confidence"}}
    store(app, page_id, [line(.1, .1, .4, .9, "全体の行")], provenance)
    body = client.get(f"/api/pages/{page_id}/ocr-details").json()
    assert body["status"] == "DONE"
    assert body["layout"] == {"mode": "whole-page", "reason": "single 段 or low confidence", "confidence": 0.3,
                              "orientation": "VERTICAL", "skewDegrees": 1.5, "columns": 2}
    assert body["engine"]["engine"] == "NDLOCR-Lite"
    assert len(body["bands"]) == 1 and body["bands"][0]["band"] is None
    assert body["bands"][0]["lines"] == [{"left": .1, "top": .1, "right": .4, "bottom": .9, "text": "全体の行"}]
    encoded = json.dumps(body, ensure_ascii=False)
    assert "\"raw\"" not in encoded and "secret" not in encoded and "C:/" not in encoded and "image_path" not in encoded


def test_ocr_details_per_band_lists_each_band() -> None:
    provenance = {**ENGINE, "raw": {"bands": []}, "layout": {
        "orientation": "VERTICAL", "columns": 2, "confidence": .9, "skewDegrees": 0.0, "mode": "per-band",
        "bands": [
            {"band": 1, "offset": [0, 0], "size": [10, 10], "lineCount": 1, "text": "上", "engine": {**ENGINE, "executedAt": "t1"}},
            {"band": 2, "offset": [0, 10], "size": [10, 10], "lineCount": 1, "text": "下", "engine": {**ENGINE, "executedAt": "t2"}},
        ]}}
    regions = [line(.6, .0, .9, .5, "上", 1), line(.6, .5, .9, 1., "下", 2), line(.1, .1, .2, .2, "手", None)]
    body = ocr_details(regions, provenance)
    assert [b["band"] for b in body["bands"]] == [1, 2, None]
    assert [b["engine"]["executedAt"] for b in body["bands"][:2]] == ["t1", "t2"]
    assert [b["rawText"] for b in body["bands"][:2]] == ["上", "下"]
    assert "offset" not in json.dumps(body)


def test_ocr_details_reads_old_provenance_without_band_engines() -> None:
    old = {**ENGINE, "raw": {"bands": [{"band": 1, "raw": {}}, {"band": 2, "raw": {}}]}, "layout": {
        "mode": "per-band", "columns": 2, "orientation": "VERTICAL", "confidence": .8, "skewDegrees": 0,
        "bands": [{"band": 1, "offset": [0, 0], "size": [1, 1]}, {"band": 2, "offset": [0, 1], "size": [1, 1]}]}}
    body = ocr_details([line(.1, .1, .2, .2, "一", 1), line(.1, .6, .2, .7, "二", 2)], old)
    assert [b["engine"]["version"] for b in body["bands"]] == ["1.0", "1.0"]  # falls back to the top-level engine
    assert [b["rawText"] for b in body["bands"]] == ["一", "二"] and [b["lineCount"] for b in body["bands"]] == [1, 1]
    assert ocr_details([line(.1, .1, .2, .2, "x")], {"engine": "NDLOCR-Lite"})["layout"] is None  # no layout at all


@needs_font
def test_per_band_provenance_keeps_every_band(tmp_path: Path) -> None:
    page = render_page("VERTICAL", 3, seed=21)
    path = tmp_path / "page.jpg"
    page.save(path, quality=92)

    def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        n = page_id.rsplit(":", 1)[-1]
        return ([line(.1, .1, .4, .9, f"段{n}の行"), line(.5, .1, .8, .9, "")],
                {"engine": f"fake-{n}", "executedAt": f"t{n}", "raw": {"n": n}})

    regions, provenance = recognize_page(fake, path, page.width, page.height, "p")
    bands = provenance["layout"]["bands"]
    assert [b["band"] for b in bands] == [1, 2, 3]
    assert [b["engine"]["engine"] for b in bands] == ["fake-1", "fake-2", "fake-3"]
    assert [b["text"] for b in bands] == ["段1の行", "段2の行", "段3の行"] and [b["lineCount"] for b in bands] == [1, 1, 1]
    assert all("raw" not in b["engine"] for b in bands)
    assert [b["raw"] for b in provenance["raw"]["bands"]] == [{"n": "1"}, {"n": "2"}, {"n": "3"}]  # raw shape unchanged
    json.dumps(provenance)
    body = ocr_details(regions, provenance)
    assert [b["engine"]["engine"] for b in body["bands"]] == ["fake-1", "fake-2", "fake-3"]


# ---------------------------------------------------------------- review fixes


def test_ocr_details_module_has_no_numpy_dependency() -> None:
    import marginalia_reviewer.ocr_details as module

    assert "numpy" not in vars(module) and module.ocr_details is ocr_details


def test_engine_command_and_executable_paths_never_leak() -> None:
    engine = {**ENGINE, "command": ["C:\\tools\\ocr.exe", "--x"], "executable": "/usr/bin/ocr", "raw": {"p": "C:\\a"}}
    provenance = {**engine, "layout": {"mode": "per-band", "bands": [{"band": 1, "engine": engine, "lineCount": 1, "text": "a"}]}}
    encoded = json.dumps(ocr_details([line(.1, .1, .2, .2, "a", 1)], provenance), ensure_ascii=False)
    assert "command" not in encoded and "executable\"" not in encoded and "ocr.exe" not in encoded and "/usr/bin" not in encoded


def test_error_and_reason_paths_are_scrubbed() -> None:
    provenance = {**ENGINE, "layout": {"mode": "whole-page", "error": "OSError('C:\\\\Users\\\\x\\\\a.jpg')",
                                       "reason": "probe unavailable: No module at /home/u/lib/np.py"}}
    body = ocr_details([line(.1, .1, .2, .2, "a")], provenance)
    encoded = json.dumps(body, ensure_ascii=False)
    assert "Users" not in encoded and "/home" not in encoded and "a.jpg" not in encoded
    assert "<path>" in body["layout"]["error"] and "<path>" in body["layout"]["reason"]


def test_probe_failure_stores_only_the_exception_class(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    def boom(path):  # type: ignore[no-untyped-def]
        raise OSError("C:\\secret\\page.jpg")

    monkeypatch.setattr(lp, "probe", boom)
    _, provenance = lp.recognize_page(lambda *a: ([], {"engine": "fake"}), tmp_path / "x.jpg", 10, 10, "p")
    assert provenance["layout"]["error"] == "OSError" and "secret" not in json.dumps(provenance)


@pytest.mark.parametrize("provenance", [None, [], "text", 5, {"layout": None}, {"layout": "x"}, {"layout": {"bands": None}},
                                         {"layout": {"bands": "abc"}}, {"layout": {"bands": ["x", None, 3]}},
                                         {"layout": {"bands": [{"band": "1", "lineCount": "z", "text": 4, "engine": "s"}, {"band": True}]}}])
def test_broken_provenance_never_fails(provenance) -> None:  # type: ignore[no-untyped-def]
    regions = [line(.1, .1, .2, .2, "a", 1), None, "str", {"band": "2", "left": {"x": 1}, "top": float("nan"), "right": "1", "bottom": None, "text": None},
               {"band": 1, "text": 7}]
    body = ocr_details(regions, provenance)
    json.dumps(body, ensure_ascii=False, allow_nan=False)
    assert body["status"] in {"DONE", "NOT_RUN"}
    for band in body.get("bands", []):
        for item in band["lines"]:
            assert all(item[k] is None or isinstance(item[k], (int, float)) for k in ("left", "top", "right", "bottom"))
            assert isinstance(item["text"], str)
    assert ocr_details(None, None) == {"status": "NOT_RUN"} and ocr_details("x", None) == {"status": "NOT_RUN"}


def test_broken_provenance_via_api_returns_200(tmp_path: Path) -> None:
    app, client, page_id = make_client(tmp_path)
    with app.state.workspace.connect() as db:
        db.execute("UPDATE pages SET ocr_regions_json=?, ocr_provenance_json=? WHERE id=?",
                   (json.dumps([{"band": "x", "text": None, "left": "1", "top": 0.1, "right": 0.2, "bottom": 0.3}]), json.dumps({"layout": {"bands": "abc"}}), page_id))
    response = client.get(f"/api/pages/{page_id}/ocr-details")
    assert response.status_code == 200 and response.json()["status"] == "DONE"


def test_per_band_result_is_returned_by_the_api(tmp_path: Path) -> None:
    app, client, page_id = make_client(tmp_path)
    provenance = {**ENGINE, "layout": {"orientation": "VERTICAL", "columns": 2, "confidence": .9, "skewDegrees": 0.0, "mode": "per-band",
                  "bands": [{"band": 1, "lineCount": 1, "text": "上", "engine": {**ENGINE, "executedAt": "t1"}},
                            {"band": 2, "lineCount": 1, "text": "下", "engine": {**ENGINE, "executedAt": "t2"}}]}}
    store(app, page_id, [line(.6, 0, .9, .5, "上", 1), line(.6, .5, .9, 1, "下", 2)], provenance)
    body = client.get(f"/api/pages/{page_id}/ocr-details").json()
    assert body["layout"]["mode"] == "per-band"
    assert [(b["band"], b["engine"]["executedAt"], b["rawText"]) for b in body["bands"]] == [(1, "t1", "上"), (2, "t2", "下")]
    assert not any("engineFromTopLevel" in b for b in body["bands"])


def test_old_format_marks_top_level_engine_fallback() -> None:
    old = {**ENGINE, "layout": {"mode": "per-band", "bands": [{"band": 1}]}}
    assert ocr_details([line(.1, .1, .2, .2, "a", 1)], old)["bands"][0]["engineFromTopLevel"] is True


def test_per_band_provenance_keeps_every_band_without_a_font(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """ORQ-02 without the Japanese font: probe and split are faked, so this always runs."""
    from types import SimpleNamespace

    from PIL import Image

    import marginalia_reviewer.layout_probe as lp

    layout = SimpleNamespace(orientation="VERTICAL", columns=3, confidence=.9, original_size=(300, 300), skew_degrees=0.0,
                             to_json=lambda: {"orientation": "VERTICAL", "columns": 3, "confidence": .9, "skewDegrees": 0.0})
    monkeypatch.setattr(lp, "probe", lambda path: layout)
    monkeypatch.setattr(lp, "split_bands_with_offsets",
                        lambda path, lay: [(Image.new("RGB", (300, 100), "white"), (0, i * 100)) for i in range(3)])

    def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        n = page_id.rsplit(":", 1)[-1]
        return ([line(.1, .1, .4, .9, f"段{n}の行"), line(.5, .1, .8, .9, "")],
                {"engine": f"fake-{n}", "executedAt": f"t{n}", "raw": {"n": n}})

    path = tmp_path / "p.jpg"
    Image.new("RGB", (300, 300), "white").save(path)
    regions, provenance = lp.recognize_page(fake, path, 300, 300, "p")
    bands = provenance["layout"]["bands"]
    assert [b["engine"]["engine"] for b in bands] == ["fake-1", "fake-2", "fake-3"]
    assert [b["text"] for b in bands] == ["段1の行", "段2の行", "段3の行"] and [b["lineCount"] for b in bands] == [1, 1, 1]
    assert [b["raw"] for b in provenance["raw"]["bands"]] == [{"n": "1"}, {"n": "2"}, {"n": "3"}]
    body = ocr_details(regions, provenance)
    assert [b["engine"]["engine"] for b in body["bands"]] == ["fake-1", "fake-2", "fake-3"]


def test_scrub_paths_handles_unc_and_spaced_windows_paths() -> None:
    from marginalia_reviewer.ocr_details import scrub_paths

    assert scrub_paths(r"failed at C:\Program Files\Python\python.exe now") == "failed at <path> now"
    assert scrub_paths(r"C:\Users\Taro Yamada\app\model.onnx: missing") == "<path>: missing"
    assert scrub_paths(r"cannot open \\server\share\My Dir\file.jpg failed") == "cannot open <path> failed"


def test_ocr_details_tolerates_malformed_stored_json(tmp_path: Path) -> None:
    app, client, page_id = make_client(tmp_path)
    with app.state.workspace.connect() as db:
        db.execute(
            "UPDATE pages SET ocr_regions_json=?, ocr_provenance_json=? WHERE id=?",
            ("{not-json", "{also-broken", page_id),
        )
    response = client.get(f"/api/pages/{page_id}/ocr-details")
    assert response.status_code == 200
    assert response.json() == {"status": "NOT_RUN"}


def test_per_band_line_count_excludes_degenerate_mapped_regions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    from PIL import Image

    import marginalia_reviewer.layout_probe as lp

    layout = SimpleNamespace(
        orientation="VERTICAL",
        columns=2,
        confidence=0.9,
        original_size=(300, 300),
        skew_degrees=0.0,
        to_json=lambda: {"orientation": "VERTICAL", "columns": 2, "confidence": 0.9, "skewDegrees": 0.0},
    )
    monkeypatch.setattr(lp, "probe", lambda path: layout)
    monkeypatch.setattr(
        lp,
        "split_bands_with_offsets",
        lambda path, lay: [(Image.new("RGB", (300, 100), "white"), (0, 0))],
    )

    def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        return (
            [
                line(0.1, 0.1, 0.4, 0.9, "有効な行"),
                line(0.5, 0.5, 0.5, 0.9, "潰れた行"),
            ],
            {"engine": "fake", "executedAt": "t1", "raw": {}},
        )

    path = tmp_path / "p.jpg"
    Image.new("RGB", (300, 300), "white").save(path)
    regions, provenance = lp.recognize_page(fake, path, 300, 300, "p")
    assert len(regions) == 1
    assert provenance["layout"]["bands"][0]["lineCount"] == 1
    assert provenance["layout"]["bands"][0]["text"] == "有効な行"

