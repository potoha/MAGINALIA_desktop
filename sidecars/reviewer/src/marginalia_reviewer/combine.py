"""Combine captures of one article that spans consecutive pages.

Everything here is pure (no database access) so it can be tested directly. The
Reviewer only *suggests* candidates; a person confirms every combination.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Iterable

RANGE_SEPARATOR = "–"  # en dash
MAX_COMBINE_ITEMS = 50
MAX_PAGE_NUMBER = 99_999

_DIGITS = re.compile(r"^[0-9]{1,5}$")
# Separators seen in OCR/IME output: hyphens and dashes (U+2010-2015, U+2212, ASCII, full-width), tildes, and the
# prolonged sound mark (U+30FC; NFKC folds the half-width U+FF70 into it) that Japanese input often yields for a dash.
_RANGE = re.compile(r"^([0-9]{1,5})\s*[‐-―−\-－~〜ー]\s*([0-9]{1,5})$")
_CJK = re.compile(r"[　-ヿ㐀-䶿一-鿿豈-﫿＀-￯]")

MSG_NEED_TWO = "結合するには2件以上の引用を選んでください"
MSG_DUPLICATE = "同じ引用が重複して選ばれています"
MSG_NOT_FOUND = "選んだ引用が見つかりません"
MSG_APPROVED = "承認済みの引用は結合できません。先に編集して承認を取り消してください"
MSG_ALREADY = "すでに結合されている引用が含まれています"
MSG_BOOK = "同じ本の引用だけを結合できます"
MSG_PAGES = "ページ番号が連続している引用だけを結合できます（例：12、13、14）"
MSG_EMPTY_QUOTE = "引用本文が空のものは結合できません。先に文字認識するか、本文を入力してください"
MSG_UNCOMBINE_APPROVED = "承認済みの結合引用は解除できません。一度承認された結合引用は、Shelf に残っている可能性があります"
MSG_UNCOMBINE_WAS_APPROVED = "この結合引用は一度承認されたため、Shelf に残っている可能性があります。解除できません"
MSG_NOT_COMBINED = "この引用は結合された引用ではありません"
MSG_TOO_LONG_QUOTE = "結合すると引用本文が5000文字を超えるため、結合できません"
MSG_TOO_LONG_COMMENT = "結合するとメモが10000文字を超えるため、結合できません"
MAX_QUOTE_CHARS = 5000
MAX_COMMENT_CHARS = 10000
MSG_TOO_MANY = "一度に結合できるのは50件までです"


class CombineError(Exception):
    """A combine request that cannot be honoured; carries an HTTP status and a Japanese message."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def parse_page_number(label: object) -> int | None:
    """Return the page as an int, or None for unknown / roman / range / non-numeric labels."""
    if not isinstance(label, str):
        return None
    text = unicodedata.normalize("NFKC", label).strip()
    if not _DIGITS.fullmatch(text):
        return None
    number = int(text)
    return number if 1 <= number <= MAX_PAGE_NUMBER else None


def parse_page_range(label: object) -> tuple[int, int] | None:
    """Parse a range label such as ``12–13``; the start must be below the end."""
    if not isinstance(label, str):
        return None
    match = _RANGE.fullmatch(unicodedata.normalize("NFKC", label).strip())
    if match is None:
        return None
    start, end = int(match.group(1)), int(match.group(2))
    return (start, end) if 1 <= start < end <= MAX_PAGE_NUMBER else None


def parse_ordinary_page_range(label: object) -> tuple[int, int] | None:
    """Parse a range written on an ordinary (not combined) page label, e.g. ``110-112``.

    Like :func:`parse_page_range` but a single-page range (start == end) is accepted too.
    """
    if not isinstance(label, str):
        return None
    match = _RANGE.fullmatch(unicodedata.normalize("NFKC", label).strip())
    if match is None:
        return None
    start, end = int(match.group(1)), int(match.group(2))
    return (start, end) if 1 <= start <= end <= MAX_PAGE_NUMBER else None


def range_label(start: int, end: int) -> str:
    return f"{start}{RANGE_SEPARATOR}{end}"


def is_consecutive(pages: list[int]) -> bool:
    return len(pages) >= 2 and all(b - a == 1 for a, b in zip(pages, pages[1:]))


def join_quotes(parts: Iterable[str]) -> str:
    """Join quotes in page order: no space between CJK neighbours, a single space otherwise."""
    result = ""
    for part in (str(item).strip() for item in parts):
        if not part:
            continue
        if not result:
            result = part
        elif _CJK.match(part[0]) and _CJK.match(result[-1]):
            result += part
        else:
            result += " " + part
    return result


def join_text(parts: Iterable[str]) -> str:
    """Join free-text notes (comments) on separate lines, dropping blanks."""
    return "\n".join(item.strip() for item in parts if isinstance(item, str) and item.strip())


