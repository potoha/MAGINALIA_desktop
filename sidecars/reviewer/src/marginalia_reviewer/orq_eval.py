"""ORQ-03 development evaluation: read real page photos through the Reviewer's real OCR
path and score the transcription against a reference text kept outside the repository.

    python -m marginalia_reviewer.orq_eval <folder> [--rect L T R B] [--config ndlocr.json]

The folder holds ``p67.jpg`` + ``p67.txt`` pairs (any ``<name>.jpg|.jpeg|.png`` with a
matching ``<name>.txt``). The reference text is the transcript, one utterance per line.
Nothing from the book text is printed; ``result.json`` (UTF-8) is written into the folder
and may hold short fragments around the first mismatch, so it must stay outside the repo.

Two routes per page, both through the product code:
  whole page : NdlocrLiteAdapter.recognize -> layout_probe.recognize_page (as app.py does)
  selection  : NdlocrLiteAdapter.recognize_selected_region on a normalized rectangle
Scores use text with whitespace, punctuation and brackets removed: recall = LCS / reference
length (reading order kept), extra = 1 - LCS / output length.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import time
import unicodedata
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageOps

from .candidates import capture_ocr_candidates, resolve_ocr_orientation
from .columns import order_regions
from .ocr import (
    NDLOCR_LITE_MANIFEST_EXECUTABLE,
    NDLOCR_LITE_VERSION,
    NDLOCR_MANAGED_BY,
    NdlocrLiteAdapter,
    OcrConfigurationError,
)

RECALL_MIN = 0.90
EXTRA_MAX = 0.05
DEFAULT_RECT = (0.15, 0.10, 0.95, 0.90)  # left, top, right, bottom (normalized)
BOOK_ORIENTATION = "VERTICAL"  # resolve_ocr_orientation(None, "VERTICAL", ...) as for a book set to 縦書き
FRAGMENT_RADIUS = 12
ENGINE_ATTEMPTS = 3
EDGE_FRACTION = 0.12  # a line whose centre is this close to the left/right page edge is an edge candidate
OVERLAY_LONG_SIDE = 1600
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png")
NEIGHBOR_FILE = "pages.json"  # hand-made truth: {"p67": {"neighborSide": "right", "gutterX": 0.745}, ...}


# ---------------------------------------------------------------- scoring (pure)


def normalize_text(text: str) -> str:
    """NFKC, then drop whitespace/newlines, punctuation and brackets (and control/format marks)."""
    out = []
    for ch in unicodedata.normalize("NFKC", text):
        if unicodedata.category(ch)[0] in {"Z", "P", "C"}:
            continue
        out.append(ch)
    return "".join(out)


def lcs_length(a: str, b: str) -> int:
    """Longest common subsequence length (bit-parallel, exact)."""
    if not a or not b:
        return 0
    masks: dict[str, int] = {}
    for index, ch in enumerate(a):
        masks[ch] = masks.get(ch, 0) | (1 << index)
    full = (1 << len(a)) - 1
    v = full
    for ch in b:
        u = v & masks.get(ch, 0)
        v = ((v + u) | (v - u)) & full
    return len(a) - bin(v).count("1")


def first_divergence(truth: str, output: str) -> int | None:
    """Index of the first character where the normalized texts differ (None when one is a prefix of the other)."""
    for index, (x, y) in enumerate(zip(truth, output)):
        if x != y:
            return index
    return None if len(truth) == len(output) else min(len(truth), len(output))


def score_text(truth: str, output: str) -> dict[str, Any]:
    """recall / extra on normalized text; fragments only for the JSON file."""
    t, o = normalize_text(truth), normalize_text(output)
    lcs = lcs_length(t, o)
    recall = lcs / len(t) if t else 0.0
    extra = 1 - lcs / len(o) if o else 0.0
    position = first_divergence(t, o)
    fragment: dict[str, Any] | None = None
    if position is not None:
        lo, hi = max(0, position - FRAGMENT_RADIUS), position + FRAGMENT_RADIUS
        fragment = {"position": position, "truth": t[lo:hi], "output": o[lo:hi]}
    return {
        "truthChars": len(t), "outputChars": len(o), "lcs": lcs,
        "recall": round(recall, 4), "extra": round(extra, 4), "firstMismatch": fragment,
    }


def load_neighbors(folder: Path) -> tuple[dict[str, dict[str, Any]], str | None]:
    """ORQ-04 truth: per page, which side the neighbouring page shows on (``left`` / ``right``, with the
    normalized x of the boundary at mid height, about +-0.02) or ``none`` (a single page: nothing may be
    detected or left out). Returns (entries, problem). A missing, unreadable or malformed file gives no
    entries and a short reason, so the pages are NOT VERIFIED instead of the run failing."""
    path = folder / NEIGHBOR_FILE
    if not path.is_file():
        return {}, f"{NEIGHBOR_FILE} not found"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {}, f"{NEIGHBOR_FILE} unreadable ({type(exc).__name__})"
    if not isinstance(data, dict):
        return {}, f"{NEIGHBOR_FILE} must be an object keyed by page name"
    entries: dict[str, dict[str, Any]] = {}
    for name, entry in data.items():
        if not isinstance(entry, dict):
            continue
        side = entry.get("neighborSide")
        gutter = entry.get("gutterX")
        if side == "none" or (side in {"left", "right"} and isinstance(gutter, (int, float)) and not isinstance(gutter, bool)):
            entries[name] = entry
    return entries, None


def count_neighbor_lines(regions: list[dict[str, Any]], side: str, gutter_x: float) -> dict[str, Any]:
    """Lines (and normalized characters) of the output whose centre lies beyond the boundary, on the
    neighbouring page's side. Counts only; no text is kept."""
    lines = chars = 0
    for region in regions:
        text = normalize_text(str(region.get("text", "")))
        if not text:
            continue
        centre = (float(region["left"]) + float(region["right"])) / 2
        if (centre > gutter_x) if side == "right" else (centre < gutter_x):
            lines += 1
            chars += len(text)
    return {"side": side, "gutterX": gutter_x, "lines": lines, "chars": chars}


