"""Reusable, fully fictional .magicap test data in the newest formats.

Builds, without any real user data:

* ``single_v3``: one current standalone v3 package (explicit ``source``/``get``), several pages and quotes;
* ``bundle_v31``: a v3.1 Bundle with several different books (book / Handwritten / selfpublish /
  bookwithoutisbn), each with several pages and quotes;
* ``bundle_same_book_two_dates``: a v3.1 Bundle whose two children share one opaque ``bookId`` and ISBN
  but have different acquisition dates (the contract requires separate children);
* ``legacy_v1``: a schema-1 (``version: 1``) standalone package for comparison.

Every ISBN-13 is computed here with a correct check digit from a 978-4-00-000xxx-? stem, every title,
author and quote is invented, and every image is a tiny dummy JPEG (``jpeg_fixture`` from test_magicap).

Library use (tests): ``build_all()`` returns ``{name: bytes}``; ``write_all(directory)`` writes them.
CLI: ``python tests/magicap_testdata.py <output-directory>``.
"""

from __future__ import annotations

import hashlib
import io
import json
import sys
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "src"))
sys.path.insert(0, str(HERE.parents[1] / "contracts" / "test_tools"))

from PIL import Image  # noqa: E402

from build_magicap_bundle_fixtures import Member, _archive, _zip_bytes, package_record  # noqa: E402
from test_magicap import jpeg_fixture  # noqa: E402

BUNDLE_ID = "capbundle:01TESTDATA0000000000000001"
PACKAGE_CREATED_AT = "2026-11-16T05:00:00Z"


def isbn13_with_check(stem12: str) -> str:
    """Append the correct ISBN-13 check digit to a 12-digit stem."""
    assert len(stem12) == 12 and stem12.isdigit()
    checksum = sum(int(digit) * (1 if index % 2 == 0 else 3) for index, digit in enumerate(stem12))
    return stem12 + str((10 - checksum % 10) % 10)


# 978-4-00-000xxx-? : a fictional-looking stem; only the check digit is real arithmetic.
ISBN_SINGLE = isbn13_with_check("978400000100")
ISBN_BUNDLE_BOOK = isbn13_with_check("978400000200")
ISBN_LEGACY = isbn13_with_check("978400000300")


def package_id(number: int) -> str:
    """A syntactically valid, clearly artificial ``capkg:`` ID (ULID alphabet, 26 chars)."""
    value = f"capkg:01TESTDATA{number:016d}"
    assert len(value) == 6 + 26
    return value


def colored_jpeg(color: str, size: tuple[int, int] = (100, 200)) -> bytes:
    """A tiny dummy JPEG; the default white 100x200 image is exactly ``jpeg_fixture()``."""
    if color == "white" and size == (100, 200):
        return jpeg_fixture()
    output = io.BytesIO()
    Image.new("RGB", size, color).save(output, format="JPEG")
    return output.getvalue()


@dataclass(frozen=True)
class QuoteSpec:
    capture_id: str
    page: str  # page image id; several quotes may share one page image
    page_number: int | None
    quote: str
    comment: str = ""
    region: tuple[float, float, float, float] = (0.1, 0.2, 0.8, 0.4)


@dataclass(frozen=True)
class BookSpec:
    key: str
    package_number: int
    capture_book_id: str  # opaque Capture bookId, preserved exactly
    get_date: str  # YYYYMMDDHHMM
    source: dict[str, Any]  # the v3 manifest ``source`` (without ``files``)
    pages: dict[str, str]  # page image id -> color of its dummy JPEG
    quotes: tuple[QuoteSpec, ...]
    handwritten_files: bool = False  # declare every page image as a canonical source file
    canonical_first_page: bool = False  # declare only the first page image as canonical evidence

    @property
    def pid(self) -> str:
        return package_id(self.package_number)

    @property
    def isbn13(self) -> str | None:
        return self.source.get("isbn13")

    @property
    def title(self) -> str:
        return self.source["title"]


