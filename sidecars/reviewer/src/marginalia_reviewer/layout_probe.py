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

6. A photographed spread shows the neighbouring page along one side. Before
   orientation and 段 are decided, the crease between the pages is looked for
   (a thin dark line running top to bottom, with text of the same orientation on
   both sides; ORQ-04) and what lies beyond it is painted white in the 段 crops.
   The orientation and 段 decision itself is made as before. When no single
   crease is convincing nothing is removed.

``split_bands`` cuts one image per 段 in reading order (縦書き: top 段 first;
横書き: left column first) so each can be given to NDLOCR-Lite separately.
"""
from __future__ import annotations

import argparse
import dataclasses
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
# Neighbouring page (ORQ-04). Thresholds were set on four real spreads and synthetic ones: raise
# the score / window requirements to remove less, never to remove more.
NEIGHBOR_RIDGE_SCALE = 3  # half-width (px) of the thin dark line looked for
NEIGHBOR_ROWS = 64  # rows sampled along a candidate line (10%..90% of the height)
NEIGHBOR_MAX_SLANT = 0.08  # |x_top - x_bottom| / width searched, deskewed frame (real spreads: 0.056 p68, 0.065 p70; 0.06 lost p70)
NEIGHBOR_MIN_SCORE = 0.15  # mean ridge strength along the line (small-print text columns reach 0.18, real creases 0.16-0.34)
NEIGHBOR_SCORE_RATIO = 1.6  # best passing candidate vs the next one
NEIGHBOR_MAX_SHARE = 0.30  # the neighbouring side may take at most this share of the page width (real spreads: 0.15-0.22)
NEIGHBOR_MIN_WINDOWS = 12  # text windows needed on each side of the line
NEIGHBOR_MIN_VOTE = 0.10  # orientation vote needed on each side, in the page's own orientation
NEIGHBOR_MAX_INK_SHARE = 0.40  # the neighbouring side may hold at most this much of the ink of both sides (real: 0.17 p67, 0.33 p68, 0.27 p69, 0.17 p70)
NEIGHBOR_MIN_SIDE_CONTRAST = 0.05  # the two pages of a spread differ in paper brightness (real: 0.25 p67, 0.08 p68, 0.27 p69, 0.15 p70;
# a printed rule or a gap on one flat page: 0.001). "shade" (gradual fall-off towards the crease) was
# tried instead and rejected: -0.03 on p68 and -0.02 on p70, where the crease is a step, not a ramp.
NEIGHBOR_MIN_VALLEY = 0.10  # the paper along the crease is darker than on the darker side by this much (real: 0.12-0.28, small print: <= 0.09)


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
class Neighbor:
    """The crease to the neighbouring page of a photographed spread (ORQ-04). The line is
    ``x = x_top + (x_bottom - x_top) * (y - y_top) / (y_bottom - y_top)`` in the deskewed analysis
    frame (see ``Layout.work_size``); everything on ``side`` of it is left out."""

    side: str  # "left" | "right": where the neighbouring page lies
    x_top: float
    x_bottom: float
    y_top: float
    y_bottom: float
    score: float
    confidence: float
    evidence: dict[str, Any] = field(default_factory=dict)
    rejected: str = ""  # why a found crease was not used (nothing is left out then)

    def x_at(self, y: np.ndarray | float) -> np.ndarray | float:
        return self.x_top + (self.x_bottom - self.x_top) * (y - self.y_top) / (self.y_bottom - self.y_top)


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
    neighbor: Neighbor | None = None  # ORQ-04: the neighbouring page that is left out of the 段 images
    rejected_neighbor: Neighbor | None = None  # a crease that was found but not trusted (kept for the record)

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
            **({"neighbor": self.neighbor_json()} if self.neighbor else {}),
            "frame": "canonical analysis frame: deskewed, long side "
            f"{WORK_LONG_SIDE}px, lines run top to bottom (横書き pages are transposed)",
        }


    def neighbor_json(self, neighbor: Neighbor | None = None) -> dict[str, Any] | None:
        """The crease in normalized page coordinates (top / bottom end at 10% / 90% of the height),
        with the numbers it was accepted on. Defaults to the crease in use; ``excluded`` is True for it
        and False for a ``rejected_neighbor`` (which carries ``reason``)."""
        n = neighbor or self.neighbor or self.rejected_neighbor
        if n is None:
            return None
        top = deskewed_point_to_page(self, n.x_top, n.y_top)
        bottom = deskewed_point_to_page(self, n.x_bottom, n.y_bottom)
        info = n.evidence
        record: dict[str, Any] = {
            "side": n.side, "excluded": not n.rejected, "method": "ridge-line",
            "top": {"x": round(top[0], 4), "y": round(top[1], 4)},
            "bottom": {"x": round(bottom[0], 4), "y": round(bottom[1], 4)},
            "xTop": round(top[0], 4), "xBottom": round(bottom[0], 4),
            "confidence": round(n.confidence, 3), "score": round(n.score, 4),
            "inkShare": info.get("inkShare"), "valley": info.get("valley"), "shade": info.get("shade"), "sideContrast": info.get("sideContrast"),
            "windows": {"left": info.get("left", {}).get("windows"), "right": info.get("right", {}).get("windows")},
        }
        if n.rejected:
            record["reason"] = n.rejected
        return record


def deskewed_point_to_page(layout: Layout, x: float, y: float) -> tuple[float, float]:
    """A point of the deskewed analysis frame -> normalized coordinates on the original page
    (same transform as ``crop_box_to_page``)."""
    ow, oh = layout.original_size
    angle = math.radians(layout.skew_degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    sw = abs(ow * cos) + abs(oh * sin)
    sh = abs(ow * sin) + abs(oh * cos)
    factor = sw / layout.work_size[0]
    px, py = x * factor - sw / 2, y * factor - sh / 2
    return (px * cos - py * sin + ow / 2) / ow, (px * sin + py * cos + oh / 2) / oh


# ---------------------------------------------------------------- image basics


def load_original_rgb(source: Path | Image.Image) -> Image.Image:
    """Return EXIF-transposed RGB image at original resolution, closing opened files."""
    if isinstance(source, (str, Path)):
        with Image.open(source) as opened:
            return ImageOps.exif_transpose(opened).convert("RGB")
    return ImageOps.exif_transpose(source).convert("RGB")


def load_gray(source: Path | Image.Image) -> tuple[np.ndarray, float, Image.Image]:
    """Return (gray 0..1 at analysis size, scale = work/original, original RGB)."""
    image = load_original_rgb(source)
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


# ---------------------------------------------------------------- neighbouring page (ORQ-04)


def _box_mean_x(a: np.ndarray, k: int) -> np.ndarray:
    """Horizontal box mean over ``k`` columns (edge padded), same shape as ``a``."""
    k = k | 1
    r = k // 2
    c = np.cumsum(np.pad(a, ((0, 0), (r + 1, r)), mode="edge"), axis=1, dtype=np.float64)
    return ((c[:, k:] - c[:, :-k]) / k).astype(np.float32)


def _rotate_gray(gray: np.ndarray, degrees: float) -> tuple[np.ndarray, np.ndarray]:
    """The deskewed grey picture (same geometry as ``_rotate`` of the mask) and the mask of pixels
    that come from the photo; the corners the rotation adds are filled with the median grey."""
    fill = int(round(float(np.median(gray)) * 255))
    picture = Image.fromarray((np.clip(gray, 0, 1) * 255).astype(np.uint8))
    rotated = picture.rotate(degrees, resample=Image.Resampling.BILINEAR, expand=True, fillcolor=fill)
    valid = Image.new("L", picture.size, 255).rotate(degrees, resample=Image.Resampling.NEAREST, expand=True, fillcolor=0)
    return np.asarray(rotated, dtype=np.float32) / 255.0, np.asarray(valid) > 127


def _crease_scores(straight_gray: np.ndarray, valid: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Mean thin-dark-line strength along every near-vertical line (x_top, x_bottom) on a 3 px grid.
    Returns (scores[top, bottom], xs, sampled rows). Thin lines, not edges: the strength is how much
    darker a column a few pixels wide is than the paper on both of its sides, so page-shading steps,
    ink strokes (short) and the photo border are weak, while the crease is a long continuous line."""
    h, w = straight_gray.shape
    flat = straight_gray / np.maximum(_box_mean_x(_box_mean_x(straight_gray.T, 121).T, 121), 0.05)
    s = NEIGHBOR_RIDGE_SCALE
    centre = _box_mean_x(flat, 2 * s + 1)
    side = _box_mean_x(flat, 3 * s)
    ridge = np.clip(0.5 * (np.roll(side, 2 * s + 1, axis=1) + np.roll(side, -(2 * s + 1), axis=1)) - centre, 0.0, None)
    ridge[~valid] = 0.0
    ridge = _box_mean_x(ridge.T, 15).T  # a little vertical smoothing (the line is not exactly straight)
    rows = np.linspace(int(0.1 * h), int(0.9 * h) - 1, NEIGHBOR_ROWS).astype(int)
    sampled = ridge[rows]
    xs = np.arange(10, w - 10, 3)
    t = np.linspace(0.0, 1.0, NEIGHBOR_ROWS)
    scores = np.zeros((len(xs), len(xs)), dtype=np.float32)
    reach = NEIGHBOR_MAX_SLANT * w
    for i, x_top in enumerate(xs):
        j = np.nonzero(np.abs(xs - x_top) <= reach)[0]
        line = np.clip((x_top + (xs[j][:, None] - x_top) * t[None, :]).astype(int), 0, w - 1)
        scores[i, j] = sampled[np.arange(NEIGHBOR_ROWS)[None, :], line].mean(axis=1)
    return scores, xs, rows


