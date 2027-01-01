"""ORQ-03: scoring unit tests (synthetic random kana/kanji only) and the env-gated real-photo run."""
from __future__ import annotations

import json
import os
import random
from pathlib import Path

import pytest

from marginalia_reviewer.orq_eval import (
    EXTRA_MAX,
    RECALL_MIN,
    judge,
    lcs_length,
    normalize_text,
    classify_lines,
    count_neighbor_lines,
    extra_report,
    load_neighbors,
    orq04_verdict,
    matched_output_flags,
    overall_verdict,
    run,
    score_text,
)

POOL = "あいうえおかきくけこさしすせそたちつてと山川海空花鳥風月雨雪"


def rand(n: int, seed: int) -> str:
    rng = random.Random(seed)
    return "".join(rng.choice(POOL) for _ in range(n))


# ORQ-03
def test_normalize_drops_space_punctuation_and_brackets() -> None:
    assert normalize_text("あ い\nう、え。「お」（か）・き") == "あいうえおかき"
    assert normalize_text("ＡＢ１") == "AB1"  # NFKC


def test_lcs_matches_reference_dp() -> None:
    def slow(a: str, b: str) -> int:
        prev = [0] * (len(b) + 1)
        for x in a:
            cur = [0]
            for j, y in enumerate(b, 1):
                cur.append(prev[j - 1] + 1 if x == y else max(prev[j], cur[j - 1]))
            prev = cur
        return prev[-1]

    for seed in range(20):
        a, b = rand(40 + seed, seed), rand(35 + seed, seed + 100)
        assert lcs_length(a, b) == slow(a, b)
    assert lcs_length("", "あ") == 0


def test_perfect_and_empty_scores() -> None:
    text = rand(60, 1)
    s = score_text(text, text)
    assert (s["recall"], s["extra"], s["firstMismatch"]) == (1.0, 0.0, None)
    assert score_text(text, "")["recall"] == 0.0


def test_reading_order_is_kept_and_extra_is_measured() -> None:
    a, b = rand(50, 2), rand(50, 3)
    swapped = score_text(a + b, b + a)  # blocks swapped: only one block can be matched in order
    assert swapped["recall"] <= 0.55
    padded = score_text(a, a + rand(10, 4))  # 10 stray characters appended
    assert padded["recall"] == 1.0
    assert padded["extra"] == pytest.approx(1 - 50 / 60, abs=1e-3)
    assert padded["firstMismatch"]["position"] == 50


def test_punctuation_differences_do_not_count() -> None:
    a = rand(30, 5)
    noisy = "「" + a[:10] + "、 " + a[10:] + "。」\n"
    assert score_text(a, noisy)["recall"] == 1.0


def test_threshold_judgement() -> None:
    assert judge(RECALL_MIN, EXTRA_MAX) == "PASS"
    assert judge(RECALL_MIN - 0.001, 0.0) == "FAIL"
    assert judge(1.0, EXTRA_MAX + 0.001) == "FAIL"


def row(mode: str, verdict: str) -> dict:
    return {"wholePage": {"layout": {"mode": mode}, "verdict": verdict}}


def test_overall_verdict_needs_per_band_everywhere() -> None:
    assert overall_verdict([row("per-band", "PASS")] * 4) == "PASS"
    assert overall_verdict([row("per-band", "PASS")] * 3 + [row("whole-page", "PASS")]) == "FAIL"
    assert overall_verdict([row("per-band", "PASS")] * 3 + [row("per-band", "FAIL")]) == "FAIL"
    assert overall_verdict([row("per-band", "PASS"), {"status": "NOT VERIFIED"}]) == "NOT VERIFIED"
    assert overall_verdict([]) == "NOT VERIFIED"


def test_missing_engine_is_not_verified(tmp_path: Path) -> None:
    (tmp_path / "p1.txt").write_text(rand(10, 6), encoding="utf-8")
    from PIL import Image

    Image.new("RGB", (40, 60), "white").save(tmp_path / "p1.jpg")
    bad = tmp_path / "missing.json"
    result = run(tmp_path, (0.1, 0.1, 0.9, 0.9), bad, report=lambda _line: None)
    assert result["status"] == "NOT VERIFIED"
    assert result["reason"].startswith("engine unavailable")


