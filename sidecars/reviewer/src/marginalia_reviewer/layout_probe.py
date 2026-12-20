"""Page layout probe: 縦書き/横書き and 段組み count, before NDLOCR-Lite.

Pure image processing (no OCR, no LLM). The probe works on a downscaled
grayscale copy of the page and reports what it decided together with the
evidence it used:

1. Illumination is flattened by dividing by a coarse "paper colour" estimate,
   so hand shadows and vignetting do not look like ink.
2. Ink is binarised; solid dark areas (book covers, the desk) and long straight
   runs (page-stack edges, rules) are removed because they are not text.
3. Skew is found by rotating the ink mask and keeping the angle whose
   projection profiles are sharpest.
4. Orientation is voted over small windows: in vertical text the blank gaps
   *between lines* line up as empty columns, while the gaps between
   characters do not line up across lines, so the column profile has many
   more empty bins than the row profile (and the reverse for horizontal text).
5. 段 are found in a canonical frame where lines run top to bottom
   (horizontal pages are transposed). The page is cut into narrow strips; in
   each strip the blank bands across the lines are found, and bands that link
   up across most strips become 段 boundaries. Linking strip by strip keeps
   the method working when perspective makes the boundaries slightly slanted.

``split_bands`` cuts one image per 段 in reading order (縦書き: top 段 first;
横書き: left column first) so each can be given to NDLOCR-Lite separately.
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageOps

from .ocr_details import ocr_details  # noqa: F401 - re-exported (numpy-free module)

WORK_LONG_SIDE = 1600  # analysis resolution (long side, pixels)
BACKGROUND_BLOCK = 40  # paper-colour grid cell at analysis resolution
THICK_KERNEL = 7  # ink thicker than this (px) is a solid area, not a stroke
LONG_RUN = 140  # straight ink runs longer than this (px) are rules / page edges
SKEW_RANGE = 12.0  # degrees searched each way
WINDOW = 96  # default orientation-vote window (px); adapted to about 4 line pitches


@dataclass
class Band:
    index: int  # reading order, from 1
    top: float  # canonical frame, analysis pixels (line fit at the left / right edge)
    bottom: float
    top_line: tuple[float, float]  # y = slope * x + intercept, canonical frame
    bottom_line: tuple[float, float]
    left: float
    right: float
    ink: float
    vote: float


@dataclass
class Layout:
    orientation: str  # VERTICAL | HORIZONTAL | UNKNOWN
    columns: int
    confidence: float
    skew_degrees: float
    evidence: dict[str, Any] = field(default_factory=dict)
    bands: list[Band] = field(default_factory=list)
    # internal, for cropping
    scale: float = 1.0
    work_size: tuple[int, int] = (0, 0)
    original_size: tuple[int, int] = (0, 0)

    def to_json(self) -> dict[str, Any]:
        return {
            "orientation": self.orientation,
            "columns": self.columns,
            "confidence": round(self.confidence, 3),
            "skewDegrees": round(self.skew_degrees, 2),
            "evidence": self.evidence,
            "bands": [
                {
                    "index": b.index,
                    "top": round(b.top, 1),
                    "bottom": round(b.bottom, 1),
                    "left": round(b.left, 1),
                    "right": round(b.right, 1),
                    "ink": round(b.ink, 4),
                    "orientationVote": round(b.vote, 3),
                }
                for b in self.bands
            ],
            "frame": "canonical analysis frame: deskewed, long side "
            f"{WORK_LONG_SIDE}px, lines run top to bottom (横書き pages are transposed)",
        }


# ---------------------------------------------------------------- image basics


def load_gray(source: Path | Image.Image) -> tuple[np.ndarray, float, Image.Image]:
    """Return (gray 0..1 at analysis size, scale = work/original, original RGB)."""
    image = Image.open(source) if isinstance(source, (str, Path)) else source
    image = ImageOps.exif_transpose(image).convert("RGB")
    scale = WORK_LONG_SIDE / max(image.size)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    small = image.convert("L").resize(size, Image.Resampling.LANCZOS)
    return np.asarray(small, dtype=np.float32) / 255.0, scale, image


def _box_sum(mask: np.ndarray, k: int) -> np.ndarray:
    """Sum over a k x k box centred on each pixel (integral image)."""
    r = k // 2
    padded = np.pad(mask.astype(np.int32), ((r + 1, r), (r + 1, r)))
    integral = padded.cumsum(0).cumsum(1)
    return integral[k:, k:] - integral[:-k, k:] - integral[k:, :-k] + integral[:-k, :-k]


def _paper(gray: np.ndarray, block: int) -> np.ndarray:
    """Coarse paper brightness: high percentile per block, smoothed, upsampled."""
    h, w = gray.shape
    bh, bw = math.ceil(h / block), math.ceil(w / block)
    padded = np.pad(gray, ((0, bh * block - h), (0, bw * block - w)), mode="edge")
    cells = padded.reshape(bh, block, bw, block).transpose(0, 2, 1, 3).reshape(bh, bw, -1)
    level = np.percentile(cells, 92, axis=2)
    # A block full of text may lack paper pixels: take the brighter of the neighbours.
    neighbourhood = np.pad(level, 1, mode="edge")
    stacked = np.stack([neighbourhood[dy : dy + bh, dx : dx + bw] for dy in range(3) for dx in range(3)])
    level = np.maximum(level, np.median(stacked, axis=0))
    up = Image.fromarray((level * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR)
    return np.maximum(np.asarray(up, dtype=np.float32) / 255.0, 0.04)


def _otsu(values: np.ndarray) -> float:
    hist, edges = np.histogram(values, bins=128, range=(0.0, 1.0))
    hist = hist.astype(np.float64)
    centres = (edges[:-1] + edges[1:]) / 2
    weight0 = hist.cumsum()
    weight1 = weight0[-1] - weight0
    mean0 = (hist * centres).cumsum() / np.maximum(weight0, 1)
    mean1 = ((hist * centres).sum() - (hist * centres).cumsum()) / np.maximum(weight1, 1)
    between = weight0 * weight1 * (mean0 - mean1) ** 2
    return float(centres[int(np.argmax(between))])


def _long_runs(mask: np.ndarray, limit: int, axis: int) -> np.ndarray:
    """Mark ink pixels that belong to a straight run longer than ``limit``."""
    m = mask if axis == 1 else mask.T
    h, w = m.shape
    padded = np.zeros((h, w + 2), dtype=np.int8)
    padded[:, 1:-1] = m
    d = np.diff(padded, axis=1)
    rows_s, cols_s = np.nonzero(d == 1)
    _, cols_e = np.nonzero(d == -1)
    out = np.zeros((h, w), dtype=bool)
    long = (cols_e - cols_s) > limit
    for r, s, e in zip(rows_s[long], cols_s[long], cols_e[long]):
        out[r, s:e] = True
    return out if axis == 1 else out.T


def ink_mask(gray: np.ndarray) -> tuple[np.ndarray, dict[str, Any]]:
    paper = _paper(gray, BACKGROUND_BLOCK)
    ink = np.clip(1.0 - gray / paper, 0.0, 1.0)
    candidates = ink[ink > 0.06]
    threshold = max(0.18, _otsu(candidates)) if candidates.size > 100 else 0.25
    mask = ink > threshold
    # Solid regions: anything that survives an opening with a THICK_KERNEL box.
    eroded = _box_sum(mask, THICK_KERNEL) == THICK_KERNEL * THICK_KERNEL
    solid = _box_sum(eroded, THICK_KERNEL) > 0
    # Dark, low-detail areas (desk, cover, deep shadow) where paper is not white.
    dark_paper = paper < 0.25
    long_runs = _long_runs(mask, LONG_RUN, 0) | _long_runs(mask, LONG_RUN, 1)
    cleaned = mask & ~solid & ~dark_paper & ~long_runs
    return cleaned, {
        "inkThreshold": round(threshold, 3),
        "inkShare": round(float(cleaned.mean()), 4),
        "removedSolidShare": round(float((mask & solid).mean()), 4),
        "removedLongRunShare": round(float((mask & long_runs).mean()), 4),
    }


def _rotate(mask: np.ndarray, degrees: float) -> np.ndarray:
    image = Image.fromarray(mask.astype(np.uint8) * 255)
    return np.asarray(image.rotate(degrees, resample=Image.Resampling.NEAREST, expand=True, fillcolor=0)) > 127


def _sharpness(mask: np.ndarray) -> float:
    total = mask.sum()
    if total == 0:
        return 0.0
    score = 0.0
    for axis in (0, 1):
        profile = mask.sum(axis=axis).astype(np.float64)
        score += float(np.square(profile).sum()) / float(total) ** 2
    return score


def estimate_skew(mask: np.ndarray) -> tuple[float, dict[str, Any]]:
    small = mask[: mask.shape[0] // 2 * 2, : mask.shape[1] // 2 * 2]
    small = small.reshape(small.shape[0] // 2, 2, small.shape[1] // 2, 2).any(axis=(1, 3))

    def best(angles: np.ndarray) -> tuple[float, list[float]]:
        scores = [_sharpness(_rotate(small, float(a))) for a in angles]
        return float(angles[int(np.argmax(scores))]), scores

    coarse, scores = best(np.arange(-SKEW_RANGE, SKEW_RANGE + 0.01, 0.5))
    fine, _ = best(np.arange(coarse - 0.5, coarse + 0.51, 0.1))
    spread = (max(scores) - float(np.median(scores))) / max(max(scores), 1e-9)
    return fine, {"skewSearchContrast": round(spread, 3)}


# ---------------------------------------------------------------- orientation


def _empty_share(profile: np.ndarray) -> float:
    peak = profile.max()
    if peak <= 0:
        return 0.0
    return float((profile <= 0.04 * peak).mean())


def _windows(mask: np.ndarray, size: int = WINDOW):
    h, w = mask.shape
    step = size // 2
    for y in range(0, max(1, h - size + 1), step):
        for x in range(0, max(1, w - size + 1), step):
            yield y, x, mask[y : y + size, x : x + size]


def orientation_votes(mask: np.ndarray, size: int = WINDOW) -> tuple[float, float, int, list[float]]:
    """Return (weighted vote, agreement, windows used, line pitches); vote > 0 = vertical."""
    votes: list[tuple[float, float]] = []
    pitches: list[float] = []
    for _, _, window in _windows(mask, size):
        share = window.mean()
        if share < 0.03 or share > 0.45:
            continue
        columns = window.sum(axis=0).astype(np.float64)
        rows = window.sum(axis=1).astype(np.float64)
        vote = _empty_share(columns) - _empty_share(rows)
        if abs(vote) < 0.02:
            continue
        votes.append((vote, share))
        across = columns if vote > 0 else rows
        pitch = _pitch(across)
        if pitch:
            pitches.append(pitch)
    if not votes:
        return 0.0, 0.0, 0, pitches
    v = np.array([a for a, _ in votes])
    weight = np.array([b for _, b in votes])
    mean = float((v * weight).sum() / weight.sum())
    agreement = float(weight[np.sign(v) == np.sign(mean)].sum() / weight.sum())
    return mean, agreement, len(votes), pitches


def _pitch(profile: np.ndarray) -> float | None:
    """Line pitch = typical line width + typical gap, from the runs of a cross-line profile."""
    peak = profile.max()
    if peak <= 0:
        return None
    runs = _runs(profile > 0.04 * peak)
    if len(runs) < 2:
        return None
    starts = [s for s, _ in runs]
    pitches = np.diff(starts)
    widths = [e - s for s, e in runs]
    if not pitches.size:
        return None
    # Ignore slivers (punctuation, ruby) that would halve the pitch.
    typical = float(np.median(widths))
    keep = [p for p, w in zip(pitches, widths[:-1]) if w >= 0.5 * typical]
    return float(np.median(keep)) if keep else None


def choose_window(mask: np.ndarray) -> tuple[int, float, float, int, list[float]]:
    """Try several window sizes; keep the one whose orientation vote is clearest,
    then settle on about four line pitches."""
    best = None
    for size in (64, 128, 256):
        vote, agreement, used, pitches = orientation_votes(mask, size)
        clarity = abs(vote) * agreement if used >= 4 else 0.0
        if best is None or clarity > best[0]:
            best = (clarity, size, pitches)
    assert best is not None
    _, size, pitches = best
    if pitches:
        size = int(min(max(4.0 * float(np.median(pitches)), 64), 360))
    vote, agreement, used, pitches = orientation_votes(mask, size)
    return size, vote, agreement, used, pitches


# ---------------------------------------------------------------- 段 detection


def _runs(flags: np.ndarray) -> list[tuple[int, int]]:
    padded = np.concatenate([[False], flags, [False]]).astype(np.int8)
    d = np.diff(padded)
    return list(zip(np.nonzero(d == 1)[0].tolist(), np.nonzero(d == -1)[0].tolist()))


def _smooth(profile: np.ndarray, k: int) -> np.ndarray:
    k = max(1, k | 1)
    return np.convolve(profile, np.ones(k) / k, mode="same")


def _main_extent(profile: np.ndarray, bridge: float) -> tuple[int, int]:
    """The run of ink (gaps shorter than ``bridge`` bridged) holding the most ink."""
    busy = profile[profile > 0]
    level = float(np.percentile(busy, 90)) if busy.size else 0.0
    on = profile > 0.08 * level
    runs = _runs(on)
    if not runs:
        return 0, profile.size
    merged = [list(runs[0])]
    for s, e in runs[1:]:
        if s - merged[-1][1] < bridge:
            merged[-1][1] = e
        else:
            merged.append([s, e])
    best = max(merged, key=lambda r: profile[r[0] : r[1]].sum())
    return best[0], best[1]


def suppress_contrary(mask: np.ndarray, vertical: bool, size: int = WINDOW) -> tuple[np.ndarray, float]:
    """Blank neighbourhoods whose text clearly runs the other way (banners, captions)."""
    h, w = mask.shape
    step = size // 2
    gh, gw = max(1, (h - size) // step + 1), max(1, (w - size) // step + 1)
    grid = np.zeros((gh, gw))
    for y, x, window in _windows(mask, size):
        share = window.mean()
        if 0.03 <= share <= 0.45:
            grid[y // step, x // step] = _empty_share(window.sum(axis=0).astype(np.float64)) - _empty_share(
                window.sum(axis=1).astype(np.float64))
    if not vertical:
        grid = -grid
    padded = np.pad(grid, 1)
    smooth = sum(padded[dy : dy + gh, dx : dx + gw] for dy in range(3) for dx in range(3)) / 9
    out = mask.copy()
    removed = 0
    for gy, gx in zip(*np.nonzero(smooth < -0.04)):
        if grid[gy, gx] < 0:
            out[gy * step : gy * step + size, gx * step : gx * step + size] = False
            removed += 1
    return out, removed / max(1, gh * gw)


def find_bands(canon: np.ndarray, unit: float, size: int = WINDOW) -> tuple[list[Band], dict[str, Any]]:
    """Find 段 in a mask whose text lines run top to bottom."""
    x0, x1 = _main_extent(canon.sum(axis=0).astype(np.float64), bridge=2.5 * unit)
    y0, y1 = _main_extent(canon[:, x0:x1].sum(axis=1).astype(np.float64), bridge=3.0 * unit)
    body = canon[y0:y1, x0:x1]
    bh, bw = body.shape
    strip_w = max(int(6 * unit), 24)
    n_strips = max(1, bw // strip_w)
    strip_w = bw / n_strips
    min_gap = max(3, int(0.45 * unit))
    strips: list[dict[str, Any]] = []
    for i in range(n_strips):
        sx0, sx1 = int(i * strip_w), int((i + 1) * strip_w)
        profile = _smooth(body[:, sx0:sx1].sum(axis=1).astype(np.float64), int(unit / 4))
        if profile.sum() < 0.01 * bh * (sx1 - sx0):
            continue
        busy = profile[profile > 0]
        level = float(np.percentile(busy, 60)) if busy.size else 0.0
        low = profile <= 0.08 * level
        on = np.nonzero(~low)[0]
        if on.size == 0:
            continue
        first, last = int(on[0]), int(on[-1])
        gaps = [
            (s, e)
            for s, e in _runs(low)
            if s > first and e <= last and e - s >= min_gap
        ]
        strips.append({"x": (sx0 + sx1) / 2, "gaps": gaps, "first": first, "last": last})
    if not strips:
        return [], {"strips": 0}
    # Link gaps strip to strip into chains.
    chains: list[list[tuple[float, int, int]]] = []
    for strip in strips:
        for s, e in strip["gaps"]:
            centre = (s + e) / 2
            best_chain = None
            best_distance = 1.2 * unit
            for chain in chains:
                last_x, last_s, last_e = chain[-1]
                if last_x >= strip["x"]:
                    continue
                distance = abs((last_s + last_e) / 2 - centre)
                if distance < best_distance:
                    best_chain, best_distance = chain, distance
            if best_chain is not None:
                best_chain.append((strip["x"], s, e))
            else:
                chains.append([(strip["x"], s, e)])
    needed = max(2, math.ceil(0.6 * len(strips)))
    boundaries = [c for c in chains if len(c) >= needed]
    lines: list[tuple[float, float]] = []
    for chain in boundaries:
        xs = np.array([c[0] for c in chain])
        ys = np.array([(c[1] + c[2]) / 2 for c in chain])
        slope, intercept = np.polyfit(xs, ys, 1) if len(chain) >= 2 else (0.0, float(ys[0]))
        lines.append((float(slope), float(intercept)))
    lines.sort(key=lambda line: line[0] * bw / 2 + line[1])
    # Outer edges: ignore strips whose text starts / ends far from the others
    # (specks from the neighbouring page, a thumb), keep headers close by.
    firsts = np.array([s["first"] for s in strips], dtype=np.float64)
    lasts = np.array([s["last"] for s in strips], dtype=np.float64)
    near_top = firsts[np.abs(firsts - np.median(firsts)) <= 2.5 * unit]
    near_bottom = lasts[np.abs(lasts - np.median(lasts)) <= 2.5 * unit]
    top_text = float(near_top.min() if near_top.size else firsts.min())
    bottom_text = float(near_bottom.max() if near_bottom.size else lasts.max())
    edges = [(0.0, top_text - 0.3 * unit)] + lines + [(0.0, bottom_text + 0.3 * unit)]
    candidates: list[tuple[Band, float]] = []
    for upper, lower in itertools.pairwise(edges):
        mid_top = upper[0] * bw / 2 + upper[1]
        mid_bottom = lower[0] * bw / 2 + lower[1]
        y_top, y_bottom = max(0, int(mid_top)), min(bh, int(mid_bottom))
        region = body[y_top:y_bottom]
        ink = float(region.mean()) if region.size else 0.0
        vote = orientation_votes(region, size)[0] if region.size else 0.0
        entry = Band(0, mid_top + y0, mid_bottom + y0, (upper[0], upper[1] + y0 - upper[0] * x0),
                     (lower[0], lower[1] + y0 - lower[0] * x0), float(x0), float(x1), ink, vote)
        candidates.append((entry, float(region.sum()) if region.size else 0.0))
    biggest = max((mass for _, mass in candidates), default=0.0)
    bands: list[Band] = []
    rejected: list[dict[str, Any]] = []
    for entry, mass in candidates:
        reason = None
        if entry.bottom - entry.top < 2.0 * unit:
            reason = "too short for a 段 (header, footer or page number)"
        elif mass < 0.12 * biggest:
            reason = "little text compared with the other 段 (header, footer or page number)"
        elif entry.vote < -0.02:
            reason = "text runs the other way (caption, banner or neighbouring material)"
        if reason:
            rejected.append({"top": round(entry.top, 1), "bottom": round(entry.bottom, 1),
                             "massShare": round(mass / biggest, 3) if biggest else 0.0, "reason": reason})
        else:
            bands.append(entry)
    for i, band in enumerate(bands, 1):
        band.index = i
    evidence = {
        "strips": len(strips),
        "stripWidth": round(strip_w, 1),
        "boundaryChains": [len(c) for c in boundaries],
        "chainsNeeded": needed,
        "rejectedBands": rejected,
        "bodyBox": [x0, y0, x1, y1],
    }
    return bands, evidence


# ---------------------------------------------------------------- probe


def probe(source: Path | Image.Image) -> Layout:
    gray, scale, original = load_gray(source)
    mask, ink_evidence = ink_mask(gray)
    skew, skew_evidence = estimate_skew(mask)
    straight = _rotate(mask, skew)
    size, vote, agreement, used, pitches = choose_window(straight)
    if used < 4 or abs(vote) < 0.03:
        orientation = "UNKNOWN"
    else:
        orientation = "VERTICAL" if vote > 0 else "HORIZONTAL"
    cleaned, contrary_share = suppress_contrary(straight, orientation != "HORIZONTAL", size)
    canon = cleaned if orientation != "HORIZONTAL" else cleaned.T
    unit = float(np.median(pitches)) if pitches else 24.0
    unit = float(min(max(unit, 10.0), 120.0))
    bands, band_evidence = find_bands(canon, unit, size) if orientation != "UNKNOWN" else ([], {})
    columns = max(1, len(bands)) if orientation != "UNKNOWN" else 0
    confidence = agreement * min(1.0, abs(vote) / 0.15) if orientation != "UNKNOWN" else 0.0
    evidence = {
        **ink_evidence,
        **skew_evidence,
        "orientationVote": round(vote, 3),
        "orientationAgreement": round(agreement, 3),
        "orientationWindows": used,
        "windowSize": size,
        "linePitch": round(unit, 1),
        "contraryWindowShare": round(contrary_share, 3),
        **band_evidence,
    }
    return Layout(orientation, columns, confidence, skew, evidence, bands, scale, straight.shape[::-1], original.size)


# ---------------------------------------------------------------- cropping


def _straight_original(original: Image.Image, layout: Layout) -> Image.Image:
    return original.rotate(layout.skew_degrees, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(255, 255, 255))


def split_bands(source: Path | Image.Image, layout: Layout, margin_units: float = 0.2) -> list[Image.Image]:
    """One deskewed RGB image per 段, in reading order, outside of the 段 painted white."""
    return [crop for crop, _ in split_bands_with_offsets(source, layout, margin_units)]


def split_bands_with_offsets(
    source: Path | Image.Image, layout: Layout, margin_units: float = 0.2
) -> list[tuple[Image.Image, tuple[int, int]]]:
    """Like ``split_bands``, with each crop's top-left corner in the deskewed image
    (see ``crop_box_to_page`` to map OCR boxes back onto the original page)."""
    _, _, original = load_gray(source)
    straight = _straight_original(original, layout)
    sw, sh = straight.size
    factor = sw / layout.work_size[0]  # analysis -> full resolution
    unit = float(layout.evidence.get("linePitch", 24.0))
    margin = margin_units * unit
    crops: list[tuple[Image.Image, tuple[int, int]]] = []
    for band in layout.bands:
        # Canonical coords (cx along the lines' cross direction, cy along lines).
        def edge(line: tuple[float, float], cx: float) -> float:
            return line[0] * cx + line[1]

        cxs = (band.left, band.right)
        top = min(edge(band.top_line, cx) for cx in cxs) - margin
        bottom = max(edge(band.bottom_line, cx) for cx in cxs) + margin
        cx0, cx1 = band.left - margin, band.right + margin
        if layout.orientation == "HORIZONTAL":
            # transposed frame: image x = canonical y, image y = canonical x
            px = tuple(round(v * factor) for v in (top, cx0, bottom, cx1))
        else:
            px = tuple(round(v * factor) for v in (cx0, top, cx1, bottom))
        px = (max(0, px[0]), max(0, px[1]), min(sw, px[2]), min(sh, px[3]))
        crop = straight.crop(px)
        # White out what lies beyond the slanted boundaries.
        draw = ImageDraw.Draw(crop)
        steps = 32
        for which, line, sign in (("top", band.top_line, -1), ("bottom", band.bottom_line, 1)):
            for k in range(steps):
                ca = cx0 + (cx1 - cx0) * k / steps
                cb = cx0 + (cx1 - cx0) * (k + 1) / steps
                limit_a = edge(line, ca) + sign * margin
                limit_b = edge(line, cb) + sign * margin
                if layout.orientation == "HORIZONTAL":
                    ya, yb = ca * factor - px[1], cb * factor - px[1]
                    xa, xb = limit_a * factor - px[0], limit_b * factor - px[0]
                    if sign < 0:
                        poly = [(0, ya), (xa, ya), (xb, yb), (0, yb)]
                    else:
                        poly = [(xa, ya), (crop.width, ya), (crop.width, yb), (xb, yb)]
                else:
                    xa, xb = ca * factor - px[0], cb * factor - px[0]
                    ya, yb = limit_a * factor - px[1], limit_b * factor - px[1]
                    if sign < 0:
                        poly = [(xa, 0), (xb, 0), (xb, yb), (xa, ya)]
                    else:
                        poly = [(xa, ya), (xb, yb), (xb, crop.height), (xa, crop.height)]
                draw.polygon(poly, fill=(255, 255, 255))
        crops.append((crop, (px[0], px[1])))
    return crops


def crop_box_to_page(
    box: dict[str, float], crop_size: tuple[int, int], offset: tuple[int, int], layout: Layout
) -> dict[str, float]:
    """Map a normalized box in a 段 crop back to a normalized box on the original page
    (the axis-aligned box around the four rotated corners, clamped to the page)."""
    ow, oh = layout.original_size
    angle = math.radians(layout.skew_degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    # Size of the deskewed (rotate(expand=True)) image.
    sw = abs(ow * cos) + abs(oh * sin)
    sh = abs(ow * sin) + abs(oh * cos)
    xs, ys = [], []
    for nx, ny in ((box["left"], box["top"]), (box["right"], box["top"]), (box["left"], box["bottom"]), (box["right"], box["bottom"])):
        x = nx * crop_size[0] + offset[0] - sw / 2
        y = ny * crop_size[1] + offset[1] - sh / 2
        xs.append(x * cos - y * sin + ow / 2)
        ys.append(x * sin + y * cos + oh / 2)
    return {
        "left": min(max(min(xs) / ow, 0.0), 1.0),
        "top": min(max(min(ys) / oh, 0.0), 1.0),
        "right": min(max(max(xs) / ow, 0.0), 1.0),
        "bottom": min(max(max(ys) / oh, 0.0), 1.0),
    }


def draw_overlay(source: Path | Image.Image, layout: Layout) -> Image.Image:
    """Deskewed analysis-size picture with the 段 drawn on it, for humans."""
    _, _, original = load_gray(source)
    straight = _straight_original(original, layout)
    picture = straight.resize((layout.work_size[0], layout.work_size[1])).convert("RGB")
    draw = ImageDraw.Draw(picture)
    colours = [(220, 40, 40), (40, 140, 40), (40, 80, 220), (200, 120, 0), (150, 0, 150), (0, 150, 150)]
    for band in layout.bands:
        colour = colours[(band.index - 1) % len(colours)]
        for line in (band.top_line, band.bottom_line):
            a = (band.left, line[0] * band.left + line[1])
            b = (band.right, line[0] * band.right + line[1])
            if layout.orientation == "HORIZONTAL":
                a, b = (a[1], a[0]), (b[1], b[0])
            draw.line([a, b], fill=colour, width=4)
        mid = (band.left + 10, (band.top + band.bottom) / 2)
        if layout.orientation == "HORIZONTAL":
            mid = (mid[1], mid[0])
        draw.text(mid, f"#{band.index}", fill=colour)
    draw.text((10, 10), f"{layout.orientation} {layout.columns} cols skew {layout.skew_degrees:.1f}", fill=(220, 0, 0))
    return picture


# ---------------------------------------------------------------- NDLOCR per 段


Recognizer = Callable[[Path, int, int, str], tuple[list[dict[str, Any]], dict[str, Any]]]


def recognize_by_band(recognize: Recognizer, band_paths: list[Path], orientation: str, page_id: str) -> dict[str, Any]:
    """Run an OCR callable (``NdlocrLiteAdapter.recognize``) on each 段 image in order.

    Each 段 holds a single column of text, so NDLOCR-Lite's own line order is
    kept inside a 段, and the 段 are joined in the order of ``band_paths``.
    """
    results: list[dict[str, Any]] = []
    for number, path in enumerate(band_paths, 1):
        with Image.open(path) as image:
            width, height = image.size
        regions, provenance = recognize(path, width, height, f"{page_id}:band:{number}")
        lines = [r for r in regions if str(r.get("text", "")).strip()]
        results.append({
            "band": number,
            "image": path.name,
            "text": "\n".join(str(r["text"]) for r in lines),
            "regions": lines,
            "provenance": {k: v for k, v in provenance.items() if k != "raw"},
        })
    return {"orientation": orientation, "bands": results, "text": "\n\n".join(r["text"] for r in results)}


def command_recognizer(command: list[str], timeout: int = 600) -> Recognizer:
    """Development-only recognizer: run an NDLOCR-Lite ``ocr.py`` / exe given as a
    command line (``--sourceimg/--output`` are appended). The product path is
    ``NdlocrLiteAdapter`` with the MAGINALIA-managed ``ndlocr.json``."""
    import subprocess
    import tempfile

    from .ocr import NdlocrLiteAdapter

    def recognize(path: Path, width: int, height: int, page_id: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        with tempfile.TemporaryDirectory(prefix="maginalia-layout-ocr-") as temporary:
            completed = subprocess.run(
                [*command, "--sourceimg", str(path), "--output", temporary, "--json-only", "--device", "cpu"],
                capture_output=True, text=True, timeout=timeout, check=False, shell=False,
                cwd=Path(command[-1]).parent if command[-1].endswith(".py") else None,
            )
            if completed.returncode:
                raise RuntimeError(f"NDLOCR-Lite exited with {completed.returncode}: {completed.stderr[-500:]}")
            outputs = list(Path(temporary).glob("*.json"))
            if len(outputs) != 1:
                raise RuntimeError("NDLOCR-Lite did not create exactly one JSON output")
            raw = json.loads(outputs[0].read_text(encoding="utf-8"))
        contents = raw.get("contents") if isinstance(raw, dict) else None
        lines = contents[0] if isinstance(contents, list) and contents and isinstance(contents[0], list) else []
        regions = [NdlocrLiteAdapter._normalize_region(region, i, width, height) for i, region in enumerate(lines)]
        return regions, {"engine": "NDLOCR-Lite (development command)", "command": command}

    return recognize


MIN_CONFIDENCE_FOR_BANDS = 0.5


def recognize_page(
    recognize: Recognizer, image_path: Path, width: int, height: int, page_id: str
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The Reviewer's page OCR: when the probe finds two or more 段 with enough
    confidence, run ``recognize`` once per 段 and map the lines back onto the
    page (each tagged with ``band``, the 段 number in reading order); otherwise
    run it once on the whole page as before. ``provenance["layout"]`` records
    which way was taken and why."""
    import tempfile

    summary: dict[str, Any]
    try:
        layout = probe(image_path)
        summary = {key: value for key, value in layout.to_json().items() if key in {"orientation", "columns", "confidence", "skewDegrees"}}
    except Exception as exc:  # noqa: BLE001 - the probe must never block OCR
        layout, summary = None, {"error": type(exc).__name__}
    if layout is None or layout.orientation not in {"VERTICAL", "HORIZONTAL"} or layout.columns < 2 \
            or layout.confidence < MIN_CONFIDENCE_FOR_BANDS or layout.original_size != (width, height):
        regions, provenance = recognize(image_path, width, height, page_id)
        reason = "probe failed" if layout is None else (
            "image size differs from the page" if layout.original_size != (width, height)
            else "single 段 or low confidence")
        return regions, {**provenance, "layout": {**summary, "mode": "whole-page", "reason": reason}}
    regions: list[dict[str, Any]] = []
    bands: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="marginalia-band-ocr-") as temporary:
        # Only preparing the 段 images may fall back to one whole read; an OCR failure must still surface.
        try:
            prepared: list[tuple[Path, tuple[int, int], tuple[int, int]]] = []
            for number, (crop, offset) in enumerate(split_bands_with_offsets(image_path, layout), 1):
                path = Path(temporary) / f"band-{number:02d}.jpg"
                crop.save(path, format="JPEG", quality=95)
                prepared.append((path, offset, crop.size))
        except Exception as exc:  # noqa: BLE001 - splitting must never block OCR
            whole_regions, whole_provenance = recognize(image_path, width, height, page_id)
            return whole_regions, {**whole_provenance, "layout": {**summary, "mode": "whole-page", "reason": f"split failed: {type(exc).__name__}"}}
        for number, (path, offset, size) in enumerate(prepared, 1):
            band_regions, band_provenance = recognize(path, size[0], size[1], f"{page_id}:band:{number}")
            for region in band_regions:
                mapped = crop_box_to_page(region, size, offset, layout)
                if mapped["right"] <= mapped["left"] or mapped["bottom"] <= mapped["top"]:
                    continue
                regions.append({**region, **mapped, "band": number})
            texts = [str(r["text"]) for r in band_regions if str(r.get("text", "")).strip()]
            bands.append({"band": number, "offset": list(offset), "size": list(size), "provenance": band_provenance,
                          "lineCount": len(texts), "text": "\n".join(texts)})
    first = bands[0]["provenance"] if bands else {}
    provenance = {key: value for key, value in first.items() if key != "raw"}
    provenance["raw"] = {"bands": [{"band": b["band"], "raw": b["provenance"].get("raw")} for b in bands]}
    # ORQ-02: every 段 keeps its own engine info and its raw text (the top level
    # above is only 段 1). Older pages lack "engine"/"lineCount"/"text" here.
    provenance["layout"] = {**summary, "mode": "per-band",
                            "bands": [{**{k: v for k, v in b.items() if k != "provenance"},
                                       "engine": {k: v for k, v in b["provenance"].items() if k != "raw"}} for b in bands]}
    return regions, provenance


