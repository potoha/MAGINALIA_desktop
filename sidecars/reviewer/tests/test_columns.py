# 仕様: REV-14, REV-15, REV-16
from marginalia_reviewer.candidates import ocr_columns, ocr_transcription
from marginalia_reviewer.columns import detect_columns, order_regions


def r(left, top, right, bottom, text):
    return {"left": left, "top": top, "right": right, "bottom": bottom, "kind": "LINE", "text": text}


def text(regions, orientation):
    return "".join(x["text"] for x in order_regions(regions, orientation)[0])


def two_column_horizontal():
    # Left lines sit at y .10/.30/.50, right lines at y .20/.40/.60: pure y-sorting interleaves them.
    return [
        r(.08, .10, .45, .16, "L1"), r(.55, .20, .92, .26, "R1"),
        r(.08, .30, .45, .36, "L2"), r(.55, .40, .92, .46, "R2"),
        r(.08, .50, .45, .56, "L3"), r(.55, .60, .92, .66, "R3"),
    ]


def test_single_column_horizontal_is_plain_top_to_bottom() -> None:
    regions = [r(.1, .5, .9, .56, "B"), r(.1, .1, .9, .16, "A"), r(.1, .8, .8, .86, "C")]
    assert order_regions(regions, "HORIZONTAL")[1] == 1
    assert text(regions, "HORIZONTAL") == "ABC"


def test_two_column_horizontal_reads_left_column_first() -> None:
    regions = two_column_horizontal()
    assert sorted(regions, key=lambda x: (x["top"], x["left"]))[1]["text"] == "R1"  # y-sort would be wrong
    assert detect_columns(regions, "HORIZONTAL") == 2
    assert text(regions, "HORIZONTAL") == "L1L2L3R1R2R3"
    assert ocr_transcription(regions, "HORIZONTAL") == "L1L2L3R1R2R3"
    assert ocr_columns(regions, "HORIZONTAL") == 2


def test_three_column_horizontal() -> None:
    regions = [
        r(.68, .10, .95, .16, "C1"), r(.37, .12, .62, .18, "B1"), r(.05, .15, .31, .21, "A1"),
        r(.68, .30, .95, .36, "C2"), r(.37, .32, .62, .38, "B2"), r(.05, .35, .31, .41, "A2"),
    ]
    assert detect_columns(regions, "HORIZONTAL") == 3
    assert text(regions, "HORIZONTAL") == "A1A2B1B2C1C2"


def test_two_dan_vertical_reads_upper_dan_right_to_left_then_lower() -> None:
    regions = [
        r(.10, .55, .20, .92, "d2"), r(.30, .55, .40, .92, "d1"),  # lower 段 (left -> right on page)
        r(.10, .05, .20, .42, "b2"), r(.30, .05, .40, .42, "b1"),
        r(.60, .05, .70, .42, "a1"), r(.80, .05, .90, .42, "a0"),
        r(.60, .55, .70, .92, "c2"), r(.80, .55, .90, .92, "c1"),
    ]
    assert detect_columns(regions, "VERTICAL") == 2
    assert text(regions, "VERTICAL") == "a0a1b1b2c1c2d1d2"


def test_vertical_full_height_lines_stay_single_dan() -> None:
    regions = [r(.72, .05, .83, .95, "右"), r(.38, .05, .49, .95, "中"), r(.05, .05, .16, .95, "左")]
    assert detect_columns(regions, "VERTICAL") == 1
    assert text(regions, "VERTICAL") == "右中左"


def test_spanning_title_first_and_footer_last() -> None:
    regions = [
        r(.05, .93, .95, .97, "FOOT"),
        *two_column_horizontal(),
        r(.05, .02, .95, .07, "TITLE"),
    ]
    assert detect_columns(regions, "HORIZONTAL") == 2
    assert text(regions, "HORIZONTAL") == "TITLEL1L2L3R1R2R3FOOT"


def test_tiny_gap_is_single_column() -> None:
    regions = [
        r(.08, .10, .49, .16, "L1"), r(.52, .20, .92, .26, "R1"),  # gap 3% < 4%
        r(.08, .30, .49, .36, "L2"), r(.52, .40, .92, .46, "R2"),
    ]
    assert detect_columns(regions, "HORIZONTAL") == 1
    assert text(regions, "HORIZONTAL") == "L1R1L2R2"


def test_lone_outlier_does_not_make_a_column() -> None:
    regions = [r(.08, .1 + .1 * i, .45, .16 + .1 * i, f"L{i}") for i in range(7)] + [r(.55, .20, .92, .26, "R1")]
    assert detect_columns(regions, "HORIZONTAL") == 1


def test_empty_and_single_region() -> None:
    assert order_regions([], "HORIZONTAL") == ([], 1)
    one = [r(.1, .1, .5, .2, "x")]
    assert order_regions(one, "VERTICAL") == (one, 1)
    assert ocr_columns([], "UNKNOWN") == 1


import random

import pytest