def orq04_verdict(rows: list[dict[str, Any]]) -> str:
    """PASS when every page has a hand-made entry and no output line lies beyond the boundary (a page
    with ``neighborSide: none`` must have no neighbour detected at all). A page without ``pages.json``
    data, or one that could not be read, makes it NOT VERIFIED. Recall and extra are not part of this:
    ORQ-03 judges them."""
    counts = [(row.get("wholePage") or {}).get("neighborLines") for row in rows]
    if not rows or any(count is None for count in counts):
        return "NOT VERIFIED"
    return "PASS" if all(count["lines"] == 0 and not count.get("detected") for count in counts) else "FAIL"


def judge(recall: float, extra: float, recall_min: float = RECALL_MIN, extra_max: float = EXTRA_MAX) -> str:
    return "PASS" if recall >= recall_min and extra <= extra_max else "FAIL"


def overall_verdict(rows: list[dict[str, Any]]) -> str:
    """NOT VERIFIED when any page could not be read; PASS only when every page of the whole-page
    route is per-band and meets both thresholds."""
    if not rows or any(row.get("status") == "NOT VERIFIED" for row in rows):
        return "NOT VERIFIED"
    ok = all(row["wholePage"]["layout"].get("mode") == "per-band" and row["wholePage"]["verdict"] == "PASS" for row in rows)
    return "PASS" if ok else "FAIL"


# ---------------------------------------------------------------- engine setup


def find_repo_root() -> Path | None:
    for parent in Path(__file__).resolve().parents:
        if (parent / "apps" / "desktop" / "packaging" / "runtime" / "ndlocr" / "runtime-manifest.json").is_file():
            return parent
    return None


def write_packaging_config(target_dir: Path) -> Path:
    """Build a managed-style ndlocr.json that points at the distribution under apps/desktop/packaging
    (read only; nothing there is changed). The adapter still runs every manifest/SHA-256 check."""
    root = find_repo_root()
    if root is None:
        raise OcrConfigurationError("配布用の NDLOCR-Lite（apps/desktop/packaging/runtime/ndlocr）が見つかりません。")
    runtime = root / "apps" / "desktop" / "packaging" / "runtime" / "ndlocr"
    manifest_path = runtime / "runtime-manifest.json"
    manifest_bytes = manifest_path.read_bytes()
    manifest = json.loads(manifest_bytes.decode("utf-8"))
    entry = next(item for item in manifest["files"] if item.get("path") == NDLOCR_LITE_MANIFEST_EXECUTABLE)
    config = {
        "schemaVersion": 1,
        "managedBy": NDLOCR_MANAGED_BY,
        "engine": "NDLOCR-Lite",
        "version": NDLOCR_LITE_VERSION,
        "commit": manifest["source"]["commit"],
        "distributionSha256": hashlib.sha256(manifest_bytes).hexdigest(),
        "manifestPath": str(manifest_path.resolve()),
        "executableSha256": entry["sha256"],
        "command": [str((runtime / NDLOCR_LITE_MANIFEST_EXECUTABLE).resolve()), "--sourceimg", "{input}",
                    "--output", "{outputDir}", "--json-only", "--device", "cpu"],
    }
    path = target_dir / "ndlocr.json"
    path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    return path


