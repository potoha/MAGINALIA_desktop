"""Layout probe: 縦書き/横書き, 段 count, 段 crops, per-段 OCR joining.

Synthetic pages need a Japanese font (IPA / Noto / MS fonts); the real-photo
checks run only when ``MAGINALIA_LAYOUT_PHOTO`` points to the photographed
4段 縦書き sample (it is not committed: the repository is public).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")

from layout_testdata import (
    find_font,
    perspective,
    render_page,
    shadow,
    spread,
    tilt,
)
from PIL import Image, ImageDraw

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


# LAY-01, LAY-02
@needs_font
@pytest.mark.parametrize("orientation", ["VERTICAL", "HORIZONTAL"])
@pytest.mark.parametrize("columns", [1, 2, 3, 4])
def test_clean_synthetic_pages(orientation: str, columns: int) -> None:
    layout = probe(render_page(orientation, columns, seed=3))
    assert (layout.orientation, layout.columns) == (orientation, columns)
    assert layout.confidence > 0.5
    assert len(layout.bands) == columns


# LAY-01, LAY-02
@needs_font
@pytest.mark.parametrize("orientation,columns", [("VERTICAL", 4), ("HORIZONTAL", 3), ("VERTICAL", 2)])
def test_tilt_shadow_and_perspective(orientation: str, columns: int) -> None:
    page = shadow(perspective(tilt(render_page(orientation, columns, seed=4), -5)), 0.6, 4)
    layout = probe(page)
    assert (layout.orientation, layout.columns) == (orientation, columns)
    assert 3.5 <= layout.skew_degrees <= 6.5  # undoing the -5° tilt (plus the perspective lean)


# LAY-01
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


# LAY-03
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


# LAY-03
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


# LAY-04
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


# LAY-05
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


# LAY-06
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


# LAY-06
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


# LAY-06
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
    assert detail["page_ocr_transcription"] == "段1\n\n段2"
    assert detail["ocr_provenance"]["layout"]["mode"] == "per-band"
    # Saving edited regions keeps the 段 tags; a hand-added line has none.
    regions = detail["ocr_regions"] + [{"id": "ndl:manual", "left": .1, "top": .6, "right": .2, "bottom": .9, "kind": "LINE", "text": "手"}]
    assert client.put(f"/api/pages/{page_id}/regions", headers=headers, json={"regions": regions}).status_code == 200
    saved = client.get(f"/api/pages/{page_id}").json()["ocr_regions"]
    assert [r.get("band") for r in saved] == [1, 2, None]


# ---------------------------------------------------------------- ORQ-08: selected-region (capture) OCR


def _capture_adapter(calls):  # type: ignore[no-untyped-def]
    """An NdlocrLiteAdapter whose engine is a fake that returns two vertical lines per image."""
    from marginalia_reviewer.ocr import NdlocrLiteAdapter

    adapter = object.__new__(NdlocrLiteAdapter)

    def recognize(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        calls.append((width, height, page_id))
        n = "段" + page_id.rsplit(":", 1)[-1] if ":band:" in page_id else "全体"
        return ([{**line(.6, .1, .9, .9, f"{n}右"), "id": f"ndl:{page_id}:0"}, {**line(.1, .1, .4, .9, f"{n}左"), "id": f"ndl:{page_id}:1"}],
                {"engine": "fake", "raw": {"n": n}})

    adapter.recognize = recognize  # type: ignore[method-assign]
    return adapter


def _fake_two_dan(monkeypatch: pytest.MonkeyPatch, size: tuple[int, int]) -> None:
    """Make probe/split report two 縦書き 段 (top half, bottom half) without any font or numpy work."""
    from types import SimpleNamespace

    import marginalia_reviewer.layout_probe as lp

    layout = SimpleNamespace(
        orientation="VERTICAL", columns=2, confidence=0.9, skew_degrees=0.0, original_size=size,
        to_json=lambda: {"orientation": "VERTICAL", "columns": 2, "confidence": 0.9, "skewDegrees": 0.0, "evidence": {}},
    )
    half = size[1] // 2
    monkeypatch.setattr(lp, "probe", lambda source, **kwargs: layout)
    monkeypatch.setattr(lp, "split_bands_with_offsets", lambda source, lay: [
        (Image.new("RGB", (size[0], half), "white"), (0, 0)),
        (Image.new("RGB", (size[0], size[1] - half), "white"), (0, half)),
    ])


# ORQ-08
def test_capture_ocr_reads_one_dan_at_a_time_without_font(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from marginalia_reviewer.candidates import capture_ocr_candidates

    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    region = {"left": .1, "top": .1, "right": .9, "bottom": .9}  # crop 320x640, spans both 段
    _fake_two_dan(monkeypatch, (320, 640))
    calls: list[tuple[int, int, str]] = []
    evidence = _capture_adapter(calls).recognize_selected_region(page, 400, 800, "p", "cap", region)
    assert [c[2] for c in calls] == ["p:capture:cap:band:1", "p:capture:cap:band:2"]
    assert evidence["pixelBounds"] == {"left": 40, "top": 80, "right": 360, "bottom": 720}
    regions = evidence["regions"]
    assert sorted({r["band"] for r in regions}) == [1, 2]
    assert len({r["id"] for r in regions}) == len(regions)  # region ids stay unique across 段
    assert all(0 <= r["left"] < r["right"] <= 1 and 0 <= r["top"] < r["bottom"] <= 1 for r in regions)  # crop coordinates
    # 段 1 lives in the upper half of the crop, 段 2 in the lower half.
    assert all(r["bottom"] <= .5 + 1e-6 for r in regions if r["band"] == 1)
    assert all(r["top"] >= .5 - 1e-6 for r in regions if r["band"] == 2)
    layout = evidence["provenance"]["layout"]
    assert layout["mode"] == "per-band" and layout["columns"] == 2 and [b["band"] for b in layout["bands"]] == [1, 2]
    # Upper 段 before lower 段, right line before left line; the lines are not interleaved by x.
    quote = capture_ocr_candidates(list(reversed(regions)), "VERTICAL")["quote"]
    assert quote == "段1右段1左段2右段2左"


def test_capture_ocr_probe_failure_falls_back_to_one_read(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    def boom(source, **kwargs):  # type: ignore[no-untyped-def]
        raise ValueError(str(tmp_path))  # a path in the message must not reach the provenance

    monkeypatch.setattr(lp, "probe", boom)
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    calls: list[tuple[int, int, str]] = []
    evidence = _capture_adapter(calls).recognize_selected_region(page, 400, 800, "p", "cap", {"left": .1, "top": .1, "right": .9, "bottom": .9})
    assert calls == [(320, 640, "p:capture:cap")]
    assert all("band" not in r for r in evidence["regions"])
    layout = evidence["provenance"]["layout"]
    assert layout["mode"] == "whole-page" and layout["reason"] == "probe failed" and layout["error"] == "ValueError"
    dumped = json.dumps(evidence["provenance"], ensure_ascii=False)
    assert str(tmp_path) not in dumped and tmp_path.name not in dumped and "marginalia-capture-ocr-" not in dumped


def test_capture_ocr_without_probe_support_reads_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import builtins

    real_import = builtins.__import__

    def no_numpy(name, *args, **kwargs):  # type: ignore[no-untyped-def]
        if name.endswith("layout_probe"):
            raise ImportError("numpy is missing")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", no_numpy)
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    calls: list[tuple[int, int, str]] = []
    evidence = _capture_adapter(calls).recognize_selected_region(page, 400, 800, "p", "cap", {"left": 0, "top": 0, "right": 1, "bottom": 1})
    assert calls == [(400, 800, "p:capture:cap")]
    assert evidence["provenance"]["layout"] == {"mode": "whole-page", "reason": "probe unavailable: ImportError"}


def test_stored_capture_ocr_without_band_or_layout_still_reads() -> None:
    from marginalia_reviewer.candidates import capture_ocr_candidates

    legacy = [line(.6, .1, .9, .9, "右"), line(.1, .1, .4, .9, "左")]
    assert capture_ocr_candidates(legacy, "VERTICAL")["quote"] == "右左"


@needs_font
def test_capture_spanning_two_dan_of_a_synthetic_page_keeps_dan_order(tmp_path: Path) -> None:
    from marginalia_reviewer.candidates import capture_ocr_candidates

    page = render_page("VERTICAL", 2, seed=21)
    path = tmp_path / "page.jpg"
    page.save(path, format="JPEG", quality=92)
    calls: list[tuple[int, int, str]] = []
    evidence = _capture_adapter(calls).recognize_selected_region(
        path, page.width, page.height, "p", "cap", {"left": .02, "top": .02, "right": .98, "bottom": .98})
    assert evidence["provenance"]["layout"]["mode"] == "per-band"
    assert [c[2] for c in calls] == ["p:capture:cap:band:1", "p:capture:cap:band:2"]
    assert capture_ocr_candidates(list(reversed(evidence["regions"])), "VERTICAL")["quote"] == "段1右段1左段2右段2左"


def _paint_outside_black(page: Path, region: dict[str, float]) -> None:
    image = Image.new("RGB", (400, 800), "white")
    box = (int(region["left"] * 400), int(region["top"] * 800), int(region["right"] * 400), int(region["bottom"] * 800))
    for x in range(400):
        for y in range(800):
            if not (box[0] <= x < box[2] and box[1] <= y < box[3]):
                image.putpixel((x, y), (0, 0, 0))
    image.save(page, format="PNG")


def _checking_adapter(seen):  # type: ignore[no-untyped-def]
    from marginalia_reviewer.ocr import NdlocrLiteAdapter

    adapter = object.__new__(NdlocrLiteAdapter)

    def recognize(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        with Image.open(image_path) as image:
            rgb = image.convert("RGB")
            assert rgb.size == (width, height)
            seen.append((page_id, rgb.getextrema()))
        return [{**line(.6, .1, .9, .9, "x"), "id": f"ndl:{page_id}:0"}], {"engine": "fake"}

    adapter.recognize = recognize  # type: ignore[method-assign]
    return adapter


@pytest.mark.parametrize("two_dan", [True, False])
def test_capture_ocr_images_have_expected_size_and_never_contain_outside_pixels(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, two_dan: bool) -> None:
    region = {"left": .1, "top": .1, "right": .9, "bottom": .9}
    page = tmp_path / "page.png"
    _paint_outside_black(page, region)
    if two_dan:
        _fake_two_dan(monkeypatch, (320, 640))
    else:
        import marginalia_reviewer.layout_probe as lp

        monkeypatch.setattr(lp, "probe", lambda source, **kwargs: (_ for _ in ()).throw(ValueError("x")))
    seen: list = []
    _checking_adapter(seen).recognize_selected_region(page, 400, 800, "p", "cap", region)
    assert len(seen) == (2 if two_dan else 1)
    for _, extrema in seen:
        assert all(low > 200 for low, _high in extrema)  # no black (outside the rectangle) in any image given to the engine


def test_split_failure_falls_back_to_one_read_for_page_and_capture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    _fake_two_dan(monkeypatch, (400, 800))
    monkeypatch.setattr(lp, "split_bands_with_offsets", lambda source, layout: (_ for _ in ()).throw(ValueError(str(tmp_path))))
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    calls: list[tuple[int, int, str]] = []
    adapter = _capture_adapter(calls)
    regions, provenance = recognize_page(adapter.recognize, page, 400, 800, "p")
    assert calls == [(400, 800, "p")] and all("band" not in r for r in regions)
    assert provenance["layout"]["mode"] == "whole-page" and provenance["layout"]["reason"] == "split failed: ValueError"
    assert str(tmp_path) not in json.dumps(provenance, ensure_ascii=False)
    _fake_two_dan(monkeypatch, (320, 640))
    monkeypatch.setattr(lp, "split_bands_with_offsets", lambda source, layout: (_ for _ in ()).throw(ValueError(str(tmp_path))))
    calls.clear()
    evidence = adapter.recognize_selected_region(page, 400, 800, "p", "cap", {"left": .1, "top": .1, "right": .9, "bottom": .9})
    assert calls == [(320, 640, "p:capture:cap")]
    assert evidence["provenance"]["layout"]["reason"] == "split failed: ValueError"
    assert str(tmp_path) not in json.dumps(evidence["provenance"], ensure_ascii=False)


@pytest.mark.parametrize("two_dan", [True, False])
def test_engine_failure_is_not_swallowed_or_retried(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, two_dan: bool) -> None:
    import marginalia_reviewer.layout_probe as lp
    from marginalia_reviewer.ocr import NdlocrLiteAdapter

    if two_dan:
        _fake_two_dan(monkeypatch, (320, 640))
    else:
        monkeypatch.setattr(lp, "probe", lambda source, **kwargs: (_ for _ in ()).throw(ValueError("x")))
    calls: list[str] = []
    adapter = object.__new__(NdlocrLiteAdapter)

    def recognize(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        calls.append(page_id)
        raise RuntimeError("engine down")

    adapter.recognize = recognize  # type: ignore[method-assign]
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    with pytest.raises(RuntimeError, match="engine down"):
        adapter.recognize_selected_region(page, 400, 800, "p", "cap", {"left": .1, "top": .1, "right": .9, "bottom": .9})
    assert len(calls) == 1  # failed on the first read, no second whole-page attempt


def test_per_band_probe_path_provenance_has_no_paths(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _fake_two_dan(monkeypatch, (320, 640))
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    evidence = _capture_adapter([]).recognize_selected_region(page, 400, 800, "p", "cap", {"left": .1, "top": .1, "right": .9, "bottom": .9})
    dumped = json.dumps(evidence["provenance"], ensure_ascii=False)
    assert str(tmp_path) not in dumped and tmp_path.name not in dumped and "marginalia-" not in dumped


# ---------------------------------------------------------------- ORQ-04: the neighbouring page of a spread


def _crease_mid_x(layout) -> float:  # type: ignore[no-untyped-def]
    """The detected crease's x at the middle of the page height (share of the page width)."""
    info = layout.neighbor_json()
    a, b = info["top"], info["bottom"]
    return a["x"] + (b["x"] - a["x"]) * (0.5 - a["y"]) / (b["y"] - a["y"])


