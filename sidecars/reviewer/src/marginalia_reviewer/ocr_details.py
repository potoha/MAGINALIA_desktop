"""ORQ-01: read-only projection of a stored OCR result (no numpy; plain dict handling)."""
from __future__ import annotations

import math
import re
from typing import Any

_ENGINE_FIELDS = ("engine", "version", "commit", "distributionSha256", "executableSha256", "executedAt")
_LAYOUT_FIELDS = ("mode", "reason", "confidence", "orientation", "skewDegrees", "columns", "error")
_PATH_LIKE = re.compile(
    r"(?:\\\\[^\s'\"<>|,;:)]+|[A-Za-z]:[\\/][^\s'\"<>|,;:)]*)"
    r"(?: +[^\s'\"<>|,;:)]*[\\/][^\s'\"<>|,;:)]*)*"
    r"|(?<![\w.])/[^\s'\"<>|,;:)]+"
)


def scrub_paths(text: str) -> str:
    """Replace absolute-path-looking parts (UNC, drive paths, leading-slash paths) with ``<path>``."""
    return _PATH_LIKE.sub("<path>", text)


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _number(value: Any) -> float | int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return value


def _engine_info(source: Any) -> dict[str, Any] | None:
    """Public engine fields only: no ``raw`` and no local command/path."""
    if not isinstance(source, dict):
        return None
    info: dict[str, Any] = {}
    for key in _ENGINE_FIELDS:
        value = source.get(key)
        if isinstance(value, str):
            info[key] = scrub_paths(value)
        elif _number(value) is not None:
            info[key] = value
    return info or None


def _layout_info(source: Any) -> dict[str, Any] | None:
    if not isinstance(source, dict) or not source:
        return None
    layout: dict[str, Any] = {}
    for key in _LAYOUT_FIELDS:
        value = source.get(key)
        if isinstance(value, str):
            layout[key] = scrub_paths(value)
        elif value is None and key in source:
            layout[key] = None
        elif _number(value) is not None:
            layout[key] = value
    return layout


def ocr_details(regions: Any, provenance: Any) -> dict[str, Any]:
    """A read-only projection of a stored OCR result for the 「OCR詳細」 panel.

    Built from ``ocr_regions`` and ``ocr_provenance`` only; accepts the current
    per-段 provenance and the older one (top-level engine of 段 1 only) and
    tolerates malformed stored data. The engine-specific ``raw`` JSON, commands
    and local paths are never returned."""
    regions = [r for r in regions if isinstance(r, dict)] if isinstance(regions, list) else []
    if not isinstance(provenance, dict):
        provenance = None
    if provenance is None and not regions:
        return {"status": "NOT_RUN"}
    provenance = provenance or {}
    layout_in = provenance.get("layout") if isinstance(provenance.get("layout"), dict) else {}
    top_engine = _engine_info(provenance)
    raw_bands = layout_in.get("bands") if isinstance(layout_in.get("bands"), list) else []
    stored_bands = {b["band"]: b for b in raw_bands if isinstance(b, dict) and _is_int(b.get("band"))}
    groups: dict[int | None, list[dict[str, Any]]] = {}
    for region in regions:
        band = region.get("band") if _is_int(region.get("band")) else None
        text = region.get("text")
        groups.setdefault(band, []).append({
            "left": _number(region.get("left")), "top": _number(region.get("top")),
            "right": _number(region.get("right")), "bottom": _number(region.get("bottom")),
            "text": text if isinstance(text, str) else "",
        })
    numbers = sorted(set(groups) | set(stored_bands), key=lambda n: (n is None, n or 0))
    bands = []
    for number in numbers:
        stored = stored_bands.get(number, {})
        lines = groups.get(number, [])
        engine = _engine_info(stored.get("engine"))
        entry: dict[str, Any] = {
            "band": number,
            "engine": engine or top_engine,
            "lineCount": stored["lineCount"] if _is_int(stored.get("lineCount")) else len(lines),
            "rawText": stored["text"] if isinstance(stored.get("text"), str) else "\n".join(l["text"] for l in lines if l["text"].strip()),
            "lines": lines,
        }
        if not engine and top_engine:
            entry["engineFromTopLevel"] = True
        bands.append(entry)
    return {"status": "DONE", "engine": top_engine, "layout": _layout_info(layout_in), "bands": bands}
