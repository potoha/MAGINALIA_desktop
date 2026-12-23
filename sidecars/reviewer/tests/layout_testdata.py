"""Labelled page images for the layout probe (縦書き/横書き × 段組み).

Two sources:

* ``synthetic_pages()``: pages rendered here from random kana/kanji (no real
  text), for 縦書き/横書き × 1..4 段, each also tilted, shadowed or put in
  perspective like a phone photo.
* ``photo_derivatives(photo, labels)``: variants of a real photographed page
  whose correct answer the user gave (tilt, stronger shadow, low contrast,
  blur, smaller size, crops with fewer 段, a 90° turn). The photo itself is
  not committed (the repository is public); point to it with
  ``MAGINALIA_LAYOUT_PHOTO``.

CLI: ``python tests/layout_testdata.py <out-dir> [--photo page.jpg --photo-label VERTICAL/4]``
writes the images and ``labels.json`` for ``python -m marginalia_reviewer.layout_probe eval``.
"""
from __future__ import annotations

import argparse
import json
import random
from collections.abc import Iterator
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf",
    "/usr/share/fonts/opentype/ipafont-mincho/ipam.ttf",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "C:/Windows/Fonts/msmincho.ttc",
    "C:/Windows/Fonts/msgothic.ttc",
    "C:/Windows/Fonts/YuGothM.ttc",
    "C:/Windows/Fonts/meiryo.ttc",
    "/System/Library/Fonts/ヒラギノ明朝 ProN.ttc",
]

KANA = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだでどばびぶべぼ"
KANJI = "日本人文学史年月時代作家小説戦後昭和明治大正生死家族東京都市社会国民政治経済文化思想研究論文書店出版新聞雑誌発表活動運動同人詩歌劇評論部隊兵士自身言葉行動影響関係世界近代"
PUNCT = "、。「」"


def find_font() -> str | None:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).is_file():
            return candidate
    return None


def _text(rng: random.Random, length: int) -> str:
    out = []
    while len(out) < length:
        r = rng.random()
        if r < 0.45:
            out.append(rng.choice(KANA))
        elif r < 0.93:
            out.append(rng.choice(KANJI))
        else:
            out.append(rng.choice(PUNCT))
    return "".join(out)