# ORQ-04
@needs_font
@pytest.mark.parametrize("orientation,side", [("VERTICAL", "right"), ("VERTICAL", "left"), ("HORIZONTAL", "right")])
def test_spread_crease_is_found_and_the_decision_is_unchanged(orientation: str, side: str) -> None:
    image, crease = spread(orientation, 2, seed=3, neighbor_side=side)
    layout = probe(image)
    assert layout.neighbor is not None and layout.neighbor.side == side
    assert abs(_crease_mid_x(layout) - crease) < 0.02
    assert layout.neighbor.confidence > 0.5
    plain = probe(image, detect_neighbor_page=False)
    assert plain.neighbor is None
    assert (layout.orientation, layout.columns, len(layout.bands)) == (plain.orientation, plain.columns, len(plain.bands))
    assert layout.skew_degrees == plain.skew_degrees


@needs_font
@pytest.mark.parametrize("side", ["right", "left"])
def test_neighbouring_page_is_not_in_any_dan_image(tmp_path: Path, side: str) -> None:
    image, crease = spread("VERTICAL", 2, seed=5, neighbor_side=side)
    path = tmp_path / "spread.png"
    image.save(path)
    regions, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), path, image.width, image.height, "p")
    layout = provenance["layout"]
    assert layout["mode"] == "per-band" and len(layout["bands"]) == 2
    neighbor = layout["neighbor"]
    assert neighbor["side"] == side and neighbor["excluded"] is True
    assert {"top", "bottom", "confidence"} <= set(neighbor)
    crease_px = crease * image.width
    for band in layout["bands"]:
        left, width = band["offset"][0], band["size"][0]
        if side == "right":
            assert left + width <= crease_px + 25  # crops stop at the crease
        else:
            assert left >= crease_px - 25
    assert str(tmp_path) not in json.dumps(provenance["layout"], ensure_ascii=False)  # no absolute paths


