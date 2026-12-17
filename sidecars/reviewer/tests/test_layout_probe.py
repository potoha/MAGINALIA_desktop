"""Layout probe: 縦書き/横書き, 段 count, 段 crops, per-段 OCR joining.

Synthetic pages need a Japanese font (IPA / Noto / MS fonts); the real-photo
checks run only when ``MAGINALIA_LAYOUT_PHOTO`` points to the photographed
4段 縦書き sample (it is not committed: the repository is public).
"""
from __future__ import annotations

import os
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")

from layout_testdata import (
    find_font,
    perspective,
    render_page,
    shadow,
    tilt,
)
from PIL import Image

from marginalia_reviewer.candidates import ocr_transcription
from marginalia_reviewer.columns import order_regions
from marginalia_reviewer.layout_probe import (
    crop_box_to_page,
    evaluate,
    probe,
    recognize_by_band,
    recognize_page,
    split_bands,
    split_bands_with_offsets,
)

needs_font = pytest.mark.skipif(find_font() is None, reason="no Japanese font for synthetic pages")
PHOTO = os.environ.get("MAGINALIA_LAYOUT_PHOTO")
needs_photo = pytest.mark.skipif(not PHOTO or not Path(PHOTO).is_file(), reason="MAGINALIA_LAYOUT_PHOTO not set")


@needs_font
@pytest.mark.parametrize("orientation", ["VERTICAL", "HORIZONTAL"])
@pytest.mark.parametrize("columns", [1, 2, 3, 4])
def test_clean_synthetic_pages(orientation: str, columns: int) -> None:
    layout = probe(render_page(orientation, columns, seed=3))
    assert (layout.orientation, layout.columns) == (orientation, columns)
    assert layout.confidence > 0.5
    assert len(layout.bands) == columns


@needs_font
@pytest.mark.parametrize("orientation,columns", [("VERTICAL", 4), ("HORIZONTAL", 3), ("VERTICAL", 2)])
def test_tilt_shadow_and_perspective(orientation: str, columns: int) -> None:
    page = shadow(perspective(tilt(render_page(orientation, columns, seed=4), -5)), 0.6, 4)
    layout = probe(page)
    assert (layout.orientation, layout.columns) == (orientation, columns)
    assert 3.5 <= layout.skew_degrees <= 6.5  # undoing the -5° tilt (plus the perspective lean)


@needs_font
def test_evidence_is_reported() -> None:
    layout = probe(render_page("VERTICAL", 3, seed=5)).to_json()
    evidence = layout["evidence"]
    for key in ("orientationVote", "orientationAgreement", "linePitch", "boundaryChains", "rejectedBands", "skewSearchContrast"):
        assert key in evidence
    assert evidence["orientationVote"] > 0  # positive = vertical
    assert len(evidence["boundaryChains"]) >= 2  # two 段 boundaries (a header gap may add one)
    for rejected in evidence["rejectedBands"]:
        assert rejected["reason"]


@needs_font
def test_vertical_crops_run_top_to_bottom() -> None:
    page = render_page("VERTICAL", 3, seed=6)
    layout = probe(page)
    crops = split_bands(page, layout)
    assert len(crops) == 3
    tops = [band.top for band in layout.bands]
    assert tops == sorted(tops)
    for crop in crops:
        assert crop.width > 1.5 * crop.height  # one wide, short 段 each (段 1 may carry the header)
        assert crop.height < page.height / 2


@needs_font
def test_horizontal_crops_run_left_to_right() -> None:
    page = render_page("HORIZONTAL", 2, seed=7)
    layout = probe(page)
    crops = split_bands(page, layout)
    assert len(crops) == 2
    assert [band.index for band in layout.bands] == [1, 2]
    for crop in crops:
        assert crop.height > 2 * crop.width  # one tall, narrow column each
    # Column 1 is on the left: its crop starts with ink near x of the left margin.
    left_ink = np.asarray(crops[0].convert("L")) < 128
    assert left_ink.any()