def render_page(
    orientation: str,
    columns: int,
    seed: int = 0,
    size: tuple[int, int] = (1240, 1754),
    font_px: int = 26,
    header: bool = True,
) -> Image.Image:
    """Render a clean page: ``orientation`` VERTICAL/HORIZONTAL, ``columns`` 段."""
    font_path = find_font()
    if font_path is None:
        raise RuntimeError("no Japanese font found")
    font = ImageFont.truetype(font_path, font_px)
    small = ImageFont.truetype(font_path, int(font_px * 0.8))
    rng = random.Random(seed * 1009 + columns * 31 + (orientation == "VERTICAL"))
    w, h = size
    page = Image.new("L", size, 250)
    draw = ImageDraw.Draw(page)
    margin = int(0.08 * w)
    gutter = int(2.2 * font_px)
    pitch_line = int(1.75 * font_px)
    pitch_char = int(1.04 * font_px)
    if header:
        draw.text((margin, margin // 2), _text(rng, 6), font=small, fill=30)
        draw.text((w - margin - font_px * 2, h - margin // 2 - font_px), str(rng.randint(10, 999)), font=small, fill=30)
    top, bottom, left, right = margin + font_px, h - margin - font_px, margin, w - margin

    def paragraph_line_lengths(capacity: int, count: int) -> list[int]:
        lengths = []
        for _ in range(count):
            lengths.append(capacity if rng.random() > 0.18 else rng.randint(capacity // 5, capacity - 1))
        return lengths

    if orientation == "VERTICAL":
        tier_h = (bottom - top - (columns - 1) * gutter) / columns
        capacity = int(tier_h // pitch_char)
        if capacity < 8:
            raise ValueError("段 too short for this font size (fewer than 8 characters a line)")
        n_lines = int((right - left) // pitch_line)
        for t in range(columns):
            y0 = top + t * (tier_h + gutter)
            for i, length in enumerate(paragraph_line_lengths(capacity, n_lines)):
                x = right - (i + 1) * pitch_line + (pitch_line - font_px) // 2
                for k, ch in enumerate(_text(rng, length)):
                    draw.text((x, y0 + k * pitch_char), ch, font=font, fill=25)
    else:
        col_w = (right - left - (columns - 1) * gutter) / columns
        capacity = int(col_w // pitch_char)
        if capacity < 8:
            raise ValueError("column too narrow for this font size (fewer than 8 characters a line)")
        n_lines = int((bottom - top) // pitch_line)
        for c in range(columns):
            x0 = left + c * (col_w + gutter)
            for i, length in enumerate(paragraph_line_lengths(capacity, n_lines)):
                y = top + i * pitch_line
                draw.text((x0, y), _text(rng, length), font=font, fill=25)
    return page.convert("RGB")


# ------------------------------------------------------------ photo-like damage


def tilt(image: Image.Image, degrees: float) -> Image.Image:
    return image.rotate(degrees, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(90, 80, 70))


def shadow(image: Image.Image, strength: float = 0.55, seed: int = 0) -> Image.Image:
    """A soft dark blob (hand / phone shadow) over the lower part plus a gradient."""
    rng = random.Random(seed)
    w, h = image.size
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    x0 = int(w * rng.uniform(0.2, 0.4))
    d.rectangle([x0, int(h * 0.5), x0 + int(w * 0.35), h], fill=int(255 * strength))
    d.ellipse([x0 - w // 6, int(h * 0.75), x0 + w // 8, h + h // 5], fill=int(255 * strength))
    mask = mask.filter(ImageFilter.GaussianBlur(w / 60))
    gradient = Image.linear_gradient("L").resize((w, h)).point(lambda v: int(v * 0.25))
    dark = Image.new("RGB", (w, h), (0, 0, 0))
    out = Image.composite(dark, image, mask)
    return Image.composite(dark, out, gradient)


def perspective(image: Image.Image, amount: float = 0.04) -> Image.Image:
    w, h = image.size
    dx = amount * w
    quad = (dx, 0, -dx * 0.3, h, w + dx * 0.3, h, w - dx, 0)  # NW, SW, SE, NE corners of the source
    return image.transform((w, h), Image.Transform.QUAD, quad, resample=Image.Resampling.BICUBIC, fillcolor=(90, 80, 70))


def low_contrast(image: Image.Image) -> Image.Image:
    return image.point(lambda v: int(110 + v * 0.45))


def blur(image: Image.Image, radius: float = 1.6) -> Image.Image:
    return image.filter(ImageFilter.GaussianBlur(radius))


def downscale(image: Image.Image, factor: float = 0.4) -> Image.Image:
    return image.resize((int(image.width * factor), int(image.height * factor)), Image.Resampling.LANCZOS)


def spread(
    orientation: str = "VERTICAL",
    columns: int = 2,
    seed: int = 0,
    neighbor_side: str = "right",
    share: float = 0.25,
    slant: int = 14,
    gutter_trim: int = 0,
    neighbor_brightness: float = 0.88,
) -> tuple[Image.Image, float]:
    """A photographed spread (ORQ-04): the page, a thin dark crease running top to bottom (slightly
    slanted, shaded on both sides like a bound book) and a part of the neighbouring page, which holds
    other random text. ``share`` is the neighbouring part's share of the picture width. Returns the
    image and the crease's x at mid height as a share of the image width. ``gutter_trim`` removes that
    many pixels of the neighbouring page's own margin, so its text lies that much closer to the crease
    (inside the analysed text range). The neighbouring page is ``neighbor_brightness`` times as bright:
    the two pages of a bound spread lie at different angles."""
    page = render_page(orientation, columns, seed)
    other = render_page(orientation, columns, seed + 101)
    w, h = page.size
    nw = int(w * share / (1 - share))
    # the neighbouring page shows its edge nearest to the crease
    part = other.crop((gutter_trim, 0, gutter_trim + nw, h)) if neighbor_side == "right" else other.crop((w - nw - gutter_trim, 0, w - gutter_trim, h))
    part = part.point(lambda v: int(v * neighbor_brightness))
    canvas = Image.new("RGB", (w + nw, h), (250, 250, 250))
    crease = w if neighbor_side == "right" else nw
    canvas.paste(page, (0, 0) if neighbor_side == "right" else (nw, 0))
    canvas.paste(part, (w, 0) if neighbor_side == "right" else (0, 0))
    # shade both sides towards the crease
    shade = Image.new("L", canvas.size, 0)
    sd = ImageDraw.Draw(shade)
    for k in range(40):
        level = int(70 * (1 - k / 40) ** 2)
        sd.rectangle([crease - k - 1, 0, crease - k, h], fill=level)
        sd.rectangle([crease + k, 0, crease + k + 1, h], fill=level)
    canvas = Image.composite(Image.new("RGB", canvas.size, (0, 0, 0)), canvas, shade)
    draw = ImageDraw.Draw(canvas)
    draw.polygon([(crease - slant // 2 - 2, 0), (crease - slant // 2 + 2, 0), (crease + slant // 2 + 2, h), (crease + slant // 2 - 2, h)], fill=(95, 95, 95))
    return canvas, crease / canvas.width


VARIANTS = {
    "clean": lambda im, s: im,
    "tilt+3": lambda im, s: tilt(im, 3),
    "tilt-6": lambda im, s: tilt(im, -6),
    "shadow": lambda im, s: shadow(im, 0.6, s),
    "persp+shadow": lambda im, s: shadow(perspective(tilt(im, 1.5)), 0.5, s),
    "small+blur": lambda im, s: blur(downscale(im, 0.5), 0.8),
}


def synthetic_pages(seeds: tuple[int, ...] = (0,), variants: tuple[str, ...] = tuple(VARIANTS)) -> Iterator[tuple[str, Image.Image, str, int]]:
    """Yield (name, image, orientation, columns)."""
    for orientation in ("VERTICAL", "HORIZONTAL"):
        for columns in (1, 2, 3, 4):
            for seed in seeds:
                base = render_page(orientation, columns, seed)
                for variant in variants:
                    name = f"syn-{orientation[0].lower()}{columns}-s{seed}-{variant}"
                    yield name, VARIANTS[variant](base, seed), orientation, columns


def random_pages(seeds: tuple[int, ...] = (5, 6, 7)) -> Iterator[tuple[str, Image.Image, str, int]]:
    """Held-out style pages: random font size, page shape, tilt (±10°), shadow,
    perspective and blur. Combinations with fewer than 8 characters a line are skipped."""
    rng = random.Random(sum(seeds) * 7919)
    for orientation in ("VERTICAL", "HORIZONTAL"):
        for columns in (1, 2, 3, 4, 5):
            for seed in seeds:
                font_px = rng.choice([16, 20, 30, 38])
                size = rng.choice([(1240, 1754), (1754, 1240), (1000, 1500)])
                header = rng.random() < 0.7
                angle = rng.uniform(-10, 10)
                dark, strength = rng.random() < 0.6, rng.uniform(0.3, 0.7)
                warp, soften = rng.random() < 0.4, rng.random() < 0.4
                try:
                    image = render_page(orientation, columns, seed, size=size, font_px=font_px, header=header)
                except ValueError:
                    continue
                image = tilt(image, angle)
                if dark:
                    image = shadow(image, strength, seed)
                if warp:
                    image = perspective(image, 0.03)
                if soften:
                    image = blur(downscale(image, 0.6), 0.8)
                name = f"rnd-{orientation[0].lower()}{columns}-s{seed}-f{font_px}-{size[0]}x{size[1]}-a{angle:+.0f}"
                yield name, image, orientation, columns


def photo_derivatives(photo: Path, orientation: str, columns: int) -> Iterator[tuple[str, Image.Image, str, int]]:
    """Variants of the user's photographed page. Crops assume the 4段 縦書き sample (1000006329.jpg)."""
    from PIL import ImageOps

    image = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
    yield "photo-original", image, orientation, columns
    for degrees in (4, -4, 8, -8):
        yield f"photo-tilt{degrees:+d}", tilt(image, degrees), orientation, columns
    yield "photo-more-shadow", shadow(image, 0.45, 3), orientation, columns
    yield "photo-low-contrast", low_contrast(image), orientation, columns
    yield "photo-blur", blur(image, 2.5), orientation, columns
    yield "photo-small", downscale(image, 0.3), orientation, columns
    yield "photo-persp", perspective(image, 0.05), orientation, columns
    if (orientation, columns) == ("VERTICAL", 4) and image.size == (3072, 4480):
        yield "photo-crop-2dan", image.crop((0, 0, 3072, 1870)), "VERTICAL", 2
        yield "photo-crop-1dan", image.crop((0, 0, 3072, 990)), "VERTICAL", 1
        yield "photo-crop-3dan", image.crop((0, 990, 3072, 4480)), "VERTICAL", 3
        yield "photo-rot90", image.rotate(90, expand=True), "HORIZONTAL", 4


def write_dataset(out: Path, photo: Path | None = None, photo_label: str = "VERTICAL/4",
                  seeds: tuple[int, ...] = (0, 1)) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    labels = []
    items = list(synthetic_pages(seeds)) + list(random_pages())
    if photo is not None:
        o, c = photo_label.split("/")
        items += list(photo_derivatives(photo, o, int(c)))
    for name, image, orientation, columns in items:
        file = f"{name}.jpg"
        image.save(out / file, quality=90)
        labels.append({"file": file, "orientation": orientation, "columns": columns,
                       "group": name.split("-")[0]})
    target = out / "labels.json"
    target.write_text(json.dumps(labels, ensure_ascii=False, indent=2), encoding="utf-8")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("out")
    parser.add_argument("--photo")
    parser.add_argument("--photo-label", default="VERTICAL/4")
    parser.add_argument("--seeds", type=int, default=2)
    args = parser.parse_args()
    print(write_dataset(Path(args.out), Path(args.photo) if args.photo else None, args.photo_label,
                        tuple(range(args.seeds))))
