"""Column (段組み) detection and reading order for OCR regions.

Pure geometry over normalized (0..1) boxes with ``left/top/right/bottom``.
Horizontal text: columns are separated along x, read left to right, and lines
inside a column run top to bottom. Vertical text (縦書き): 段 are separated
along y, read top to bottom, and lines inside a 段 run right to left.
"""
from __future__ import annotations

from typing import Any

MIN_GAP = 0.04  # clear gap between columns, as a fraction of the page extent
SPAN_RATIO = 0.70  # a full-width region (title / header / footer) never makes columns
MIN_REGIONS = 2  # a column needs this many regions ...
MIN_SHARE = 0.15  # ... or this share of all body boxes
MAX_COLUMNS = 3


def _box(region: dict[str, Any]) -> tuple[float, float, float, float]:
    return (float(region["left"]), float(region["top"]), float(region["right"]), float(region["bottom"]))


def _line_order(region: dict[str, Any], vertical: bool) -> tuple[float, float]:
    if vertical:
        return (-float(region["right"]), float(region["top"]))
    return (float(region["top"]), float(region["left"]))


def _groups(body: list[dict[str, Any]], vertical: bool) -> list[list[dict[str, Any]]]:
    """Split body regions into groups separated by clear gaps in the projection."""
    lo, hi = (1, 3) if vertical else (0, 2)  # vertical: project on y; horizontal: on x
    items = sorted(body, key=lambda region: _box(region)[lo])
    groups: list[list[dict[str, Any]]] = []
    ends: list[float] = []
    starts: list[float] = []
    for region in items:
        start, end = _box(region)[lo], _box(region)[hi]
        if groups and start - ends[-1] < MIN_GAP:
            groups[-1].append(region)
            ends[-1] = max(ends[-1], end)
        else:
            groups.append([region])
            starts.append(start)
            ends.append(end)
    # Fold weak columns first so outliers (page numbers) cannot displace real ones; fold weak ones into the nearer neighbour.
    need = MIN_REGIONS
    while len(groups) > 1:
        weak = [i for i, group in enumerate(groups)
                if len(group) < need and len(group) < MIN_SHARE * len(body)]
        if not weak:
            break
        i = weak[0]
        if i == 0:
            j = 1
        elif i == len(groups) - 1:
            j = i - 1
        else:
            j = i - 1 if starts[i] - ends[i - 1] <= starts[i + 1] - ends[i] else i + 1
        a, b = sorted((i, j))
        groups[a] += groups.pop(b)
        ends[a] = max(ends[a], ends.pop(b))
        starts.pop(b)
    # Then keep only the widest gaps when there are still too many columns.
    while len(groups) > MAX_COLUMNS:
        gaps = [starts[i + 1] - ends[i] for i in range(len(groups) - 1)]
        i = gaps.index(min(gaps))
        groups[i] += groups.pop(i + 1)
        ends[i] = max(ends[i], ends.pop(i + 1))
        starts.pop(i + 1)
    return groups


def _band(region: dict[str, Any]) -> int | None:
    value = region.get("band")
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 1 else None


def _order_by_band(regions: list[dict[str, Any]], vertical: bool) -> tuple[list[dict[str, Any]], int, list[int]] | None:
    """Pages read one 段 at a time (layout probe) carry ``band`` on each line.
    Lines without it (added by hand) join the 段 whose box holds their centre,
    else the nearest one. Returns the lines in reading order, the 段 count and the
    段 number of each ordered line. ``None`` when no line carries ``band``."""
    banded = [r for r in regions if _band(r) is not None]
    if not banded:
        return None
    try:
        boxes: dict[int, list[float]] = {}
        for region in banded:
            left, top, right, bottom = _box(region)
            box = boxes.setdefault(_band(region), [left, top, right, bottom])  # type: ignore[arg-type]
            box[:] = [min(box[0], left), min(box[1], top), max(box[2], right), max(box[3], bottom)]
        groups: dict[int, list[dict[str, Any]]] = {number: [] for number in boxes}
        for region in regions:
            number = _band(region)
            if number is None:
                left, top, right, bottom = _box(region)
                cx, cy = (left + right) / 2, (top + bottom) / 2

                def distance(n: int, cx: float = cx, cy: float = cy) -> float:
                    b = boxes[n]
                    return max(b[0] - cx, 0, cx - b[2]) + max(b[1] - cy, 0, cy - b[3])

                number = min(boxes, key=lambda n: (distance(n), n))
            groups[number].append(region)
    except (KeyError, TypeError, ValueError):
        return None
    ordered: list[dict[str, Any]] = []
    numbers: list[int] = []
    for number in sorted(groups):
        ordered += sorted(groups[number], key=lambda region: _line_order(region, vertical))
        numbers += [number] * len(groups[number])
    return ordered, len(groups), numbers


def order_regions(regions: list[dict[str, Any]], orientation: str) -> tuple[list[dict[str, Any]], int]:
    """Return ``(regions in reading order, detected column count)``."""
    vertical = orientation == "VERTICAL"
    by_band = _order_by_band(regions, vertical)
    if by_band is not None:
        return by_band[0], by_band[1]
    plain = sorted(regions, key=lambda region: _line_order(region, vertical))
    if len(regions) < 2 * MIN_REGIONS:
        return plain, 1
    try:
        spanning = [r for r in regions if _box(r)[2] - _box(r)[0] >= SPAN_RATIO]
        span_ids = {id(r) for r in spanning}
        body = [r for r in regions if id(r) not in span_ids]
        if len(body) < 2 * MIN_REGIONS:
            return plain, 1
        groups = _groups(body, vertical)
        if len(groups) < 2:
            return plain, 1
        if vertical:
            groups.sort(key=lambda group: min(_box(r)[1] for r in group))
        else:
            groups.sort(key=lambda group: min(_box(r)[0] for r in group))
        top = min(_box(r)[1] for r in body)
        bottom = max(_box(r)[3] for r in body)
        middle = (top + bottom) / 2
        head = sorted((r for r in spanning if (_box(r)[1] + _box(r)[3]) / 2 <= middle), key=lambda r: _line_order(r, False))
        tail = sorted((r for r in spanning if (_box(r)[1] + _box(r)[3]) / 2 > middle), key=lambda r: _line_order(r, False))
    except (KeyError, TypeError, ValueError):
        return plain, 1
    ordered = head
    for group in groups:
        ordered += sorted(group, key=lambda region: _line_order(region, vertical))
    ordered += tail
    return ordered, len(groups)


def order_regions_with_bands(regions: list[dict[str, Any]], orientation: str) -> tuple[list[dict[str, Any]], list[int] | None]:
    """Reading order (as ``order_regions``) plus the 段 number of each ordered line, or ``None`` for the
    numbers when the page was not read one 段 at a time (old format, whole-page reading)."""
    by_band = _order_by_band(regions, orientation == "VERTICAL")
    if by_band is None:
        return order_regions(regions, orientation)[0], None
    return by_band[0], by_band[2]


def detect_columns(regions: list[dict[str, Any]], orientation: str) -> int:
    return order_regions(regions, orientation)[1]