# ---------------------------------------------------------------- evaluation


def evaluate(labels_path: Path, report: Callable[[str], None] = print) -> dict[str, Any]:
    """Score the probe against a labels JSON: [{"file", "orientation", "columns"}, ...]."""
    labels = json.loads(labels_path.read_text(encoding="utf-8"))
    rows = []
    for item in labels:
        path = (labels_path.parent / item["file"]).resolve()
        try:
            layout = probe(path)
        except Exception as exc:  # noqa: BLE001 - a crash is a wrong answer, not the end of the run
            layout = Layout("ERROR", 0, 0.0, 0.0, {"error": repr(exc)})
        ok_orientation = layout.orientation == item["orientation"]
        ok_columns = layout.columns == item["columns"]
        rows.append({
            "file": item["file"],
            "expected": f"{item['orientation']}/{item['columns']}",
            "got": f"{layout.orientation}/{layout.columns}",
            "orientationOk": ok_orientation,
            "columnsOk": ok_columns,
            "ok": ok_orientation and ok_columns,
            "confidence": round(layout.confidence, 3),
            "skew": round(layout.skew_degrees, 2),
            "group": item.get("group", ""),
        })
        report(f"{'OK ' if rows[-1]['ok'] else 'NG '} {item['file']:<44} expected {rows[-1]['expected']:<14} "
               f"got {rows[-1]['got']:<14} conf {layout.confidence:.2f} skew {layout.skew_degrees:+.1f}")
    n = len(rows) or 1
    summary = {
        "images": len(rows),
        "orientationAccuracy": round(sum(r["orientationOk"] for r in rows) / n, 3),
        "columnsAccuracy": round(sum(r["columnsOk"] for r in rows) / n, 3),
        "accuracy": round(sum(r["ok"] for r in rows) / n, 3),
        "rows": rows,
    }
    report(f"orientation {summary['orientationAccuracy']:.1%}  columns {summary['columnsAccuracy']:.1%}  "
           f"both {summary['accuracy']:.1%}  ({len(rows)} images)")
    return summary