# ---------------------------------------------------------------- line classification and overlay


def char_classes(text: str) -> dict[str, int]:
    """Counts by script (no text kept): kana, kanji, digit, latin, symbol (everything else)."""
    counts = {"kana": 0, "kanji": 0, "digit": 0, "latin": 0, "symbol": 0}
    for ch in text:
        name = unicodedata.name(ch, "")
        if "HIRAGANA" in name or "KATAKANA" in name:
            counts["kana"] += 1
        elif "CJK" in name:
            counts["kanji"] += 1
        elif ch.isdigit():
            counts["digit"] += 1
        elif ch.isalpha() and ch.isascii():
            counts["latin"] += 1
        else:
            counts["symbol"] += 1
    return counts


def matched_output_flags(truth: str, output: str) -> list[bool]:
    """One LCS alignment (reading order kept): flags[j] is True when output[j] is matched to the reference."""
    n, m = len(truth), len(output)
    table = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        row, prev, ch = table[i], table[i - 1], truth[i - 1]
        for j in range(1, m + 1):
            row[j] = prev[j - 1] + 1 if ch == output[j - 1] else max(prev[j], row[j - 1])
    flags = [False] * m
    i, j = n, m
    while i and j:
        if truth[i - 1] == output[j - 1]:
            flags[j - 1] = True
            i, j = i - 1, j - 1
        elif table[i - 1][j] >= table[i][j - 1]:
            i -= 1
        else:
            j -= 1
    return flags


def classify_lines(truth: str, regions: list[dict[str, Any]], orientation: str) -> list[dict[str, Any]]:
    """Regions in reading order (as ocr_transcription orders them), each marked ``extra`` when fewer than
    half of its normalized characters are matched to the reference by the whole-text LCS."""
    lines = [r for r in regions if str(r.get("text", "")).strip()]
    ordered = order_regions(lines, orientation)[0] if lines else []
    texts = [normalize_text(str(r["text"]).strip()) for r in ordered]
    flags = matched_output_flags(normalize_text(truth), "".join(texts))
    result, cursor = [], 0
    for index, (region, text) in enumerate(zip(ordered, texts)):
        matched = sum(flags[cursor:cursor + len(text)])
        cursor += len(text)
        if not text:
            continue
        cx = (float(region["left"]) + float(region["right"])) / 2
        result.append({
            "line": index, "band": region.get("band"), "chars": len(text), "matched": matched,
            "extra": matched * 2 < len(text),
            "box": {k: round(float(region[k]), 4) for k in ("left", "top", "right", "bottom")},
            "edge": cx < EDGE_FRACTION or cx > 1 - EDGE_FRACTION,
            "classes": char_classes(text),
        })
    return result