@pytest.mark.skipif(not os.environ.get("MAGINALIA_ORQ_EVAL_DIR"), reason="MAGINALIA_ORQ_EVAL_DIR is not set")
def test_real_photos_through_the_reviewer_ocr_path() -> None:
    folder = Path(os.environ["MAGINALIA_ORQ_EVAL_DIR"])
    result = run(folder, (0.15, 0.10, 0.95, 0.90), None, report=lambda _line: None)
    (folder / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    if result["status"] == "NOT VERIFIED":
        pytest.skip(result.get("reason", "engine or page could not be read"))
    assert result["status"] in {"PASS", "FAIL"}  # the measurement itself is the deliverable, not a gate


def region(text: str, left: float, top: float, right: float, bottom: float) -> dict:
    return {"text": text, "left": left, "top": top, "right": right, "bottom": bottom, "kind": "LINE"}


def test_matched_flags_follow_the_alignment() -> None:
    flags = matched_output_flags("あいう", "あxいう")
    assert flags == [True, False, True, True]


def test_extra_lines_are_flagged_and_summarised() -> None:
    a, b, junk = rand(12, 7), rand(12, 8), "ABC12"
    # vertical lines read right to left: x order b-line, junk (near the left edge), a-line
    regions = [region(a, 0.7, 0.1, 0.75, 0.9), region(b, 0.5, 0.1, 0.55, 0.9), region(junk, 0.02, 0.1, 0.06, 0.9)]
    lines = classify_lines(a + b, regions, "VERTICAL")
    assert [line["extra"] for line in lines] == [False, False, True]
    extras, summary = extra_report(lines)
    assert summary == {"extraLines": 1, "extraChars": 5, "edgeLines": 1, "edgeChars": 5, "centreLines": 0, "centreChars": 0}
    assert extras[0]["classes"] == {"kana": 0, "kanji": 0, "digit": 2, "latin": 3, "symbol": 0}
    assert "text" not in extras[0]


# ORQ-04
def test_neighbor_lines_are_counted_beyond_the_boundary_only() -> None:
    regions = [
        {"left": 0.10, "right": 0.14, "text": rand(8, 1)},  # centre 0.12, near side
        {"left": 0.80, "right": 0.84, "text": rand(5, 2)},  # beyond a right-hand boundary at 0.75
        {"left": 0.90, "right": 0.94, "text": " \n"},  # blank text is not a line
        {"left": 0.70, "right": 0.76, "text": rand(3, 3)},  # centre 0.73 stays
    ]
    assert count_neighbor_lines(regions, "right", 0.75) == {"side": "right", "gutterX": 0.75, "lines": 1, "chars": 5}
    assert count_neighbor_lines(regions, "left", 0.25)["lines"] == 1  # only the line centred at 0.12


def test_orq04_verdict_needs_a_boundary_for_every_page(tmp_path: Path) -> None:
    clean = {"wholePage": {"neighborLines": {"lines": 0, "chars": 0}}}
    dirty = {"wholePage": {"neighborLines": {"lines": 2, "chars": 9}}}
    unknown = {"wholePage": {"neighborLines": None}}
    assert orq04_verdict([clean, clean]) == "PASS"
    assert orq04_verdict([clean, dirty]) == "FAIL"
    assert orq04_verdict([clean, unknown]) == "NOT VERIFIED"
    assert orq04_verdict([]) == "NOT VERIFIED"
    assert orq04_verdict([{"status": "NOT VERIFIED"}]) == "NOT VERIFIED"
    (tmp_path / "pages.json").write_text(json.dumps({
        "_note": "x", "a": {"neighborSide": "left", "gutterX": 0.2}, "b": {"neighborSide": "up", "gutterX": 0.2}, "c": {"neighborSide": "right"},
    }), encoding="utf-8")
    assert load_neighbors(tmp_path) == ({"a": {"neighborSide": "left", "gutterX": 0.2}}, None)
    entries, problem = load_neighbors(tmp_path / "missing")
    assert entries == {} and problem


def test_single_page_entry_needs_nothing_detected_and_a_broken_file_is_not_verified(tmp_path: Path) -> None:
    (tmp_path / "pages.json").write_text(json.dumps({"s": {"neighborSide": "none"}, "t": {"neighborSide": "right", "gutterX": 0.8}}), encoding="utf-8")
    entries, problem = load_neighbors(tmp_path)
    assert problem is None and entries["s"] == {"neighborSide": "none"}
    quiet = {"wholePage": {"neighborLines": {"side": "none", "lines": 0, "chars": 0, "detected": False, "excluded": False}}}
    found = {"wholePage": {"neighborLines": {"side": "none", "lines": 0, "chars": 0, "detected": True, "excluded": False}}}
    assert orq04_verdict([quiet]) == "PASS" and orq04_verdict([found]) == "FAIL"
    for text in ("[1, 2]", "{not json", '"x"', "null"):
        (tmp_path / "pages.json").write_text(text, encoding="utf-8")
        assert load_neighbors(tmp_path)[0] == {} and load_neighbors(tmp_path)[1]
    (tmp_path / "pages.json").write_text(json.dumps({"a": [1], "b": {"neighborSide": "right", "gutterX": True}}), encoding="utf-8")
    assert load_neighbors(tmp_path) == ({}, None)  # unusable entries are skipped: those pages are NOT VERIFIED