def book_key(isbn13: object, source_book_id: object) -> str | None:
    """Identity of a book across imports: ISBN-13 first, then the phone's opaque book id."""
    if isinstance(isbn13, str) and isbn13.strip():
        return "isbn:" + isbn13.strip()
    if isinstance(source_book_id, str) and source_book_id.strip():
        return "book:" + source_book_id.strip()
    return None


def _eligible(row: dict[str, Any]) -> bool:
    return (
        str(row.get("review_state") or "") != "APPROVED"
        and not row.get("merged_into_id")
        and not row.get("combined_from_json")
        and bool(row.get("book_key"))
        and bool(str(row.get("quote") or "").strip())
    )


def find_combine_candidates(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group unapproved, unmerged captures of one book whose page numbers are strictly consecutive.

    Each row needs: id, page_id, page_label, quote (effective text), book_key, book_title and
    optionally review_state / merged_into_id / combined_from_json / order (capture order).
    A page that carries more than one candidate is ambiguous, so it is left out (and ends a run).
    Unknown / non-numeric labels and single items are skipped.
    """
    by_book: dict[str, list[tuple[int, int, dict[str, Any]]]] = {}
    for position, row in enumerate(rows):
        if not _eligible(row):
            continue
        page = parse_page_number(row.get("page_label"))
        if page is None:
            continue
        by_book.setdefault(str(row["book_key"]), []).append((page, position, row))

    groups: list[dict[str, Any]] = []
    for items in by_book.values():
        per_page: dict[int, list[tuple[int, dict[str, Any]]]] = {}
        for page, position, row in items:
            per_page.setdefault(page, []).append((position, row))
        pages = sorted(page for page, entries in per_page.items() if len(entries) == 1)
        run: list[int] = []
        for page in [*pages, None]:
            if page is not None and run and page == run[-1] + 1:
                run.append(page)
                continue
            if len(run) >= 2:
                chosen = [per_page[number][0] for number in run]
                groups.append(
                    {
                        "bookTitle": str(chosen[0][1].get("book_title") or ""),
                        "pages": list(run),
                        "items": [
                            {
                                "id": row["id"],
                                "pageLabel": str(row.get("page_label") or ""),
                                "quote": str(row.get("quote") or "").strip(),
                                "pageId": row.get("page_id"),
                            }
                            for _, row in chosen
                        ],
                        "_order": min(position for position, _ in chosen),
                    }
                )
            run = [page] if page is not None else []
    groups.sort(key=lambda group: (group["bookTitle"], group["pages"][0], group["_order"]))
    for group in groups:
        group.pop("_order")
    return groups


def plan_combination(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Validate an ordered selection and compute the merged fields; raise CombineError otherwise.

    ``rows`` are in the order the person sent them. Row keys: see find_combine_candidates, plus
    sentence_before / sentence_after / comment / phone_comment / chapter_label.
    """
    if len(rows) < 2:
        raise CombineError(422, MSG_NEED_TWO)
    if len(rows) > MAX_COMBINE_ITEMS:
        raise CombineError(422, MSG_TOO_MANY)
    for row in rows:
        if str(row.get("review_state") or "") == "APPROVED":
            raise CombineError(409, MSG_APPROVED)
        if row.get("merged_into_id") or row.get("combined_from_json"):
            raise CombineError(409, MSG_ALREADY)
    keys = {row.get("book_key") for row in rows}
    if None in keys or len(keys) != 1:
        raise CombineError(422, MSG_BOOK)
    pages = [parse_page_number(row.get("page_label")) for row in rows]
    if any(page is None for page in pages) or not is_consecutive([int(page) for page in pages if page is not None]):
        raise CombineError(422, MSG_PAGES)
    if any(not str(row.get("quote") or "").strip() for row in rows):
        raise CombineError(422, MSG_EMPTY_QUOTE)
    start, end = int(pages[0]), int(pages[-1])  # type: ignore[arg-type]
    first, last = rows[0], rows[-1]
    quote = join_quotes(str(row["quote"]) for row in rows)
    comment = join_text(str(row.get("comment") or "") for row in rows)
    phone_comment = join_text(str(row.get("phone_comment") or "") for row in rows)
    # Same limits as the review form (ReviewUpdate), so the merged row stays editable and savable.
    if len(quote) > MAX_QUOTE_CHARS:
        raise CombineError(422, MSG_TOO_LONG_QUOTE)
    if len(comment) > MAX_COMMENT_CHARS or len(phone_comment) > MAX_COMMENT_CHARS:
        raise CombineError(422, MSG_TOO_LONG_COMMENT)
    return {
        "highlight_quote": quote,
        "sentence_before": str(first.get("sentence_before") or ""),
        "sentence_after": str(last.get("sentence_after") or ""),
        "page_label": range_label(start, end),
        "chapter_label": next((str(row["chapter_label"]) for row in rows if str(row.get("chapter_label") or "").strip()), ""),
        "comment": comment,
        "phone_comment": phone_comment,
        "pageStart": start,
        "pageEnd": end,
    }