def _json(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _image_name(page_id: str) -> str:
    return f"images/{page_id}.jpg"


def build_v3_package(spec: BookSpec) -> bytes:
    """The bytes of one standalone, current (version 3) ``.magicap`` package."""
    images = {page_id: colored_jpeg(color) for page_id, color in spec.pages.items()}
    source: dict[str, Any] = dict(spec.source)
    declared = list(spec.pages) if spec.handwritten_files else list(spec.pages)[:1] if spec.canonical_first_page else []
    if declared:
        source["files"] = [
            {
                "path": _image_name(page_id),
                "mediaType": "image/jpeg",
                "sha256": hashlib.sha256(images[page_id]).hexdigest(),
                "originalName": f"{spec.title}-{page_id}.jpg",
            }
            for page_id in declared
        ]
    manifest = {
        "format": "maginalia-capture-package",
        "version": 3,
        "packageId": spec.pid,
        "createdAt": PACKAGE_CREATED_AT,
        "source": source,
        "get": {"date": spec.get_date},
        "captureCount": len(spec.quotes),
    }
    members = [Member("manifest.json", _json(manifest), compression=zipfile.ZIP_DEFLATED)]
    for index, quote in enumerate(spec.quotes):
        record = {
            "id": quote.capture_id,
            "ocrStatus": "pending",
            "bookId": spec.capture_book_id,
            "pageImage": {
                "id": quote.page, "path": _image_name(quote.page), "mediaType": "image/jpeg",
                "width": 100, "height": 200,
            },
            "selectedRegion": dict(zip(("left", "top", "right", "bottom"), quote.region)),
            "pageNumber": quote.page_number,
            "quote": quote.quote,
            "comment": quote.comment,
            "createdAt": f"2026-11-16T05:{index + 1:02d}:00Z",
        }
        members.append(Member(f"captures/{quote.capture_id}.json", _json(record), compression=zipfile.ZIP_DEFLATED))
    members.extend(Member(_image_name(page_id), data) for page_id, data in images.items())
    return _zip_bytes(members)


# ---------------------------------------------------------------- the fictional books

SINGLE_BOOK = BookSpec(
    key="single",
    package_number=1,
    capture_book_id="phone-book:架空の読書録",
    get_date="202611151030",
    source={
        "kind": "book", "isbn13": ISBN_SINGLE, "title": "架空の読書録 第一巻",
        "authors": ["架空 太郎", "試験 花子"], "publisher": "テスト出版", "year": 2020,
    },
    pages={"p012": "white", "p110": "lightyellow", "p200": "lightblue"},
    quotes=(
        QuoteSpec("single-q1", "p012", 12, "これは架空の引用であり、実在の書籍の文章ではない。", "最初のメモ"),
        QuoteSpec("single-q2", "p012", 12, "同じページに引かれた二つ目の架空の一節。", region=(0.1, 0.5, 0.9, 0.7)),
        QuoteSpec("single-q3", "p110", 110, "百十ページから始まる、複数ページにまたがる架空の引用。", "範囲ページの例"),
        QuoteSpec("single-q4", "p200", 200, "単独ページの短い架空の一文。"),
    ),
)

BUNDLE_BOOKS: tuple[BookSpec, ...] = (
    BookSpec(
        key="printed",
        package_number=11,
        capture_book_id="phone-book:民俗誌",
        get_date="202611161400",
        source={
            "kind": "book", "isbn13": ISBN_BUNDLE_BOOK, "title": "架空の民俗誌",
            "authors": ["仮名 一郎"], "publisher": "ダミー書房", "year": 2018,
        },
        pages={"p021": "white", "p022": "mistyrose"},
        quotes=(
            QuoteSpec("printed-q1", "p021", 21, "その村では、雨の日に限り架空の鐘が鳴ると語られている。"),
            QuoteSpec("printed-q2", "p021", 21, "鐘の音は三度、間を置いて響くという創作である。", region=(0.1, 0.5, 0.9, 0.8)),
            QuoteSpec("printed-q3", "p022", 22, "二十二ページ目に置かれた、もう一つの架空の伝承。"),
        ),
    ),
    BookSpec(
        key="handwritten",
        package_number=12,
        capture_book_id="phone-book:手書きノート",
        get_date="202611161415",
        source={"kind": "Handwritten", "title": "手書き講義ノート（架空）"},
        pages={"p001": "lavender", "p002": "honeydew"},
        handwritten_files=True,
        quotes=(
            QuoteSpec("hand-q1", "p001", 1, "ノートの冒頭に書かれた架空の定義。", "手書きの見出し"),
            QuoteSpec("hand-q2", "p002", 2, "二枚目の上段にある架空の補足。"),
            QuoteSpec("hand-q3", "p002", 2, "二枚目の下段にある架空の結論。", region=(0.1, 0.6, 0.9, 0.9)),
        ),
    ),
    BookSpec(
        key="selfpublish",
        package_number=13,
        capture_book_id="phone-book:サークル作品集",
        get_date="202611161430",
        source={
            "kind": "selfpublish", "title": "架空サークル作品集", "authors": ["架空堂 店主"],
            "circleName": "架空堂", "eventName": "架空例大祭", "url": "https://example.org/kakuu-sakuhinshu",
        },
        pages={"p005": "white", "p006": "aliceblue"},
        quotes=(
            QuoteSpec("self-q1", "p005", 5, "頒布会で手に入れた自費出版本の、架空の一節。"),
            QuoteSpec("self-q2", "p006", 6, "あとがきに書かれた架空の謝辞。", "あとがき"),
        ),
    ),
    BookSpec(
        key="noisbn",
        package_number=14,
        capture_book_id="phone-book:小冊子",
        get_date="202611161445",
        source={"kind": "bookwithoutisbn", "title": "ISBNのない架空の小冊子", "url": "https://example.org/kakuu-booklet"},
        pages={"p003": "white", "p004": "wheat"},
        canonical_first_page=True,
        quotes=(
            QuoteSpec("noisbn-q1", "p003", 3, "ISBNを持たない小冊子から写した、架空の文。"),
            QuoteSpec("noisbn-q2", "p004", 4, "小冊子の最後に載る架空の注意書き。"),
        ),
    ),
)

# Same opaque Capture bookId + same ISBN, two acquisition dates: two children, never merged.
SAME_BOOK_TWICE: tuple[BookSpec, ...] = (
    BookSpec(
        key="twice-first", package_number=21, capture_book_id="phone-book:二度借りた本", get_date="202611170900",
        source={"kind": "book", "isbn13": ISBN_BUNDLE_BOOK, "title": "架空の民俗誌", "authors": ["仮名 一郎"]},
        pages={"p031": "white"},
        quotes=(QuoteSpec("twice-q1", "p031", 31, "一度目に図書館で借りたときに写した架空の文。"),),
    ),
    BookSpec(
        key="twice-second", package_number=22, capture_book_id="phone-book:二度借りた本", get_date="202612010900",
        source={"kind": "book", "isbn13": ISBN_BUNDLE_BOOK, "title": "架空の民俗誌", "authors": ["仮名 一郎"]},
        pages={"p032": "white"},
        quotes=(QuoteSpec("twice-q2", "p032", 32, "二度目に借りたときに写した、別の架空の文。"),),
    ),
)


def build_bundle(books: tuple[BookSpec, ...], *, bundle_id: str = BUNDLE_ID) -> bytes:
    """A v3.1 Bundle wrapping the exact bytes of each child package."""
    pairs: list[tuple[bytes, dict[str, object]]] = []
    for index, spec in enumerate(books):
        child = build_v3_package(spec)
        record = package_record(
            child,
            package_id=spec.pid,
            path=f"packages/package-{index + 1:03d}.magicap",
            book_id=spec.capture_book_id,
            get_date=spec.get_date,
            capture_ids=[quote.capture_id for quote in spec.quotes],
        )
        pairs.append((child, record))
    manifest = {
        "format": "maginalia-capture-bundle", "version": "3.1", "bundleId": bundle_id,
        "createdAt": "2026-11-16T06:00:00Z", "packages": [record for _, record in pairs],
    }
    return _archive(manifest, {record["path"]: child for child, record in pairs})  # type: ignore[index]


def build_legacy_v1() -> bytes:
    """A schema-1 package: ``book`` instead of ``source``/``get``; capture quotes are not read from it."""
    manifest = {
        "format": "maginalia-capture-package", "version": 1, "packageId": package_id(31),
        "createdAt": "2026-08-27T00:00:00.000Z",
        "book": {"isbn13": ISBN_LEGACY, "title": "旧形式の架空本", "authors": "旧 著者"},
        "captureCount": 2,
    }
    image = colored_jpeg("white")
    members = [Member("manifest.json", _json(manifest), compression=zipfile.ZIP_DEFLATED)]
    for index, number in enumerate((7, 8)):
        record = {
            "id": f"legacy-q{index + 1}", "ocrStatus": "pending", "bookId": "phone-book:旧形式",
            "pageImage": {"id": "p007", "path": "images/p007.jpg", "mediaType": "image/jpeg", "width": 100, "height": 200},
            "selectedRegion": {"left": 0.1, "top": 0.2 + 0.4 * index, "right": 0.8, "bottom": 0.4 + 0.4 * index},
            "pageNumber": number, "comment": "旧形式のメモ", "createdAt": f"2026-08-27T00:0{index}:00.000Z",
        }
        members.append(Member(f"captures/legacy-q{index + 1}.json", _json(record), compression=zipfile.ZIP_DEFLATED))
    members.append(Member("images/p007.jpg", image))
    return _zip_bytes(members)


@dataclass(frozen=True)
class Dataset:
    filename: str
    data: bytes
    books: tuple[BookSpec, ...] = field(default_factory=tuple)  # empty for the legacy v1 package


def build_all() -> dict[str, Dataset]:
    return {
        "single_v3": Dataset("fictional-single-v3.magicap", build_v3_package(SINGLE_BOOK), (SINGLE_BOOK,)),
        "bundle_v31": Dataset("fictional-bundle-v3.1-four-books.magicap", build_bundle(BUNDLE_BOOKS), BUNDLE_BOOKS),
        "bundle_same_book_two_dates": Dataset(
            "fictional-bundle-v3.1-same-book-two-dates.magicap",
            build_bundle(SAME_BOOK_TWICE, bundle_id="capbundle:01TESTDATA0000000000000002"), SAME_BOOK_TWICE,
        ),
        "legacy_v1": Dataset("fictional-legacy-v1.magicap", build_legacy_v1()),
    }


def write_all(directory: Path) -> dict[str, Path]:
    directory.mkdir(parents=True, exist_ok=True)
    written: dict[str, Path] = {}
    for name, dataset in build_all().items():
        target = directory / dataset.filename
        target.write_bytes(dataset.data)
        written[name] = target
    return written


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python tests/magicap_testdata.py <output-directory>")
    for key, path in write_all(Path(sys.argv[1])).items():
        print(f"{key}: {path} ({path.stat().st_size} bytes)")