def _crease_shading(
    straight_gray: np.ndarray, x_top: float, x_bottom: float, y_a: float, y_b: float
) -> tuple[float, float, float]:
    """(valley, shade, side contrast) of the paper around a candidate line, all 0..1.

    The 90th percentile of the grey level down the line (and beside it) ignores ink, even small dense
    print. ``valley``: how much darker the paper is on the line than on the darker of its two sides
    (12..40 px out). ``shade``: how much darker it is 8..14 px from the line than 25..40 px from it, on
    the side where that is largest (recorded only: it is not a gate, see NEIGHBOR_MIN_SIDE_CONTRAST).
    ``side contrast``: the difference of the mean paper level of the two sides, the largest over three
    distances (12..40, 30..120, 60..200 px). The two pages of a bound spread lie at different angles and
    so differ in brightness; a printed rule or a gap between text columns lies on one flat page."""
    h, w = straight_gray.shape
    rows = np.arange(int(0.1 * h), int(0.9 * h))
    xs = x_top + (x_bottom - x_top) * (rows - y_a) / (y_b - y_a)
    level = {
        dx: float(np.percentile(straight_gray[rows, np.clip(np.round(xs + dx).astype(int), 0, w - 1)], 90))
        for dx in range(-40, 41)
    }

    def mean(lo: int, hi: int) -> float:
        return float(np.mean([level[dx] for dx in range(lo, hi + 1)]))

    def far(lo: int, hi: int) -> float:  # |left - right| at a distance, sampled every 4 px
        both = [
            float(np.mean([np.percentile(straight_gray[rows, np.clip(np.round(xs + sgn * dx).astype(int), 0, w - 1)], 90)
                           for dx in range(lo, hi + 1, 4)]))
            for sgn in (-1, 1)
        ]
        return abs(both[0] - both[1])

    centre = min(level[dx] for dx in range(-2, 3))
    valley = min(mean(-40, -12), mean(12, 40)) - centre
    shade = max(mean(-40, -25) - mean(-14, -8), mean(25, 40) - mean(8, 14))
    return valley, shade, max(far(12, 40), far(30, 120), far(60, 200))


