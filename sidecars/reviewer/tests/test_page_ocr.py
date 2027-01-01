"""``--ocr-page``: the one-page mode Desktop's knowledge importer uses (#181, OCR-09)."""
# OCR-09: the --ocr-page mode.
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("numpy")

from layout_testdata import find_font, render_page

from marginalia_reviewer import __main__ as cli
from marginalia_reviewer.page_ocr import read_page, run

needs_font = pytest.mark.skipif(find_font() is None, reason="no Japanese font for synthetic pages")


def fake(image_path: Path, width: int, height: int, page_id: str):  # type: ignore[no-untyped-def]
    label = page_id.rsplit(":", 1)[-1]
    return ([{"id": "x", "kind": "LINE", "text": f"{label}-{side}", "left": left, "top": .1, "right": left + .3, "bottom": .9}
             for side, left in (("右", .6), ("左", .1))], {"engine": "fake", "raw": {}})


@needs_font
def test_lines_come_back_one_dan_after_another(tmp_path: Path) -> None:
    page = render_page("VERTICAL", 3, seed=12)
    path = tmp_path / "page.png"
    page.save(path)
    result = read_page(fake, path)
    assert (result["schemaVersion"], result["width"], result["height"]) == (1, page.width, page.height)
    assert result["layout"]["mode"] == "per-band" and result["layout"]["columns"] == 3
    assert [line["text"] for line in result["lines"]] == ["1-右", "1-左", "2-右", "2-左", "3-右", "3-左"]
    assert all(set(line) == {"text", "left", "top", "right", "bottom"} for line in result["lines"])
    json.dumps(result)  # plain JSON values only (no numpy numbers)


@needs_font
def test_single_dan_is_read_whole(tmp_path: Path) -> None:
    path = tmp_path / "page.png"
    render_page("HORIZONTAL", 1, seed=13).save(path)
    result = read_page(fake, path)
    assert result["layout"]["mode"] == "whole-page"
    assert [line["text"] for line in result["lines"]] == ["page-右", "page-左"]


def test_failure_is_an_exit_code_without_output(tmp_path: Path) -> None:
    output = tmp_path / "out.json"
    assert run(tmp_path / "none.png", output, tmp_path / "none.json") == 1
    assert not output.exists()


def test_cli_needs_output_and_config(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "argv", ["marginalia-reviewer", "--ocr-page", "a.png"])
    with pytest.raises(SystemExit) as error:
        cli.main()
    assert error.value.code == 2


def test_box_in_the_square_padding_is_left_out() -> None:
    from marginalia_reviewer.ocr import NdlocrLiteAdapter

    def box(left: float, top: float, right: float, bottom: float) -> dict[str, object]:
        return {"boundingBox": [[left, top], [right, top], [right, bottom], [left, bottom]], "text": "0.00"}

    in_padding = NdlocrLiteAdapter._in_padding
    assert in_padding(box(0, 459, 1025, 1030), 1031, 461)  # the numbers NDLOCR-Lite 1.3.1 gave for one 段
    assert in_padding(box(459, 0, 1030, 1025), 461, 1031)
    assert not in_padding(box(10, 10, 40, 400), 1031, 461)  # on the page
    assert not in_padding(box(0, 300, 1025, 1030), 1031, 461)  # partly on the page: still an error
    assert not in_padding(box(0, 459, 1025, 1400), 1031, 461)  # beyond the padding: still an error
    assert not in_padding({"text": "no box"}, 1031, 461)
