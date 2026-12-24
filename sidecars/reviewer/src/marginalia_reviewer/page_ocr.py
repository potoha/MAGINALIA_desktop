"""One page image in, OCR lines in reading order out, without the server (#181, OCR-09).

Desktop's knowledge importer runs this as ``marginalia-reviewer --ocr-page IMAGE --ocr-output JSON
--ndlocr-config CONFIG``. It is the same page OCR as the Reviewer's OCR button (``recognize_page``): one 段 at a
time when the layout probe finds two or more, the whole page otherwise. Any failure is a non-zero exit code and
no output file; the caller then reads the whole page by itself.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from PIL import Image

from .layout_probe import Recognizer, recognize_page

SCHEMA_VERSION = 1
LAYOUT_KEYS = ("mode", "reason", "orientation", "columns", "confidence")


def read_page(recognize: Recognizer, image_path: Path) -> dict[str, Any]:
    with Image.open(image_path) as image:
        width, height = image.size
    regions, provenance = recognize_page(recognize, image_path, width, height, "page")
    layout = provenance["layout"]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "width": width,
        "height": height,
        "layout": {key: layout[key] for key in LAYOUT_KEYS if key in layout},
        "lines": [{key: region[key] for key in ("text", "left", "top", "right", "bottom")} for region in regions],
    }


def run(image_path: Path, output_path: Path, ndlocr_config: Path, timeout_seconds: int = 600) -> int:
    from .ocr import NdlocrLiteAdapter

    try:
        result = read_page(NdlocrLiteAdapter(ndlocr_config, timeout_seconds).recognize, image_path)
        output_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except Exception as exc:  # noqa: BLE001 - reported to Desktop, which falls back to the whole page
        print(f"page OCR failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    return 0