def detect_neighbor(
    straight_gray: np.ndarray, valid: np.ndarray, straight_mask: np.ndarray, vertical: bool, window: int
) -> tuple[Neighbor | None, dict[str, Any]]:
    """Find the crease to the neighbouring page of a photographed spread, or say why not.

    A candidate is a near-vertical thin dark line that (1) is strong, (2) has text of the page's own
    orientation on both sides (so the page edge against the desk, a hand, a phone are not it),
    (3) leaves the neighbouring side a minor part of the width, (4) has shaded paper along it and a
    different paper brightness on its two sides (a crease, not a gap between text columns or a printed
    rule), and (5) clearly beats every other
    candidate that passes (1)-(4). The neighbouring side must also hold only a minor part of the ink.
    Anything less convincing returns None (or a ``Neighbor`` with ``rejected`` set, kept for the
    record): removing no text is the safe answer."""
    h, w = straight_gray.shape
    scores, xs, rows = _crease_scores(straight_gray, valid)
    mid = (xs[:, None] + xs[None, :]) / 2.0
    remaining = scores.copy()
    sign = 1.0 if vertical else -1.0
    y_a, y_b = float(rows[0]), float(rows[-1])
    yy = np.arange(h)
    columns = np.arange(w)[None, :]
    band = slice(int(0.1 * h), int(0.9 * h))
    passing: list[tuple[float, float, float, str, dict[str, Any]]] = []
    seen = 0
    for _ in range(8):
        i, j = np.unravel_index(int(np.argmax(remaining)), remaining.shape)
        score = float(remaining[i, j])
        if score < 0.5 * NEIGHBOR_MIN_SCORE:
            break
        seen += 1
        centre = float(mid[i, j])
        remaining[np.abs(mid - centre) < 45] = 0.0
        x_top, x_bottom = float(xs[i]), float(xs[j])
        line = x_top + (x_bottom - x_top) * (yy - y_a) / (y_b - y_a)
        sides = {"left": valid & (columns < line[:, None] - 4), "right": valid & (columns > line[:, None] + 4)}
        info: dict[str, Any] = {}
        ink: dict[str, int] = {}
        ok = score >= NEIGHBOR_MIN_SCORE
        for name, region in sides.items():
            part = straight_mask & region
            part[: band.start] = False
            part[band.stop :] = False
            vote, _, used, _ = orientation_votes(part, window)
            ink[name] = int(part.sum())
            info[name] = {"share": round(float(region[band].mean()), 3), "windows": used, "vote": round(vote, 3)}
            ok = ok and used >= NEIGHBOR_MIN_WINDOWS and sign * vote >= NEIGHBOR_MIN_VOTE
        if not ok:
            continue
        valley, shade, contrast = _crease_shading(straight_gray, x_top, x_bottom, y_a, y_b)
        info["valley"], info["shade"], info["sideContrast"] = round(valley, 3), round(shade, 3), round(contrast, 3)
        if valley < NEIGHBOR_MIN_VALLEY or contrast < NEIGHBOR_MIN_SIDE_CONTRAST:
            continue
        left_share, right_share = info["left"]["share"], info["right"]["share"]
        neighbor_side = "left" if left_share < right_share else "right"
        total = left_share + right_share
        if total <= 0 or info[neighbor_side]["share"] / total > NEIGHBOR_MAX_SHARE:
            continue
        info["inkShare"] = round(ink[neighbor_side] / max(1, ink["left"] + ink["right"]), 3)
        passing.append((score, x_top, x_bottom, neighbor_side, info))
    search = {"candidatesChecked": seen, "passing": len(passing)}
    if not passing:
        return None, {**search, "reason": "no crease with text on both sides"}
    passing.sort(key=lambda item: -item[0])
    best = passing[0]
    if len(passing) > 1 and best[0] < NEIGHBOR_SCORE_RATIO * passing[1][0]:
        return None, {**search, "reason": "several creases of similar strength"}
    score, x_top, x_bottom, side, info = best
    confidence = min(1.0, score / 0.20)
    found = Neighbor(side, x_top, x_bottom, y_a, y_b, score, confidence, info)
    if info["inkShare"] > NEIGHBOR_MAX_INK_SHARE:
        found.rejected = "neighbor ink share too large"
        return found, {**search, "reason": found.rejected}
    return found, {**search, "reason": "crease found"}


