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

from PIL import Image, ImageOps

from .candidates import capture_ocr_candidates, resolve_ocr_orientation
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
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png")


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


# ---------------------------------------------------------------- reading


def layout_summary(provenance: dict[str, Any]) -> dict[str, Any]:
    layout = provenance.get("layout") if isinstance(provenance.get("layout"), dict) else {}
    bands = layout.get("bands") if isinstance(layout.get("bands"), list) else []
    return {
        "mode": layout.get("mode"), "reason": layout.get("reason"),
        "confidence": layout.get("confidence"), "orientation": layout.get("orientation"),
        "columns": layout.get("columns"), "skewDegrees": layout.get("skewDegrees"),
        "error": layout.get("error"), "bandCount": len(bands),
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
              truths: dict[str, str], name: str, work: Path) -> dict[str, Any]:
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
        report: Any = print) -> dict[str, Any]:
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
                        row = read_page(adapter, image, rect, truths, name, work)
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
                else:
                    report(f"{name}: NOT VERIFIED ({row['reason'][:80]})")
            result["status"] = overall_verdict(result["pages"])
            if not pairs:
                result["status"], result["reason"] = "NOT VERIFIED", "no image/text pairs in the folder"
    result["totalSeconds"] = round(time.perf_counter() - started, 1)
    report(f"overall: {result['status']}" + (f" ({result['reason']})" if result.get("reason") else ""))
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m marginalia_reviewer.orq_eval",
                                     description="ORQ-03: 実写ページを Reviewer の OCR 経路で読み、正解と比べる（開発用）")
    parser.add_argument("folder", help="pNN.jpg と pNN.txt を置いたフォルダー（リポジトリ外）")
    parser.add_argument("--rect", nargs=4, type=float, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"), default=list(DEFAULT_RECT),
                        help="選択範囲 OCR の矩形（正規化座標）")
    parser.add_argument("--config", help="ndlocr.json。省略時は MARGINALIA_NDLOCR_CONFIG、なければ配布用 NDLOCR-Lite から作る")
    args = parser.parse_args(argv)
    folder = Path(args.folder)
    result = run(folder, tuple(args.rect), Path(args.config) if args.config else None)  # type: ignore[arg-type]
    text = json.dumps(result, ensure_ascii=False, indent=2)
    assert "\x00" not in text
    (folder / "result.json").write_text(text, encoding="utf-8")
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