def old_key(orientation):
    if orientation == "VERTICAL":
        return lambda x: (-x["right"], x["top"])
    return lambda x: (x["top"], x["left"])


def test_outlier_page_number_does_not_merge_real_columns() -> None:
    regions = []
    for i in range(3):
        y = .10 + .12 * i
        regions += [r(.05, y, .31, y + .06, f"A{i}"), r(.37, y, .62, y + .06, f"B{i}"), r(.68, y, .85, y + .06, f"C{i}")]
    regions.append(r(.93, .50, .97, .56, "PN"))
    ordered, n = order_regions(regions, "HORIZONTAL")
    assert n == 3
    assert "".join(x["text"] for x in ordered) == "A0A1A2B0B1B2C0C1C2PN"


@pytest.mark.parametrize("orientation", ["HORIZONTAL", "VERTICAL"])
def test_single_column_pages_match_old_order(orientation) -> None:
    if orientation == "VERTICAL":
        regions = [r(.80 - .09 * i, .05, .88 - .09 * i, .95, f"v{i}") for i in range(8)]
    else:
        regions = [r(.1, .08 + .1 * i, .9 - .01 * i, .14 + .1 * i, f"h{i}") for i in range(8)]
    random.Random(1).shuffle(regions)
    ordered, n = order_regions(regions, orientation)
    assert n == 1
    assert ordered == sorted(regions, key=old_key(orientation))


@pytest.mark.parametrize("orientation", ["HORIZONTAL", "VERTICAL"])
def test_random_single_column_layouts_match_old_order(orientation) -> None:
    rng = random.Random(20240601)
    for _ in range(200):
        count = rng.randint(4, 12)
        regions = []
        for i in range(count):
            if orientation == "VERTICAL":
                right = .9 - i * (.8 / count) - rng.uniform(0, .01)
                regions.append(r(right - .06, rng.uniform(.03, .1), right, rng.uniform(.8, .97), str(i)))
            else:
                top = .05 + i * (.88 / count) + rng.uniform(0, .01)
                regions.append(r(rng.uniform(.05, .15), top, rng.uniform(.6, .9), top + .04, str(i)))
        rng.shuffle(regions)
        ordered, n = order_regions(regions, orientation)
        assert n == 1
        assert ordered == sorted(regions, key=old_key(orientation))


def test_input_permutation_is_deterministic() -> None:
    regions = two_column_horizontal() + [r(.05, .02, .95, .07, "T")]
    expected = text(regions, "HORIZONTAL")
    rng = random.Random(7)
    for _ in range(20):
        shuffled = regions[:]
        rng.shuffle(shuffled)
        assert text(shuffled, "HORIZONTAL") == expected


def _two_cols(gap):
    mid = .5
    return [
        r(.08, y, mid - gap / 2, y + .05, f"L{i}") for i, y in enumerate((.1, .3, .5))
    ] + [r(mid + gap / 2, y, .92, y + .05, f"R{i}") for i, y in enumerate((.2, .4, .6))]


def test_gap_threshold_margins() -> None:
    assert detect_columns(_two_cols(.02), "HORIZONTAL") == 1
    assert detect_columns(_two_cols(.07), "HORIZONTAL") == 2


def test_spanning_width_threshold_margins() -> None:
    base = two_column_horizontal()
    wide = base + [r(.05, .02, .85, .07, "T")]  # width .80 -> spanning
    narrow = base + [r(.20, .02, .80, .07, "T")]  # width .60 -> body, bridges the gap
    assert detect_columns(wide, "HORIZONTAL") == 2
    assert text(wide, "HORIZONTAL").startswith("T")
    assert detect_columns(narrow, "HORIZONTAL") == 1


def test_vertical_spanning_head_and_tail() -> None:
    regions = [
        r(.05, .02, .95, .06, "HEAD"), r(.05, .94, .95, .98, "TAIL"),
        r(.60, .10, .70, .42, "a1"), r(.80, .10, .90, .42, "a0"),
        r(.10, .10, .20, .42, "b2"), r(.30, .10, .40, .42, "b1"),
        r(.60, .55, .70, .90, "c1"), r(.80, .55, .90, .90, "c0"),
        r(.10, .55, .20, .90, "d2"), r(.30, .55, .40, .90, "d1"),
    ]
    assert detect_columns(regions, "VERTICAL") == 2
    assert text(regions, "VERTICAL") == "HEADa0a1b1b2c0c1d1d2TAIL"


def test_column_kind_regions_mixed_in() -> None:
    regions = two_column_horizontal()
    regions[1] = {**regions[1], "kind": "COLUMN"}
    assert text(regions, "HORIZONTAL") == "L1L2L3R1R2R3"


def test_missing_field_falls_back_to_old_order() -> None:
    regions = two_column_horizontal()
    del regions[0]["right"]
    ordered, n = order_regions(regions, "HORIZONTAL")
    assert n == 1
    assert ordered == sorted(regions, key=old_key("HORIZONTAL"))