@needs_font
def test_selected_rectangle_path_does_not_look_for_a_neighbouring_page(tmp_path: Path) -> None:
    image, _ = spread("VERTICAL", 2, seed=5, neighbor_side="right")
    path = tmp_path / "spread.png"
    image.save(path)
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), path, image.width, image.height, "p", exclude_neighbor=False)
    assert "neighbor" not in provenance["layout"]


@needs_font
@pytest.mark.parametrize(
    "orientation,columns,variant",
    [("VERTICAL", 1, "clean"), ("VERTICAL", 2, "tilt+3"), ("VERTICAL", 3, "shadow"), ("VERTICAL", 4, "persp+shadow"),
     ("HORIZONTAL", 2, "clean"), ("HORIZONTAL", 3, "tilt-6")],
)
def test_single_pages_keep_all_their_text(orientation: str, columns: int, variant: str, tmp_path: Path) -> None:
    from layout_testdata import VARIANTS

    image = VARIANTS[variant](render_page(orientation, columns, seed=6), 6)
    assert probe(image).neighbor is None
    path = tmp_path / "page.png"
    image.save(path)
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), path, image.width, image.height, "p")
    assert "neighbor" not in provenance["layout"]


@needs_font
def test_a_rule_between_two_equal_columns_is_not_a_neighbouring_page() -> None:
    page = render_page("HORIZONTAL", 2, seed=8)
    ImageDraw.Draw(page).line([(page.width // 2, 40), (page.width // 2 + 6, page.height - 40)], fill=(95, 95, 95), width=4)
    assert probe(page).neighbor is None  # both sides are equally large: ambiguous, so nothing is removed


def test_probe_without_text_finds_no_neighbour() -> None:
    layout = probe(Image.new("RGB", (800, 1000), "white"))
    assert layout.neighbor is None
    assert "neighbor" not in layout.to_json()


@needs_font
def test_dense_small_print_is_not_mistaken_for_a_spread() -> None:
    from layout_testdata import random_pages

    checked = 0
    for seeds in ((5, 6, 7), (20, 21, 22)):  # the second set held a page whose text column scored 0.18
        for name, image, _, _ in random_pages(seeds):
            if "-f16-" in name or "-f20-" in name:  # text columns of small print give the strongest false ridges
                assert probe(image).neighbor is None, name
                checked += 1
    assert checked >= 6


# ---------------------------------------------------------------- ORQ-04: false positives and safety nets


def _rule(page: Image.Image, fraction: float, gray: int = 30, width: int = 3) -> Image.Image:
    w, h = page.size
    x = int(w * fraction)
    ImageDraw.Draw(page).line([(x, int(0.04 * h)), (x + 4, int(0.96 * h))], fill=(gray,) * 3, width=width)
    return page


@needs_font
@pytest.mark.parametrize("fraction,gray,width", [(0.25, 30, 3), (0.25, 30, 2), (0.7, 120, 3)])
def test_printed_rule_on_a_single_vertical_page_is_not_a_crease(fraction: float, gray: int, width: int) -> None:
    layout = probe(_rule(render_page("VERTICAL", 2, seed=11), fraction, gray, width))
    assert layout.neighbor is None and layout.rejected_neighbor is None
    assert layout.evidence["neighborSearch"]["reason"]  # the reason is kept


@needs_font
def test_rule_between_unequal_horizontal_columns_is_not_a_crease() -> None:
    narrow, wide, h = 420, 1240, 1754
    page = Image.new("RGB", (narrow + wide, h), (250, 250, 250))
    page.paste(render_page("HORIZONTAL", 1, seed=12, size=(narrow, h), font_px=20), (0, 0))
    page.paste(render_page("HORIZONTAL", 1, seed=13, size=(wide, h), font_px=26), (narrow, 0))
    ImageDraw.Draw(page).line([(narrow, 60), (narrow + 2, h - 60)], fill=(30, 30, 30), width=3)  # the smaller side is 25%
    assert probe(page).neighbor is None


@needs_font
@pytest.mark.parametrize("fraction", [0.25, 0.75])
def test_soft_fold_line_at_a_quarter_of_a_single_page_is_not_a_crease(fraction: float) -> None:
    page = render_page("VERTICAL", 2, seed=14)
    w, h = page.size
    x = int(w * fraction)
    draw = ImageDraw.Draw(page)
    for k in range(10):
        draw.line([(x - k, 0), (x - k + 4, h)], fill=(250 - int(14 * (1 - k / 10)),) * 3, width=1)
    draw.line([(x, 0), (x + 4, h)], fill=(185,) * 3, width=2)
    assert probe(page).neighbor is None


@needs_font
def test_too_much_ink_beyond_the_crease_means_nothing_is_left_out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    image, crease = spread("VERTICAL", 2, seed=5, neighbor_side="right")
    path = tmp_path / "spread.png"
    image.save(path)
    monkeypatch.setattr(lp, "NEIGHBOR_MAX_INK_SHARE", 0.05)  # the neighbour holds about a quarter of the ink
    layout = probe(image)
    assert layout.neighbor is None and layout.rejected_neighbor is not None
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), path, image.width, image.height, "p")
    record = provenance["layout"]["neighbor"]
    assert record["excluded"] is False and record["reason"] == "neighbor ink share too large"
    assert provenance["layout"]["neighborSearch"] == "neighbor ink share too large"
    assert provenance["layout"]["mode"] == "per-band"
    assert max(b["offset"][0] + b["size"][0] for b in provenance["layout"]["bands"]) > (crease + 0.1) * image.width  # not clipped


@needs_font
def test_accepted_crease_records_its_numbers(tmp_path: Path) -> None:
    image, _ = spread("VERTICAL", 2, seed=5, neighbor_side="right")
    path = tmp_path / "spread.png"
    image.save(path)
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), path, image.width, image.height, "p")
    record = provenance["layout"]["neighbor"]
    assert record["excluded"] is True and "reason" not in record
    assert 0 < record["inkShare"] < 0.4 and record["valley"] > 0.1 and record["sideContrast"] >= 0.05
    assert record["windows"]["left"] >= 12 and record["windows"]["right"] >= 12 and record["score"] >= 0.15
    assert "neighborSearch" not in provenance["layout"]