# ---------------------------------------------------------------- probe


def _orientation_of(vote: float, used: int) -> str:
    if used < 4 or abs(vote) < 0.03:
        return "UNKNOWN"
    return "VERTICAL" if vote > 0 else "HORIZONTAL"


def probe(source: Path | Image.Image, detect_neighbor_page: bool = True) -> Layout:
    """Decide orientation and 段. With ``detect_neighbor_page`` (ORQ-04), the crease to the neighbouring
    page of a photographed spread is also looked for (``Layout.neighbor``); the 段 are found exactly as
    without it, and ``split_bands_with_offsets`` leaves the neighbouring side out of every 段 image.
    (Trimming the analysis itself was tried: on one real spread the page's header strip then became a
    spurious third 段, so the decision stays as it was and only what is read changes.)"""
    gray, scale, original = load_gray(source)
    mask, ink_evidence = ink_mask(gray)
    skew, skew_evidence = estimate_skew(mask)
    straight = _rotate(mask, skew)
    size, vote, agreement, used, pitches = choose_window(straight)
    orientation = _orientation_of(vote, used)
    neighbor: Neighbor | None = None
    rejected_neighbor: Neighbor | None = None
    neighbor_evidence: dict[str, Any] = {}
    if detect_neighbor_page and orientation != "UNKNOWN":
        try:
            straight_gray, valid = _rotate_gray(gray, skew)
            if straight_gray.shape == straight.shape:
                neighbor, neighbor_evidence = detect_neighbor(straight_gray, valid, straight, orientation == "VERTICAL", size)
                if neighbor is not None and neighbor.rejected:
                    rejected_neighbor, neighbor = neighbor, None
        except Exception as exc:  # noqa: BLE001 - the search must never block the probe
            neighbor, neighbor_evidence = None, {"reason": f"search failed: {type(exc).__name__}"}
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
        **({"neighborSearch": neighbor_evidence} if neighbor_evidence else {}),
    }
    return Layout(orientation, columns, confidence, skew, evidence, bands, scale, straight.shape[::-1], original.size, neighbor, rejected_neighbor)


