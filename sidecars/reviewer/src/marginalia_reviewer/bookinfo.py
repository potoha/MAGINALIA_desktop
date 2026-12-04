"""Book title lookup from an ISBN-13 via NDL Search (OpenSearch).

Local-first rule: nothing here runs on its own. ``lookup_title`` is only called from the explicit
``POST /api/books/{isbn13}/title/lookup`` endpoint, and only the validated 13-digit ISBN leaves the PC.
"""

from __future__ import annotations

import re
import unicodedata
import xml.parsers.expat as expat
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Callable

# NDL Search OpenSearch (RSS 2.0). ``isbn`` filters by ISBN and ``cnt`` limits the number of items.
NDL_OPENSEARCH_URL = "https://ndlsearch.ndl.go.jp/api/opensearch"
NDL_HOST = "ndlsearch.ndl.go.jp"
LOOKUP_TIMEOUT_SECONDS = 5.0
MAX_RESPONSE_BYTES = 512 * 1024
MAX_TITLE_LENGTH = 200
USER_AGENT = "marginalia-reviewer"

_ISBN13 = re.compile(r"^[0-9]{13}$")

Fetcher = Callable[[str], bytes]


class BookInfoError(Exception):
    """The lookup could not produce a usable answer (never carries URLs or internal details)."""


class BookInfoNetworkError(BookInfoError):
    """The service could not be reached (offline, timeout, HTTP error, redirect)."""


class BookInfoFormatError(BookInfoError):
    """The service answered with something that is not a safe, well-formed result."""


def valid_isbn13(value: str) -> bool:
    if not _ISBN13.fullmatch(value):
        return False
    checksum = sum(int(digit) * (1 if index % 2 == 0 else 3) for index, digit in enumerate(value[:12]))
    return (10 - checksum % 10) % 10 == int(value[12])


def build_lookup_url(isbn13: str) -> str:
    if not valid_isbn13(isbn13):
        raise ValueError("invalid ISBN-13")
    return f"{NDL_OPENSEARCH_URL}?{urllib.parse.urlencode({'isbn': isbn13, 'cnt': 1})}"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        return None  # a redirect surfaces as HTTPError; we never follow it to another host


def default_fetcher(url: str) -> bytes:
    """Fetch ``url`` (fixed https NDL host only) with a timeout and a hard size cap."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or parts.hostname != NDL_HOST:
        raise BookInfoNetworkError("unexpected host")
    # Note: build_opener() keeps the default ProxyHandler, so the system proxy settings are honored.
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/xml"})
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(request, timeout=LOOKUP_TIMEOUT_SECONDS) as response:
            data = response.read(MAX_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as exc:  # includes blocked redirects (3xx)
        exc.close()
        raise BookInfoNetworkError("http error") from exc
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise BookInfoNetworkError("network error") from exc
    if len(data) > MAX_RESPONSE_BYTES:
        raise BookInfoFormatError("response too large")
    return data


def clean_title(raw: str) -> str | None:
    """Shared by lookup parsing and the manual PUT: collapse whitespace, reject Cc/Cf/Cs/Co, max 200."""
    text = re.sub(r"\s+", " ", raw).strip()
    if not text:
        return None
    if any(unicodedata.category(char) in {"Cc", "Cf", "Cs", "Co"} for char in text):
        raise BookInfoFormatError("control characters in title")
    return text[:MAX_TITLE_LENGTH]


def _reject_dtd(payload: bytes) -> None:
    """Structural DTD/entity rejection (works for any encoding expat understands)."""

    def refuse(*_args: object) -> None:
        raise BookInfoFormatError("DTD/entities are not allowed")

    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = refuse
    parser.EntityDeclHandler = refuse
    try:
        parser.Parse(payload, True)
    except BookInfoFormatError:
        raise
    except expat.ExpatError as exc:
        raise BookInfoFormatError("malformed XML") from exc


def parse_title(payload: bytes) -> str | None:
    """Return the first ``item/title`` of an OpenSearch RSS payload, or None when there is none."""
    if len(payload) > MAX_RESPONSE_BYTES:
        raise BookInfoFormatError("response too large")
    # Strip NULs so UTF-16-ish payloads cannot hide a DTD from the check below.
    probe = payload.replace(b"\x00", b"").upper()
    if b"<!DOCTYPE" in probe or b"<!ENTITY" in probe:
        raise BookInfoFormatError("DTD/entities are not allowed")
    _reject_dtd(payload)
    try:
        root = ET.fromstring(payload)
    except ET.ParseError as exc:
        raise BookInfoFormatError("malformed XML") from exc
    item = root.find("./channel/item")
    if item is None:
        item = root.find(".//item")
    if item is None:
        return None
    title = item.find("title")
    if title is None or title.text is None:
        return None
    return clean_title(title.text)


def lookup_title(isbn13: str, fetcher: Fetcher) -> str | None:
    """Look the title up. None = not found. Raises BookInfoNetworkError / BookInfoFormatError."""
    url = build_lookup_url(isbn13)
    try:
        payload = fetcher(url)
    except BookInfoError:
        raise
    except Exception as exc:  # fetchers are injectable; never leak their message
        raise BookInfoNetworkError("network error") from exc
    if not isinstance(payload, (bytes, bytearray)):
        raise BookInfoFormatError("unexpected payload")
    return parse_title(bytes(payload))