# ---------------------------------------------------------------- CLI


def _cmd_probe(args: argparse.Namespace) -> int:
    out_dir = Path(args.out) if args.out else None
    for name in args.images:
        path = Path(name)
        layout = probe(path)
        result = {"image": str(path), **layout.to_json()}
        if out_dir:
            target = out_dir / path.stem
            target.mkdir(parents=True, exist_ok=True)
            draw_overlay(path, layout).save(target / "overlay.png")
            band_files = []
            for band, crop in zip(layout.bands, split_bands(path, layout)):
                file = target / f"band-{band.index:02d}.png"
                crop.save(file)
                band_files.append(file.name)
            result["bandImages"] = band_files
            result["readingOrder"] = (
                "top 段 to bottom 段, lines right to left" if layout.orientation == "VERTICAL"
                else "left column to right column, lines top to bottom"
            )
            recognize: Recognizer | None = None
            if args.ndlocr_config:
                from .ocr import NdlocrLiteAdapter

                recognize = NdlocrLiteAdapter(Path(args.ndlocr_config)).recognize
            elif args.ndlocr_command:
                recognize = command_recognizer(args.ndlocr_command)
            if recognize is not None:
                ocr = recognize_by_band(recognize, [target / f for f in band_files], layout.orientation, path.stem)
                (target / "ocr.json").write_text(json.dumps(ocr, ensure_ascii=False, indent=2), encoding="utf-8")
                (target / "ocr.txt").write_text(ocr["text"], encoding="utf-8")
                result["ocr"] = "ocr.json / ocr.txt (段ごと、読み順につないだもの)"
                if args.compare_whole_page:
                    with Image.open(path) as image:
                        rgb = ImageOps.exif_transpose(image).convert("RGB")
                    whole_path = target / "whole-page.jpg"
                    rgb.save(whole_path, quality=95)
                    regions, _ = recognize(whole_path, rgb.width, rgb.height, f"{path.stem}:whole")
                    whole_path.unlink()
                    text = "\n".join(str(r["text"]) for r in regions if str(r.get("text", "")).strip())
                    (target / "ocr-whole-page.txt").write_text(text, encoding="utf-8")
                    result["ocrWholePage"] = "ocr-whole-page.txt (比較用: ページ全体を一度に渡したもの)"
            (target / "layout.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def _cmd_eval(args: argparse.Namespace) -> int:
    summary = evaluate(Path(args.labels))
    if args.json:
        Path(args.json).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0 if summary["accuracy"] >= args.min_accuracy else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m marginalia_reviewer.layout_probe",
                                     description="縦書き/横書きと段組みを判別し、段ごとの画像に分ける")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("probe", help="判別して JSON を出す（--out で段ごとの画像も書く）")
    p.add_argument("images", nargs="+")
    p.add_argument("--out", help="段ごとの画像・overlay.png・layout.json を書くフォルダー")
    p.add_argument("--ndlocr-config", help="MAGINALIA の ndlocr.json。指定すると段ごとの画像を NDLOCR-Lite にかけ、ocr.txt に読み順でつなぐ")
    p.add_argument("--ndlocr-command", nargs="+", help="開発用: NDLOCR-Lite の起動コマンド（例: python D:/ndlocr-lite/src/ocr.py）")
    p.add_argument("--compare-whole-page", action="store_true", help="比較のためページ全体の OCR も ocr-whole-page.txt に書く")
    p.set_defaults(func=_cmd_probe)
    e = sub.add_parser("eval", help="正解ラベル JSON に対する精度を出す")
    e.add_argument("labels")
    e.add_argument("--json", help="結果を書き出す JSON")
    e.add_argument("--min-accuracy", type=float, default=0.0)
    e.set_defaults(func=_cmd_eval)
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