def test_recognize_by_band_joins_in_reading_order(tmp_path: Path) -> None:
    paths = []
    for i in range(3):
        path = tmp_path / f"band-{i + 1:02d}.png"
        Image.new("RGB", (40, 20), "white").save(path)
        paths.append(path)
    calls = []

    def fake(path: Path, width: int, height: int, page_id: str):
        calls.append((path.name, width, height, page_id))
        n = path.stem[-1]
        return ([{"text": f"段{n}の一行目"}, {"text": "  "}, {"text": f"段{n}の二行目"}], {"engine": "fake", "raw": {}})

    result = recognize_by_band(fake, paths, "VERTICAL", "p1")
    assert [c[0] for c in calls] == ["band-01.png", "band-02.png", "band-03.png"]
    assert calls[0][1:] == (40, 20, "p1:band:1")
    assert result["text"] == "段1の一行目\n段1の二行目\n\n段2の一行目\n段2の二行目\n\n段3の一行目\n段3の二行目"
    assert "raw" not in result["bands"][0]["provenance"]


@needs_font
def test_evaluate_reports_accuracy(tmp_path: Path) -> None:
    import json

    render_page("VERTICAL", 2, seed=8).save(tmp_path / "v2.jpg")
    render_page("HORIZONTAL", 1, seed=8).save(tmp_path / "h1.jpg")
    (tmp_path / "labels.json").write_text(json.dumps([
        {"file": "v2.jpg", "orientation": "VERTICAL", "columns": 2},
        {"file": "h1.jpg", "orientation": "HORIZONTAL", "columns": 3},  # deliberately wrong label
    ]), encoding="utf-8")
    summary = evaluate(tmp_path / "labels.json", report=lambda _line: None)
    assert summary["orientationAccuracy"] == 1.0
    assert summary["columnsAccuracy"] == 0.5


@needs_photo
def test_user_photo_is_vertical_four_dan() -> None:
    layout = probe(Path(PHOTO))
    assert (layout.orientation, layout.columns) == ("VERTICAL", 4)
    # The camera banner under the page is horizontal text and must not become a 段.
    crops = split_bands(Path(PHOTO), layout)
    assert len(crops) == 4
    assert all(crop.width > 2 * crop.height for crop in crops)


@needs_photo
@pytest.mark.parametrize("degrees", [6, -6])
def test_user_photo_survives_more_tilt(degrees: int) -> None:
    with Image.open(PHOTO) as image:
        layout = probe(tilt(image.convert("RGB"), degrees))
    assert (layout.orientation, layout.columns) == ("VERTICAL", 4)


# ---------------------------------------------------------------- Reviewer page OCR, one 段 at a time (D-LAY-05)



def line(left, top, right, bottom, text, band=None):  # type: ignore[no-untyped-def]
    region = {"left": left, "top": top, "right": right, "bottom": bottom, "kind": "LINE", "text": text}
    if band is not None:
        region["band"] = band
    return region


def test_band_tags_order_four_dan_and_place_manual_lines() -> None:
    regions = []
    for band in (1, 2, 3, 4):  # 4 段 (the plain geometry fallback stops at 3)
        top = .05 + (band - 1) * .24
        for i, x in enumerate((.8, .6, .4)):  # right to left inside a 段
            regions.append(line(x, top, x + .05, top + .2, f"{band}-{i}", band))
    manual = line(.2, .55, .25, .7, "手で足した行")  # inside 段 3, carries no band
    ordered, count = order_regions([*reversed(regions), manual], "VERTICAL")
    assert count == 4
    texts = [r["text"] for r in ordered]
    assert texts[:3] == ["1-0", "1-1", "1-2"] and texts[-3:] == ["4-0", "4-1", "4-2"]
    assert texts.index("手で足した行") == texts.index("3-2") + 1  # leftmost line of 段 3


