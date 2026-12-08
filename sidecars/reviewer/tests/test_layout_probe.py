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

from marginalia_reviewer.layout_probe import (
    evaluate,
    probe,
    recognize_by_band,
    split_bands,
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
