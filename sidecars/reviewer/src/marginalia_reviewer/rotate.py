"""Page image rotation and the matching transform of normalized (0..1) geometry."""
from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Any

from PIL import Image

ROTATION_DEGREES = {90, 180, 270}
ROTATED_DIRNAME = ".rotated"
COORDINATE_DECIMALS = 9
_RECT_KEYS = ("left", "top", "right", "bottom")


def normalize_degrees(degrees: int) -> int:
    """Clockwise degrees in {90,180,270}; -90 is accepted as 270. Raises ValueError otherwise."""
    value = {-90: 270, -180: 180, -270: 90}.get(degrees, degrees)
    if value not in ROTATION_DEGREES:
        raise ValueError("degrees must be one of 90, 180, 270 (or -90)")
    return value


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _round(value: float) -> float:
    return round(value, COORDINATE_DECIMALS) + 0.0


def is_rotated_copy(path: Path) -> bool:
    """True only for files this feature wrote: they live in the dedicated subdirectory."""
    return path.parent.name == ROTATED_DIRNAME


def _point(x: float, y: float, degrees: int) -> tuple[float, float]:
    # Clockwise rotation of a normalized point; image axes: x right, y down.
    if degrees == 90:
        return 1 - y, x
    if degrees == 180:
        return 1 - x, 1 - y
    return y, 1 - x  # 270 clockwise


def rotate_geometry(value: Any, degrees: int) -> Any:
    """Return a copy of JSON-like geometry with every normalized rect/point rotated clockwise.

    Rects are dicts with left/top/right/bottom; points are dicts with x/y (extra keys such as
    ``order`` are preserved). Other containers are walked recursively.
    """
    degrees = normalize_degrees(degrees)
    if isinstance(value, list):
        return [rotate_geometry(item, degrees) for item in value]
    if not isinstance(value, dict):
        return value
    if all(_num(value.get(key)) for key in _RECT_KEYS):
        left, top, right, bottom = (float(value[key]) for key in _RECT_KEYS)
        x1, y1 = _point(left, top, degrees)
        x2, y2 = _point(right, bottom, degrees)
        result = dict(value)
        result.update(
            left=_round(min(x1, x2)), top=_round(min(y1, y2)), right=_round(max(x1, x2)), bottom=_round(max(y1, y2))
        )
        return result
    result = {key: rotate_geometry(item, degrees) for key, item in value.items()}
    if _num(value.get("x")) and _num(value.get("y")):
        x, y = _point(float(value["x"]), float(value["y"]), degrees)
        result["x"], result["y"] = _round(x), _round(y)
    return result


def rotate_image_file(source: Path, degrees: int) -> tuple[Path, int, int]:
    """Write a clockwise-rotated copy into a ``.rotated`` subdirectory next to the page image.

    The source is never modified; the copy is written under a temporary name and renamed
    atomically. The original format and ICC profile are kept; EXIF is not copied, so a stale
    EXIF orientation cannot rotate the result a second time.
    """
    degrees = normalize_degrees(degrees)
    method = {
        90: Image.Transpose.ROTATE_270,  # Pillow's ROTATE_n is counter-clockwise
        180: Image.Transpose.ROTATE_180,
        270: Image.Transpose.ROTATE_90,
    }[degrees]
    directory = source.parent if is_rotated_copy(source) else source.parent / ROTATED_DIRNAME
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{uuid.uuid4().hex}{source.suffix}"
    temporary = target.with_name(target.name + ".tmp")
    with Image.open(source) as image:
        image.load()
        image_format = image.format or "JPEG"
        icc_profile = image.info.get("icc_profile")
        rotated = image.transpose(method)
    save_options: dict[str, Any] = {}
    if image_format in {"JPEG", "WEBP"}:
        save_options["quality"] = 95
    if icc_profile:
        save_options["icc_profile"] = icc_profile
    try:
        rotated.save(temporary, format=image_format, **save_options)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return target, rotated.width, rotated.height