def _fake_layout(neighbor: object, bands: int = 2):  # type: ignore[no-untyped-def]
    from types import SimpleNamespace

    return SimpleNamespace(
        orientation="VERTICAL", columns=bands, confidence=0.9, skew_degrees=0.0, original_size=(400, 800),
        evidence={}, neighbor=neighbor, rejected_neighbor=None, work_size=(1000, 1000),
        to_json=lambda: {"orientation": "VERTICAL", "columns": bands, "confidence": 0.9, "skewDegrees": 0.0},
        neighbor_json=lambda n=None: {"side": "right", "excluded": True, "top": {"x": 0.7, "y": 0.1}, "bottom": {"x": 0.7, "y": 0.9}},
    )


def test_split_failure_never_records_the_neighbour_as_excluded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    monkeypatch.setattr(lp, "probe", lambda source, **kwargs: _fake_layout(object()))

    def broken(source, layout):  # type: ignore[no-untyped-def]
        raise ValueError(str(tmp_path))

    monkeypatch.setattr(lp, "split_bands_with_offsets", broken)
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    calls: list[str] = []
    regions, provenance = recognize_page(lambda p, w, h, i: (calls.append(i) or [], {"engine": "fake"}), page, 400, 800, "p")
    layout = provenance["layout"]
    assert layout["mode"] == "whole-page" and layout["reason"] == "split failed: ValueError"
    assert layout["neighbor"]["excluded"] is False and layout["neighbor"]["reason"] == "split failed: ValueError"
    assert calls == ["p"]
    assert str(tmp_path) not in json.dumps(provenance, ensure_ascii=False)