@needs_font
@pytest.mark.parametrize("degrees", [0, 5])
def test_crop_boxes_map_back_onto_the_page(degrees: int) -> None:
    page = render_page("VERTICAL", 3, seed=11)
    if degrees:
        page = page.rotate(degrees, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(250, 250, 250))
    layout = probe(page)
    assert layout.columns == 3
    original = np.asarray(page.convert("L"))
    for crop, offset in split_bands_with_offsets(page, layout):
        ink = np.argwhere(np.asarray(crop.convert("L")) < 80)
        for y, x in ink[:: max(1, len(ink) // 25)]:
            box = {"left": x / crop.width, "top": y / crop.height, "right": (x + 1) / crop.width, "bottom": (y + 1) / crop.height}
            mapped = crop_box_to_page(box, crop.size, offset, layout)
            px, py = int((mapped["left"] + mapped["right"]) / 2 * page.width), int((mapped["top"] + mapped["bottom"]) / 2 * page.height)
            assert original[max(0, py - 3): py + 4, max(0, px - 3): px + 4].min() < 128  # still on ink


@needs_font
def test_recognize_page_reads_each_dan_and_tags_lines(tmp_path: Path) -> None:
    page = render_page("VERTICAL", 4, seed=12)
    path = tmp_path / "page.jpg"
    page.save(path, quality=92)
    calls = []

    def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        calls.append(page_id)
        n = page_id.rsplit(":", 1)[-1]
        return ([line(.6, .1, .9, .9, f"段{n}右"), line(.1, .1, .4, .9, f"段{n}左")], {"engine": "fake", "raw": {"n": n}})

    regions, provenance = recognize_page(fake, path, page.width, page.height, "p")
    assert calls == ["p:band:1", "p:band:2", "p:band:3", "p:band:4"]
    assert sorted({r["band"] for r in regions}) == [1, 2, 3, 4]
    assert provenance["layout"]["mode"] == "per-band" and provenance["layout"]["columns"] == 4
    assert [b["band"] for b in provenance["raw"]["bands"]] == [1, 2, 3, 4]
    assert all(0 <= r["left"] < r["right"] <= 1 and 0 <= r["top"] < r["bottom"] <= 1 for r in regions)
    assert ocr_transcription(list(reversed(regions)), "VERTICAL") == "".join(f"段{n}右段{n}左" for n in (1, 2, 3, 4))


@needs_font
def test_recognize_page_keeps_single_dan_whole(tmp_path: Path) -> None:
    page = render_page("HORIZONTAL", 1, seed=13)
    path = tmp_path / "page.jpg"
    page.save(path, quality=92)
    calls = []

    def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        calls.append((width, height, page_id))
        return [line(.1, .1, .9, .2, "全体")], {"engine": "fake"}

    regions, provenance = recognize_page(fake, path, page.width, page.height, "p")
    assert calls == [(page.width, page.height, "p")]
    assert provenance["layout"]["mode"] == "whole-page" and "band" not in regions[0]


@needs_font
def test_reviewer_ocr_button_reads_one_dan_at_a_time(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from test_reviewer import make_zip

    import marginalia_reviewer.app as app_module
    from marginalia_reviewer.app import create_app
    from marginalia_reviewer.config import Settings

    config = tmp_path / "ndlocr.json"
    config.write_text("{}", encoding="utf-8")

    class Adapter:
        def __init__(self, config_path: Path, timeout: int) -> None:
            pass

        def recognize(self, image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
            n = page_id.rsplit(":", 1)[-1] if ":band:" in page_id else "全体"
            return [{**line(.4, .1, .6, .9, f"段{n}"), "id": f"ndl:{page_id}:0"}], {"engine": "fake", "raw": {}}

    monkeypatch.setattr(app_module, "NdlocrLiteAdapter", Adapter)
    app = create_app(Settings(workspace=tmp_path / "workspace", ndlocr_config=config))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    bundle = tmp_path / "book.zip"
    make_zip(bundle)
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": ("book.zip", source, "application/zip")}).status_code == 201
    page_id = client.get("/api/pages").json()[0]["id"]
    workspace = app.state.workspace
    stored = workspace.get_page(page_id)
    rendered = render_page("VERTICAL", 2, seed=14)
    rendered.save(stored["image_path"], format="JPEG", quality=92)
    with workspace.connect() as db:
        db.execute("UPDATE pages SET width=?, height=? WHERE id=?", (rendered.width, rendered.height, page_id))
    assert client.post(f"/api/pages/{page_id}/ocr", headers=headers).status_code == 200
    detail = client.get(f"/api/pages/{page_id}").json()
    assert [r["band"] for r in detail["ocr_regions"]] == [1, 2]
    assert detail["page_ocr_transcription"] == "段1段2"
    assert detail["ocr_provenance"]["layout"]["mode"] == "per-band"
    # Saving edited regions keeps the 段 tags; a hand-added line has none.
    regions = detail["ocr_regions"] + [{"id": "ndl:manual", "left": .1, "top": .6, "right": .2, "bottom": .9, "kind": "LINE", "text": "手"}]
    assert client.put(f"/api/pages/{page_id}/regions", headers=headers, json={"regions": regions}).status_code == 200
    saved = client.get(f"/api/pages/{page_id}").json()["ocr_regions"]
    assert [r.get("band") for r in saved] == [1, 2, None]