# ---------------------------------------------------------------- cropping


def _straight_original(original: Image.Image, layout: Layout) -> Image.Image:
    return original.rotate(layout.skew_degrees, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(255, 255, 255))


def _paint_neighbor_white(straight: Image.Image, neighbor: Neighbor, factor: float) -> None:
    """Paint the neighbouring page (beyond the crease line) white on the deskewed full-resolution picture."""
    sw, sh = straight.size
    # The paint reaches the width of the crease line into the page's own side, so no part of the dark
    # line is left to be read as a character ("|", "1"); the line is a few pixels, a character is not.
    bite = NEIGHBOR_RIDGE_SCALE * factor * (1.0 if neighbor.side == "left" else -1.0)
    x_at_top = float(neighbor.x_at(0.0)) * factor + bite
    x_at_bottom = float(neighbor.x_at(sh / factor)) * factor + bite
    edge = -1.0 if neighbor.side == "left" else sw + 1.0
    polygon = [(x_at_top, 0), (edge, 0), (edge, sh), (x_at_bottom, sh)]
    ImageDraw.Draw(straight).polygon(polygon, fill=(255, 255, 255))


def _clip_to_crease(px: tuple[int, int, int, int], neighbor: Neighbor, factor: float) -> tuple[int, int, int, int]:
    """Shrink a crop box (deskewed full-resolution pixels) so it stops at the crease line."""
    ys = np.array([px[1] / factor, px[3] / factor])
    xs = neighbor.x_at(ys) * factor
    if neighbor.side == "left":
        left = max(px[0], int(math.floor(float(xs.min()))))
        return (min(left, px[2] - 1), px[1], px[2], px[3])
    right = min(px[2], int(math.ceil(float(xs.max()))))
    return (px[0], px[1], max(right, px[0] + 1), px[3])


def split_bands(source: Path | Image.Image, layout: Layout, margin_units: float = 0.2) -> list[Image.Image]:
    """One deskewed RGB image per 段, in reading order, outside of the 段 painted white."""
    return [crop for crop, _ in split_bands_with_offsets(source, layout, margin_units)]