def extra_report(lines: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    extras = [{k: v for k, v in line.items() if k not in {"extra", "matched"}} for line in lines if line["extra"]]
    edge = [line for line in extras if line["edge"]]
    centre = [line for line in extras if not line["edge"]]
    summary = {
        "extraLines": len(extras), "extraChars": sum(line["chars"] for line in extras),
        "edgeLines": len(edge), "edgeChars": sum(line["chars"] for line in edge),
        "centreLines": len(centre), "centreChars": sum(line["chars"] for line in centre),
    }
    return extras, summary


def _page_polygon(layout: Any, size: tuple[int, int], offset: tuple[int, int]) -> list[tuple[float, float]]:
    """Corners (TL, TR, BR, BL) of a 段 crop on the original page, in normalized page coordinates;
    same transform as layout_probe.crop_box_to_page."""
    import math

    ow, oh = layout.original_size
    angle = math.radians(layout.skew_degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    sw, sh = abs(ow * cos) + abs(oh * sin), abs(ow * sin) + abs(oh * cos)
    points = []
    for nx, ny in ((0, 0), (1, 0), (1, 1), (0, 1)):
        x, y = nx * size[0] + offset[0] - sw / 2, ny * size[1] + offset[1] - sh / 2
        points.append(((x * cos - y * sin + ow / 2) / ow, (x * sin + y * cos + oh / 2) / oh))
    return points


def draw_eval_overlay(page: Image.Image, lines: list[dict[str, Any]], provenance: dict[str, Any],
                      page_path: Path, target: Path, truth_neighbor: dict[str, Any] | None = None) -> None:
    """green = matched line, red = extra line, light blue = 段 crop areas, blue = 段 boundaries,
    magenta = hand-made neighbour boundary (pages.json), orange = detected neighbour boundary (ORQ-04)."""
    from .layout_probe import probe

    scale = OVERLAY_LONG_SIDE / max(page.size)
    picture = page.resize((round(page.width * scale), round(page.height * scale)), Image.Resampling.LANCZOS) if scale < 1 else page.copy()
    draw = ImageDraw.Draw(picture)
    w, h = picture.size
    bands = (provenance.get("layout") or {}).get("bands") or []
    try:
        layout = probe(page_path)
        polygons = [_page_polygon(layout, tuple(b["size"]), tuple(b["offset"])) for b in bands]
    except Exception:  # noqa: BLE001 - the overlay is a debugging aid
        polygons = []
    for polygon in polygons:
        draw.polygon([(x * w, y * h) for x, y in polygon], outline=(0, 200, 255), width=3)
    for upper, lower in zip(polygons, polygons[1:]):  # VERTICAL: 段 1 is on top; boundary = its bottom / next top edge
        for a, b in ((upper[3], upper[2]), (lower[0], lower[1])):
            draw.line([(a[0] * w, a[1] * h), (b[0] * w, b[1] * h)], fill=(0, 0, 255), width=5)
    if truth_neighbor and truth_neighbor.get("neighborSide") in {"left", "right"}:
        gx = float(truth_neighbor["gutterX"]) * w
        draw.line([(gx, 0), (gx, h)], fill=(255, 0, 255), width=3)
    detected = (provenance.get("layout") or {}).get("neighbor") or {}
    if isinstance(detected.get("top"), dict) and isinstance(detected.get("bottom"), dict):
        colour = (255, 140, 0) if detected.get("excluded") else (230, 200, 0)  # yellow: found but not used
        draw.line([(detected["top"]["x"] * w, detected["top"]["y"] * h),
                   (detected["bottom"]["x"] * w, detected["bottom"]["y"] * h)], fill=colour, width=4)
    for line in lines:
        box = line["box"]
        colour = (220, 0, 0) if line["extra"] else (0, 170, 0)
        draw.rectangle([box["left"] * w, box["top"] * h, box["right"] * w, box["bottom"] * h], outline=colour, width=2)
    picture.convert("RGB").save(target, format="JPEG", quality=90)


# ---------------------------------------------------------------- reading


def layout_summary(provenance: dict[str, Any]) -> dict[str, Any]:
    layout = provenance.get("layout") if isinstance(provenance.get("layout"), dict) else {}
    bands = layout.get("bands") if isinstance(layout.get("bands"), list) else []
    return {
        "mode": layout.get("mode"), "reason": layout.get("reason"),
        "confidence": layout.get("confidence"), "orientation": layout.get("orientation"),
        "columns": layout.get("columns"), "skewDegrees": layout.get("skewDegrees"),
        "error": layout.get("error"), "bandCount": len(bands),
        "neighbor": layout.get("neighbor"),
    }


def digit_labels(regions: list[dict[str, Any]]) -> list[str]:
    """Short all-digit lines (page-number candidates). Numbers only, never book text."""
    found = []
    for region in regions:
        text = normalize_text(str(region.get("text", "")))
        if 1 <= len(text) <= 3 and text.isdigit():
            found.append(text)
    return found


def read_page(adapter: NdlocrLiteAdapter, image: Path, rect: tuple[float, float, float, float],
              truths: dict[str, str], name: str, work: Path, overlay_dir: Path | None = None,
              neighbors: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    with Image.open(image) as source:
        page = ImageOps.exif_transpose(source).convert("RGB")
    page_path = work / f"{name}.jpg"
    page.save(page_path, format="JPEG", quality=95)
    width, height = page.size
    truth = truths[name]
    row: dict[str, Any] = {"page": name, "imageSize": [width, height]}

    started = time.perf_counter()
    from .layout_probe import recognize_page  # same call app.recognize_page_layout_aware makes

    regions, provenance = recognize_page(adapter.recognize, page_path, width, height, f"orq:{name}")
    orientation = resolve_ocr_orientation(None, BOOK_ORIENTATION, regions)
    text = capture_ocr_candidates(regions, orientation)["quote"]
    scored = score_text(truth, text)
    row["wholePage"] = {
        "seconds": round(time.perf_counter() - started, 1), "layout": layout_summary(provenance),
        "regionCount": len(regions), "digitLabels": digit_labels(regions),
        **scored, "verdict": judge(scored["recall"], scored["extra"]),
        "crossRecall": {other: score_text(t, text)["recall"] for other, t in truths.items()},
    }
    truth_neighbor = (neighbors or {}).get(name)
    found = (provenance.get("layout") or {}).get("neighbor") or {}
    if not truth_neighbor:
        row["wholePage"]["neighborLines"] = None
    elif truth_neighbor["neighborSide"] == "none":
        row["wholePage"]["neighborLines"] = {"side": "none", "lines": 0, "chars": 0, "detected": bool(found),
                                             "excluded": bool(found.get("excluded"))}
    else:
        row["wholePage"]["neighborLines"] = count_neighbor_lines(
            regions, truth_neighbor["neighborSide"], float(truth_neighbor["gutterX"]))

    lines = classify_lines(truth, regions, orientation)
    row["extraLines"], row["extraSummary"] = extra_report(lines)
    if overlay_dir is not None:
        draw_eval_overlay(page, lines, provenance, page_path, overlay_dir / f"overlay-{name}.jpg", truth_neighbor)

    started = time.perf_counter()
    selected = adapter.recognize_selected_region(
        page_path, width, height, f"orq:{name}", "selection",
        {"left": rect[0], "top": rect[1], "right": rect[2], "bottom": rect[3]},
    )
    sel_regions = selected["regions"]
    sel_orientation = resolve_ocr_orientation(None, BOOK_ORIENTATION, sel_regions)
    sel_text = capture_ocr_candidates(sel_regions, sel_orientation)["quote"]
    scored = score_text(truth, sel_text)
    row["selection"] = {
        "seconds": round(time.perf_counter() - started, 1), "layout": layout_summary(selected["provenance"]),
        "regionCount": len(sel_regions), **scored, "verdict": judge(scored["recall"], scored["extra"]),
    }
    return row


def run(folder: Path, rect: tuple[float, float, float, float], config: Path | None,
        report: Any = print, overlay: bool = False) -> dict[str, Any]:
    neighbors, neighbors_problem = load_neighbors(folder)
    result: dict[str, Any] = {
        "folder": folder.name, "thresholds": {"recallMin": RECALL_MIN, "extraMax": EXTRA_MAX},
        "rect": list(rect), "pages": [], "unmatched": [],
    }
    pairs: list[tuple[str, Path]] = []
    for image in sorted(p for p in folder.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES):
        if image.with_suffix(".txt").is_file():
            pairs.append((image.stem, image))
        else:
            result["unmatched"].append(image.name)
    truths = {name: image.with_suffix(".txt").read_text(encoding="utf-8").replace("\x00", "") for name, image in pairs}
    started = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="marginalia-orq-eval-") as temporary:
        work = Path(temporary)
        try:
            config_path = config or (Path(os.environ["MARGINALIA_NDLOCR_CONFIG"]) if os.environ.get("MARGINALIA_NDLOCR_CONFIG")
                                     else write_packaging_config(work))
            adapter = NdlocrLiteAdapter(config_path)
        except (OcrConfigurationError, OSError, KeyError, StopIteration, ValueError) as exc:
            result["status"] = "NOT VERIFIED"
            result["reason"] = f"engine unavailable: {type(exc).__name__}: {exc}"
        else:
            for name, image in pairs:
                # The engine exe sometimes dies on onnxruntime allocation errors on a loaded PC. Retry the
                # whole page (recorded as "attempts"); the product path itself is not changed.
                for attempt in range(1, ENGINE_ATTEMPTS + 1):
                    try:
                        row = read_page(adapter, image, rect, truths, name, work, folder if overlay else None, neighbors)
                    except Exception as exc:  # noqa: BLE001 - one failing page is NOT VERIFIED, not a crash
                        row = {"page": name, "status": "NOT VERIFIED", "reason": f"{type(exc).__name__}: {str(exc)[:200]}"}
                    row["attempts"] = attempt
                    if "wholePage" in row or "NDLOCR-Lite exited" not in row.get("reason", ""):
                        break
                result["pages"].append(row)
                if "wholePage" in row:
                    w, s = row["wholePage"], row["selection"]
                    report(f"{name}: whole {w['layout']['mode']} cols={w['layout']['columns']} bands={w['layout']['bandCount']} "
                           f"recall={w['recall']:.3f} extra={w['extra']:.3f} {w['verdict']} ({w['seconds']}s) | "
                           f"selection {s['layout']['mode']} bands={s['layout']['bandCount']} "
                           f"recall={s['recall']:.3f} extra={s['extra']:.3f} {s['verdict']} ({s['seconds']}s)")
                    n = w["neighborLines"]
                    detected = w["layout"].get("neighbor") or {}
                    truth = (f"{n['lines']} ({n['chars']} chars) beyond {n['side']} x={n['gutterX']}" if n and n["side"] != "none"
                             else (f"none expected; detected={n['detected']} excluded={n['excluded']}" if n
                                   else f"NOT VERIFIED ({neighbors_problem or 'no entry for this page in ' + NEIGHBOR_FILE})"))
                    report(f"{name}: neighborLines " + truth
                           + f"; detected {detected.get('side', 'none')} xTop={detected.get('xTop', '-')} xBottom={detected.get('xBottom', '-')} "
                           f"excluded={detected.get('excluded', False)}")
                    e = row["extraSummary"]
                    report(f"{name}: extra lines {e['extraLines']} ({e['extraChars']} chars); edge<={EDGE_FRACTION:.0%} "
                           f"{e['edgeLines']} ({e['edgeChars']} chars); centre {e['centreLines']} ({e['centreChars']} chars)")
                else:
                    report(f"{name}: NOT VERIFIED ({row['reason'][:80]})")
            result["status"] = overall_verdict(result["pages"])
            result["orq04"] = orq04_verdict(result["pages"])
            result["orq04Note"] = ("ORQ-04 counts neighbour-page lines only (neighborLines); recall and extra are judged by "
                                   "the ORQ-03 verdict in 'status'")
            if neighbors_problem:
                result["orq04Problem"] = neighbors_problem
            if not pairs:
                result["status"], result["reason"] = "NOT VERIFIED", "no image/text pairs in the folder"
    result["totalSeconds"] = round(time.perf_counter() - started, 1)
    report(f"ORQ-04 neighborLines: {result.get('orq04', 'NOT VERIFIED')} (counts neighbour lines only; recall/extra belong to the ORQ-03 verdict)")
    report(f"overall: {result['status']}" + (f" ({result['reason']})" if result.get("reason") else ""))
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m marginalia_reviewer.orq_eval",
                                     description="ORQ-03: 実写ページを Reviewer の OCR 経路で読み、正解と比べる（開発用）")
    parser.add_argument("folder", help="pNN.jpg と pNN.txt を置いたフォルダー（リポジトリ外）")
    parser.add_argument("--rect", nargs=4, type=float, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"), default=list(DEFAULT_RECT),
                        help="選択範囲 OCR の矩形（正規化座標）")
    parser.add_argument("--config", help="ndlocr.json。省略時は MARGINALIA_NDLOCR_CONFIG、なければ配布用 NDLOCR-Lite から作る")
    parser.add_argument("--overlay", action="store_true", help="overlay-<page>.jpg を評価フォルダーに書く（緑=正解に対応、赤=余分な行、青=段の境目、水色=段の切り出し領域）")
    args = parser.parse_args(argv)
    folder = Path(args.folder)
    result = run(folder, tuple(args.rect), Path(args.config) if args.config else None, overlay=args.overlay)  # type: ignore[arg-type]
    text = json.dumps(result, ensure_ascii=False, indent=2)
    assert "\x00" not in text
    (folder / "result.json").write_text(text, encoding="utf-8")
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
