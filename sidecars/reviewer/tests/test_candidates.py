import random

from marginalia_reviewer.candidates import (
    annotation_candidates,
    capture_ocr_candidates,
    detect_ocr_orientation,
    ocr_transcription,
    resolve_ocr_orientation,
)


def test_intersection_reading_order_sentence_and_labels() -> None:
    regions = [
        {"left": .1, "top": .1, "right": .9, "bottom": .2, "text": "序章"},
        {"left": .1, "top": .3, "right": .9, "bottom": .4, "text": "前の文。"},
        {"left": .1, "top": .5, "right": .9, "bottom": .6, "text": "重要な文。"},
        {"left": .1, "top": .7, "right": .9, "bottom": .8, "text": "次の文。"},
        {"left": .45, "top": .9, "right": .55, "bottom": .98, "text": "12"},
    ]
    stroke = [{"x": .05, "y": .55}, {"x": .95, "y": .55}]

    result = annotation_candidates(stroke, regions, "HORIZONTAL")

    assert result == {
        "quote": "重要な文。",
        "contextBefore": "前の文。",
        "contextAfter": "次の文。",
        "pageLabel": "12",
        "chapterLabel": "序章",
    }


def test_capture_candidate_uses_crop_ocr_in_vertical_reading_order() -> None:
    # These are crop-local OCR regions. The original page's full-height
    # columns are deliberately not passed here: they cannot define Quote.
    regions = [
        {"left": .10, "top": .0, "right": .30, "bottom": 1.0, "text": "左側の選択文字"},
        {"left": .70, "top": .0, "right": .90, "bottom": 1.0, "text": "右側の選択文字"},
    ]
    result = capture_ocr_candidates(regions, "VERTICAL")
    assert result["quote"] == "右側の選択文字左側の選択文字"
    assert ocr_transcription(regions, "VERTICAL") == "右側の選択文字左側の選択文字"


def test_ocr_orientation_auto_detects_columns_and_does_not_default_unknown_to_horizontal() -> None:
    vertical_regions = [
        {"left": .05, "top": .05, "right": .16, "bottom": .95, "kind": "LINE", "text": "左列"},
        {"left": .72, "top": .05, "right": .83, "bottom": .95, "kind": "LINE", "text": "右列"},
        {"left": .38, "top": .05, "right": .49, "bottom": .95, "kind": "LINE", "text": "中央列"},
    ]
    horizontal_regions = [
        {"left": .05, "top": .65, "right": .95, "bottom": .76, "kind": "LINE", "text": "下の行"},
        {"left": .05, "top": .15, "right": .95, "bottom": .26, "kind": "LINE", "text": "上の行"},
    ]

    assert detect_ocr_orientation(vertical_regions) == "VERTICAL"
    assert ocr_transcription(vertical_regions, detect_ocr_orientation(vertical_regions)) == "右列中央列左列"
    assert detect_ocr_orientation(horizontal_regions) == "HORIZONTAL"
    assert ocr_transcription(horizontal_regions, detect_ocr_orientation(horizontal_regions)) == "上の行下の行"
    assert resolve_ocr_orientation("AUTO", None, []) == "UNKNOWN"
    assert ocr_transcription([], "UNKNOWN") == ""
    assert resolve_ocr_orientation("AUTO", "HORIZONTAL", vertical_regions) == "HORIZONTAL"
    assert resolve_ocr_orientation("VERTICAL", "HORIZONTAL", horizontal_regions) == "VERTICAL"
    assert resolve_ocr_orientation("AUTO", None, vertical_regions, "HORIZONTAL") == "HORIZONTAL"
    assert resolve_ocr_orientation("AUTO", "VERTICAL", horizontal_regions, "HORIZONTAL") == "VERTICAL"
    assert resolve_ocr_orientation("HORIZONTAL", "VERTICAL", vertical_regions, "VERTICAL") == "HORIZONTAL"


# ---------------------------------------------------------------- ORQ-07: breaks in the full-page transcription


def _random_text(rng: random.Random, length: int) -> str:
    """Random hiragana / CJK characters: tests never use a real passage."""
    return "".join(chr(rng.choice((rng.randrange(0x3041, 0x3094), rng.randrange(0x4E00, 0x4F80)))) for _ in range(length))


def _banded_page(rng: random.Random) -> tuple[list[dict], dict[str, str]]:
    """Vertical page, two 段 (upper band 1, lower band 2), two lines each, right line first."""
    texts = {key: _random_text(rng, rng.randrange(5, 15)) for key in ("1r", "1l", "2r", "2l")}
    regions = [
        {"id": "a", "band": 1, "left": .60, "top": .05, "right": .80, "bottom": .45, "kind": "LINE", "text": texts["1r"]},
        {"id": "b", "band": 1, "left": .20, "top": .05, "right": .40, "bottom": .45, "kind": "LINE", "text": texts["1l"]},
        {"id": "c", "band": 2, "left": .60, "top": .55, "right": .80, "bottom": .95, "kind": "LINE", "text": texts["2r"]},
        {"id": "d", "band": 2, "left": .20, "top": .55, "right": .40, "bottom": .95, "kind": "LINE", "text": texts["2l"]},
    ]
    return regions, texts


def test_transcription_default_joins_lines_without_any_break() -> None:
    regions, texts = _banded_page(random.Random(70))
    # The default is what quotes are made of (D-ORQ-06): no separator even between 段.
    assert ocr_transcription(regions, "VERTICAL") == texts["1r"] + texts["1l"] + texts["2r"] + texts["2l"]
    assert "\n" not in ocr_transcription(regions, "VERTICAL")