def split_bands_with_offsets(
    source: Path | Image.Image, layout: Layout, margin_units: float = 0.2
) -> list[tuple[Image.Image, tuple[int, int]]]:
    """Like ``split_bands``, with each crop's top-left corner in the deskewed image
    (see ``crop_box_to_page`` to map OCR boxes back onto the original page)."""
    original = load_original_rgb(source)
    straight = _straight_original(original, layout)
    sw, sh = straight.size
    factor = sw / layout.work_size[0]  # analysis -> full resolution
    if layout.neighbor is not None:
        _paint_neighbor_white(straight, layout.neighbor, factor)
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
        if layout.neighbor is not None:
            px = _clip_to_crease(px, layout.neighbor, factor)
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
    original = load_original_rgb(source)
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
    if layout.neighbor is not None:
        n = layout.neighbor
        draw.line([(float(n.x_at(0.0)), 0), (float(n.x_at(float(layout.work_size[1]))), layout.work_size[1])], fill=(255, 140, 0), width=4)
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
NARROW_BAND_UNITS = 3.0  # a 段 image clipped to less than this many line pitches wide is dropped
NARROW_BAND_SHARE = 0.15  # ... or to less than this share of the widest 段 image


def _neighbor_record(layout: Any, excluded: bool, reason: str = "") -> dict[str, Any] | None:
    """The crease for ``provenance["layout"]["neighbor"]``; ``excluded`` says whether it was really left
    out of what was read. Recording must never block OCR, so any failure just omits it."""
    try:
        if getattr(layout, "neighbor", None) is None and getattr(layout, "rejected_neighbor", None) is None:
            return None
        record = layout.neighbor_json()
        if record is None:
            return None
        record = {**record, "excluded": excluded}
        if excluded:
            record.pop("reason", None)
        else:  # a crease that was not trusted says so; otherwise the reason it was not used
            record["reason"] = record.get("reason") or reason
        return record
    except Exception:  # noqa: BLE001
        return None


def _drop_narrow_bands(
    crops: list[tuple[Image.Image, tuple[int, int]]], layout: Layout
) -> tuple[list[tuple[Image.Image, tuple[int, int]]], list[dict[str, Any]]]:
    """Drop 段 images that the crease clip left (almost) empty; the rest keep their order.
    Returns (kept, dropped) where ``dropped`` records the 段 number before renumbering, its size and why."""
    angle = math.radians(layout.skew_degrees)
    ow, oh = layout.original_size
    factor = (abs(ow * math.cos(angle)) + abs(oh * math.sin(angle))) / layout.work_size[0]
    unit_px = float(layout.evidence.get("linePitch", 24.0)) * factor
    widest = max((crop.size[0] for crop, _ in crops), default=0)
    minimum = max(NARROW_BAND_UNITS * unit_px, NARROW_BAND_SHARE * widest)
    kept: list[tuple[Image.Image, tuple[int, int]]] = []
    dropped: list[dict[str, Any]] = []
    for number, (crop, offset) in enumerate(crops, 1):
        if crop.size[0] < minimum:
            dropped.append({"band": number, "size": list(crop.size), "reason": "narrow after clipping at the crease"})
        else:
            kept.append((crop, offset))
    return kept, dropped