def test_neighbour_record_failure_does_not_block_ocr(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    layout = _fake_layout(object())

    def boom(n=None):  # type: ignore[no-untyped-def]
        raise RuntimeError("x")

    layout.neighbor_json = boom
    monkeypatch.setattr(lp, "probe", lambda source, **kwargs: layout)
    monkeypatch.setattr(lp, "split_bands_with_offsets", lambda source, lay: [
        (Image.new("RGB", (400, 400), "white"), (0, 0)), (Image.new("RGB", (400, 400), "white"), (0, 400))])
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), page, 400, 800, "p")
    assert provenance["layout"]["mode"] == "per-band" and "neighbor" not in provenance["layout"]


def _real_layout(orientation: str, neighbor: bool = True):  # type: ignore[no-untyped-def]
    from marginalia_reviewer.layout_probe import Layout, Neighbor

    n = Neighbor("right", 700.0, 700.0, 100.0, 900.0, 0.3, 1.0, {"left": {"windows": 40}, "right": {"windows": 20}, "inkShare": 0.2}) if neighbor else None
    return Layout(orientation, 2, 0.9, 0.0, {"linePitch": 24.0}, [], 1.0, (1000, 1000), (400, 800), n)


@pytest.mark.parametrize("orientation", ["VERTICAL", "HORIZONTAL"])
def test_band_images_clipped_to_nothing_are_dropped_and_numbers_closed_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, orientation: str) -> None:
    import marginalia_reviewer.layout_probe as lp

    layout = _real_layout(orientation)
    monkeypatch.setattr(lp, "probe", lambda source, **kwargs: layout)
    widths = [300, 12, 280]  # the middle one is a sliver: less than three line pitches wide
    monkeypatch.setattr(lp, "split_bands_with_offsets", lambda source, lay: [
        (Image.new("RGB", (w, 200), "white"), (0, i * 200)) for i, w in enumerate(widths)])
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    seen: list[tuple[str, tuple[int, int]]] = []

    def fake(source: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
        seen.append((page_id, (width, height)))
        return [{"id": "r", "left": 0.0, "top": 0.0, "right": 1.0, "bottom": 1.0, "text": "あ"}], {"engine": "fake"}

    regions, provenance = recognize_page(fake, page, 400, 800, "p")
    info = provenance["layout"]
    assert [i for i, _ in seen] == ["p:band:1", "p:band:2"] and [s for _, s in seen] == [(300, 200), (280, 200)]
    assert [b["band"] for b in info["bands"]] == [1, 2] and sorted({r["band"] for r in regions}) == [1, 2]
    assert info["droppedBands"] == [{"band": 2, "size": [12, 200], "reason": "narrow after clipping at the crease"}]
    assert info["neighbor"]["excluded"] is True


def test_too_few_bands_left_falls_back_to_the_unclipped_read(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import marginalia_reviewer.layout_probe as lp

    layout = _real_layout("HORIZONTAL")
    monkeypatch.setattr(lp, "probe", lambda source, **kwargs: layout)

    def split(source, lay):  # type: ignore[no-untyped-def]
        widths = [300, 6] if lay.neighbor is not None else [300, 250]
        return [(Image.new("RGB", (w, 200), "white"), (0, i * 200)) for i, w in enumerate(widths)]

    monkeypatch.setattr(lp, "split_bands_with_offsets", split)
    page = tmp_path / "page.jpg"
    Image.new("RGB", (400, 800), "white").save(page, format="JPEG")
    _, provenance = recognize_page(lambda *a: ([], {"engine": "fake"}), page, 400, 800, "p")
    info = provenance["layout"]
    assert [b["size"][0] for b in info["bands"]] == [300, 250] and "droppedBands" not in info
    assert info["neighbor"]["excluded"] is False and info["neighbor"]["reason"] == "too few 段 left after the crease"


@needs_font
def test_text_close_to_the_crease_is_still_left_out_and_the_crops_are_white_beyond_it(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The neighbouring page's text starts almost at the crease (a narrow gutter margin). With the crop
    clip switched off, the picture the engine receives must be white beyond the crease; with the search
    off it is not (so the check can fail)."""
    import marginalia_reviewer.layout_probe as lp

    image, crease = spread("VERTICAL", 2, seed=9, neighbor_side="right", gutter_trim=70)
    path = tmp_path / "spread.png"
    image.save(path)
    monkeypatch.setattr(lp, "_clip_to_crease", lambda px, neighbor, factor: px)
    crease_px = crease * image.width

    def beyond(exclude: bool) -> tuple[int, int]:
        darkest, wide = [], []

        def fake(source: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
            with Image.open(source) as crop:
                grey = np.asarray(crop.convert("L"))
            wide.append(width)
            darkest.append(grey)
            return [], {"engine": "fake"}

        _, provenance = recognize_page(fake, path, image.width, image.height, "p", exclude_neighbor=exclude)
        low = 255
        for grey, band in zip(darkest, provenance["layout"]["bands"]):
            start = int(crease_px + 14 - band["offset"][0])  # clear of the slanted line itself
            if start < grey.shape[1]:
                low = min(low, int(grey[:, start:].min()))
        return low, max(wide)

    white_low, _ = beyond(True)
    plain_low, plain_width = beyond(False)
    assert plain_width > crease_px + 100  # the crop does reach the neighbour
    assert plain_low < 100  # ... and holds its text when nothing is left out
    assert white_low >= 245  # with the crease found, nothing but white is beyond it


@needs_font
@pytest.mark.parametrize("degrees,side", [(5, "right"), (-5, "right"), (5, "left"), (-5, "left")])
def test_tilted_spread_crease_and_crops_are_in_the_right_place(tmp_path: Path, degrees: float, side: str) -> None:
    import math

    image, crease = spread("VERTICAL", 2, seed=7, neighbor_side=side)
    w, h = image.size
    tilted = tilt(image, degrees)
    tw, th = tilted.size
    path = tmp_path / "tilted.png"
    tilted.save(path)
    layout = probe(tilted)
    assert layout.neighbor is not None and layout.neighbor.side == side
    record = layout.neighbor_json()
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))

    def source_x(point: dict[str, float]) -> tuple[float, float]:  # tilted-page share -> source pixel, undoing PIL's rotate
        dx, dy = point["x"] * tw - tw / 2, point["y"] * th - th / 2
        return w / 2 + dx * c - dy * s, h / 2 + dx * s + dy * c

    for point in (record["top"], record["bottom"]):
        x, y = source_x(point)
        expected = crease * w - 7 + 14 * (y / h)  # the synthetic crease slants by 14 px
        assert abs(x - expected) < 0.03 * w, (point, x, expected)
    # every region mapped back from a crop stays on the page's own side of the crease
    full = [{"id": "r", "left": 0.0, "top": 0.0, "right": 1.0, "bottom": 1.0, "text": "あ"}]
    regions, _ = recognize_page(lambda *a: (full, {"engine": "fake"}), path, tw, th, "p")
    plain, _ = recognize_page(lambda *a: (full, {"engine": "fake"}), path, tw, th, "p", exclude_neighbor=False)
    ends = [((crease * w) - w / 2) * c + (yy - h / 2) * s + tw / 2 for yy in (0, h)]  # crease x in the tilted picture, top / bottom
    limit = max(ends) / tw
    floor = min(ends) / tw
    if side == "right":
        assert max(r["right"] for r in regions) <= limit + 0.07
        assert max(r["right"] for r in plain) > limit + 0.12
    else:
        assert min(r["left"] for r in regions) >= floor - 0.07
        assert min(r["left"] for r in plain) < floor - 0.12