def test_transcription_breaks_put_a_blank_line_between_dan_only() -> None:
    regions, texts = _banded_page(random.Random(71))
    result = ocr_transcription(list(reversed(regions)), "VERTICAL", breaks=True)
    assert result == texts["1r"] + texts["1l"] + "\n\n" + texts["2r"] + texts["2l"]
    # Lines of one 段 stay joined: only the 段 boundary carries a break.
    assert result.count("\n") == 2


def test_transcription_breaks_keep_a_hand_added_line_inside_its_dan() -> None:
    regions, texts = _banded_page(random.Random(72))
    manual = _random_text(random.Random(73), 4)
    # No "band" on a hand-added line: it joins the 段 that holds its centre (lower 段 here).
    regions.append({"id": "manual", "left": .45, "top": .60, "right": .55, "bottom": .90, "kind": "LINE", "text": manual})
    result = ocr_transcription(regions, "VERTICAL", breaks=True)
    assert result == texts["1r"] + texts["1l"] + "\n\n" + texts["2r"] + manual + texts["2l"]
    assert result.count("\n") == 2


def test_transcription_breaks_skip_blank_lines_and_empty_dan() -> None:
    regions, texts = _banded_page(random.Random(74))
    regions.append({"id": "blank", "band": 3, "left": .45, "top": .96, "right": .55, "bottom": .99, "kind": "LINE", "text": "  "})
    assert ocr_transcription(regions, "VERTICAL", breaks=True) == texts["1r"] + texts["1l"] + "\n\n" + texts["2r"] + texts["2l"]


def test_transcription_breaks_leave_a_page_without_dan_numbers_unbroken() -> None:
    # Old format / whole-page reading: lines carry no "band", so nothing says where a 段 ends.
    rng = random.Random(75)
    regions = [{k: v for k, v in region.items() if k != "band"} for region in _banded_page(rng)[0]]
    plain = ocr_transcription(regions, "VERTICAL")
    assert ocr_transcription(regions, "VERTICAL", breaks=True) == plain
    assert "\n" not in plain


def test_transcription_breaks_are_not_inserted_for_unknown_orientation_or_empty_page() -> None:
    regions, _ = _banded_page(random.Random(76))
    assert ocr_transcription(regions, "UNKNOWN", breaks=True) == ""
    assert ocr_transcription([], "VERTICAL", breaks=True) == ""


def test_quote_candidates_never_contain_a_line_break_even_on_a_banded_page() -> None:
    regions, texts = _banded_page(random.Random(77))
    # A stroke through both 段 selects lines from both; the quote must still be the plain concatenation.
    stroke = [{"x": .70, "y": .20}, {"x": .70, "y": .80}]
    quote = annotation_candidates(stroke, regions, "VERTICAL")["quote"]
    assert quote == texts["1r"] + texts["2r"]
    assert "\n" not in quote
    for key in ("quote", "contextBefore", "contextAfter"):
        assert "\n" not in annotation_candidates(stroke, regions, "VERTICAL")[key]
    assert capture_ocr_candidates(regions, "VERTICAL")["quote"] == texts["1r"] + texts["1l"] + texts["2r"] + texts["2l"]


# ---------------------------------------------------------------- ORQ-09: the optional one-line-per-row view


def test_line_breaks_put_each_line_on_its_own_row_and_keep_the_blank_line_between_dan() -> None:
    regions, texts = _banded_page(random.Random(90))
    manual = _random_text(random.Random(91), 4)
    regions.append({"id": "manual", "left": .45, "top": .60, "right": .55, "bottom": .90, "kind": "LINE", "text": manual})
    regions.append({"id": "blank", "band": 2, "left": .05, "top": .55, "right": .10, "bottom": .95, "kind": "LINE", "text": "  "})
    result = ocr_transcription(list(reversed(regions)), "VERTICAL", breaks=True, line_breaks=True)
    assert result == f"{texts['1r']}\n{texts['1l']}\n\n{texts['2r']}\n{manual}\n{texts['2l']}"


def test_line_breaks_work_on_a_page_without_dan_numbers() -> None:
    regions = [{k: v for k, v in region.items() if k != "band"} for region in _banded_page(random.Random(92))[0]]
    lines = ocr_transcription(regions, "VERTICAL", breaks=True, line_breaks=True).split("\n")
    assert len(lines) == len(regions) and "" not in lines
    # Same text in the same order as the transcription with the option off; only the line feeds differ.
    assert "".join(lines) == ocr_transcription(regions, "VERTICAL", breaks=True)


def test_line_breaks_change_nothing_but_line_feeds_and_are_off_by_default() -> None:
    regions, texts = _banded_page(random.Random(93))
    off = ocr_transcription(regions, "VERTICAL", breaks=True)
    assert off == texts["1r"] + texts["1l"] + "\n\n" + texts["2r"] + texts["2l"]
    on = ocr_transcription(regions, "VERTICAL", breaks=True, line_breaks=True)
    assert on.replace("\n", "") == off.replace("\n", "")
    assert "\n" not in capture_ocr_candidates(regions, "VERTICAL")["quote"]
    assert ocr_transcription(regions, "UNKNOWN", breaks=True, line_breaks=True) == ""
    assert ocr_transcription([], "VERTICAL", breaks=True, line_breaks=True) == ""