def recognize_page(
    recognize: Recognizer, image_path: Path, width: int, height: int, page_id: str, exclude_neighbor: bool = True
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The Reviewer's page OCR: when the probe finds two or more 段 with enough
    confidence, run ``recognize`` once per 段 and map the lines back onto the
    page (each tagged with ``band``, the 段 number in reading order); otherwise
    run it once on the whole page as before. ``provenance["layout"]`` records
    which way was taken and why.

    ORQ-04: the neighbouring page of a photographed spread is left out of the 段 images when the
    probe finds its crease. ``provenance["layout"]["neighbor"]`` records the crease and its numbers, and
    ``excluded`` says whether it was actually left out (it is not when the page is read whole, when the
    split failed, when too few 段 are left, or when the crease was not trusted: ``reason``).
    ``neighborSearch`` is a short reason when no crease was used. ``exclude_neighbor=False`` (a
    selected rectangle, ORQ-08) skips the search."""
    import tempfile

    summary: dict[str, Any]
    try:
        layout = probe(image_path) if exclude_neighbor else probe(image_path, detect_neighbor_page=False)
        summary = {key: value for key, value in layout.to_json().items() if key in {"orientation", "columns", "confidence", "skewDegrees"}}
        search = (getattr(layout, "evidence", None) or {}).get("neighborSearch")
        if isinstance(search, dict) and isinstance(search.get("reason"), str) and getattr(layout, "neighbor", None) is None:
            summary["neighborSearch"] = search["reason"]
    except Exception as exc:  # noqa: BLE001 - the probe must never block OCR
        layout, summary = None, {"error": type(exc).__name__}
    if layout is None or layout.orientation not in {"VERTICAL", "HORIZONTAL"} or layout.columns < 2 \
            or layout.confidence < MIN_CONFIDENCE_FOR_BANDS or layout.original_size != (width, height):
        regions, provenance = recognize(image_path, width, height, page_id)
        reason = "probe failed" if layout is None else (
            "image size differs from the page" if layout.original_size != (width, height)
            else "single 段 or low confidence")
        record = _neighbor_record(layout, False, "read as a whole page") if layout is not None else None
        return regions, {**provenance, "layout": {**summary, **({"neighbor": record} if record else {}), "mode": "whole-page", "reason": reason}}
    regions: list[dict[str, Any]] = []
    bands: list[dict[str, Any]] = []
    dropped: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="marginalia-band-ocr-") as temporary:
        # Only preparing the 段 images may fall back to one whole read; an OCR failure must still surface.
        try:
            crops = split_bands_with_offsets(image_path, layout)
            neighbor_reason = ""
            if getattr(layout, "neighbor", None) is not None:
                kept, dropped = _drop_narrow_bands(crops, layout)
                if len(kept) < 2:  # nothing worth reading would be left: read as if no crease was found
                    crops, dropped = split_bands_with_offsets(image_path, dataclasses.replace(layout, neighbor=None)), []
                    neighbor_reason = "too few 段 left after the crease"
                else:
                    crops = kept
            prepared: list[tuple[Path, tuple[int, int], tuple[int, int]]] = []
            for number, (crop, offset) in enumerate(crops, 1):
                path = Path(temporary) / f"band-{number:02d}.jpg"
                crop.save(path, format="JPEG", quality=95)
                prepared.append((path, offset, crop.size))
            used_neighbor = getattr(layout, "neighbor", None) is not None and not neighbor_reason
            record = _neighbor_record(layout, used_neighbor, neighbor_reason)
            if record:
                summary["neighbor"] = record
        except Exception as exc:  # noqa: BLE001 - splitting must never block OCR
            whole_regions, whole_provenance = recognize(image_path, width, height, page_id)
            record = _neighbor_record(layout, False, f"split failed: {type(exc).__name__}")
            return whole_regions, {**whole_provenance, "layout": {**summary, **({"neighbor": record} if record else {}),
                                                                  "mode": "whole-page", "reason": f"split failed: {type(exc).__name__}"}}
        for number, (path, offset, size) in enumerate(prepared, 1):
            band_regions, band_provenance = recognize(path, size[0], size[1], f"{page_id}:band:{number}")
            kept_texts: list[str] = []
            for region in band_regions:
                mapped = crop_box_to_page(region, size, offset, layout)
                if mapped["right"] <= mapped["left"] or mapped["bottom"] <= mapped["top"]:
                    continue
                regions.append({**region, **mapped, "band": number})
                if str(region.get("text", "")).strip():
                    kept_texts.append(str(region["text"]))
            bands.append({"band": number, "offset": list(offset), "size": list(size), "provenance": band_provenance,
                          "lineCount": len(kept_texts), "text": "\n".join(kept_texts)})
    first = bands[0]["provenance"] if bands else {}
    provenance = {key: value for key, value in first.items() if key != "raw"}
    provenance["raw"] = {"bands": [{"band": b["band"], "raw": b["provenance"].get("raw")} for b in bands]}
    # ORQ-02: every 段 keeps its own engine info and its raw text (the top level
    # above is only 段 1). Older pages lack "engine"/"lineCount"/"text" here.
    provenance["layout"] = {**summary, "mode": "per-band",
                            **({"droppedBands": dropped} if dropped else {}),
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
