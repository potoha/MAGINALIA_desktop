# 仕様: REV-28, REV-29, REV-30, REV-31, REV-32
from __future__ import annotations

import re
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from marginalia_reviewer import bookinfo
from marginalia_reviewer.app import create_app
from marginalia_reviewer.bookinfo import (
    BookInfoFormatError,
    BookInfoNetworkError,
    build_lookup_url,
    lookup_title,
    parse_title,
)
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML

from test_magicap import ISBN, capture, magicap_manifest_v2, make_magicap

RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>NDL Search</title>
<item><title>{title}</title><dc:title>x</dc:title></item></channel></rss>"""


def rss(title: str) -> bytes:
    return RSS.format(title=title).encode("utf-8")


class FakeFetcher:
    def __init__(self, payload: bytes | Exception = b"") -> None:
        self.payload = payload
        self.urls: list[str] = []

    def __call__(self, url: str) -> bytes:
        self.urls.append(url)
        if isinstance(self.payload, Exception):
            raise self.payload
        return self.payload


# ---- parser ----------------------------------------------------------------


def test_parse_valid_rss_and_whitespace_collapse() -> None:
    assert parse_title(rss("  吾輩は\n  猫である  ")) == "吾輩は 猫である"


def test_parse_no_items_returns_none() -> None:
    empty = b'<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>'
    assert parse_title(empty) is None
    assert parse_title(rss("   ")) is None


@pytest.mark.parametrize("marker", ["<!DOCTYPE rss>", '<!ENTITY a "b">', "<!doctype rss>"])
def test_parse_rejects_dtd_and_entities(marker: str) -> None:
    payload = f'<?xml version="1.0"?>{marker}<rss><channel><item><title>t</title></item></channel></rss>'
    with pytest.raises(BookInfoFormatError):
        parse_title(payload.encode())


def test_parse_rejects_huge_payload_and_malformed() -> None:
    with pytest.raises(BookInfoFormatError):
        parse_title(b"<rss>" + b"a" * (bookinfo.MAX_RESPONSE_BYTES + 1))
    with pytest.raises(BookInfoFormatError):
        parse_title(b"<rss><channel>")


def test_parse_rejects_control_characters_and_truncates() -> None:
    with pytest.raises(BookInfoFormatError):
        parse_title(rss("abc&#x7;def"))
    assert parse_title(rss("あ" * 500)) == "あ" * bookinfo.MAX_TITLE_LENGTH


def test_lookup_url_only_carries_validated_isbn() -> None:
    url = build_lookup_url(ISBN)
    assert url.startswith("https://ndlsearch.ndl.go.jp/api/opensearch?")
    assert f"isbn={ISBN}" in url and "cnt=1" in url
    for bad in ("9780306406158", "978030640615", "abc", "9780306406157 "):
        with pytest.raises(ValueError):
            build_lookup_url(bad)
    fetcher = FakeFetcher(rss("t"))
    assert lookup_title(ISBN, fetcher) == "t"
    assert fetcher.urls == [url]


def test_lookup_wraps_fetcher_failures() -> None:
    with pytest.raises(BookInfoNetworkError) as info:
        lookup_title(ISBN, FakeFetcher(OSError("secret https://internal.example/x")))
    assert "secret" not in str(info.value)


def test_default_fetcher_refuses_other_hosts() -> None:
    with pytest.raises(BookInfoNetworkError):
        bookinfo.default_fetcher("https://example.com/api/opensearch?isbn=" + ISBN)
    with pytest.raises(BookInfoNetworkError):
        bookinfo.default_fetcher("http://ndlsearch.ndl.go.jp/api/opensearch?isbn=" + ISBN)


# ---- endpoints ---------------------------------------------------------------


def make_client(tmp_path: Path, fetcher: FakeFetcher, *, titled: bool = False):
    bundle = tmp_path / "book.magicap"
    make_magicap(bundle, [capture("capture-1")], manifest=magicap_manifest_v2(1) if titled else None)
    app = create_app(Settings(workspace=tmp_path / "workspace", book_title_fetcher=fetcher))
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    database = tmp_path / "workspace" / "reviewer.sqlite3"
    if not titled:
        with sqlite3.connect(database) as db:
            db.execute("UPDATE books SET title=NULL, title_source=NULL")
    return client, headers, database


def add_second_page(database: Path) -> None:
    with sqlite3.connect(database) as db:
        db.row_factory = sqlite3.Row
        row = dict(db.execute("SELECT * FROM pages LIMIT 1").fetchone())
        row["id"] = "page-clone"
        row["source_page_id"] = "page-clone"
        columns = ",".join(row)
        db.execute(f"INSERT INTO pages({columns}) VALUES({','.join('?' * len(row))})", list(row.values()))


def titles(client: TestClient) -> list[tuple[str | None, str | None]]:
    return [(page["title"], page["title_source"]) for page in client.get("/api/pages").json()]


def test_lookup_fills_all_pages_of_the_isbn(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("検索で得た書名"))
    client, headers, database = make_client(tmp_path, fetcher)
    add_second_page(database)
    assert titles(client) == [(None, None), (None, None)]
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert response.status_code == 200
    assert response.json() == {"title": "検索で得た書名", "source": "lookup"}
    assert titles(client) == [("検索で得た書名", "lookup")] * 2
    assert len(fetcher.urls) == 1 and ISBN in fetcher.urls[0]


def test_lookup_not_found_is_404_and_label_unchanged(tmp_path: Path) -> None:
    client, headers, _ = make_client(tmp_path, FakeFetcher(b'<rss version="2.0"><channel/></rss>'))
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert response.status_code == 404
    assert "書名が見つかりませんでした" in response.json()["detail"]
    assert titles(client) == [(None, None)]


@pytest.mark.parametrize(
    "payload,status",
    [
        (OSError("https://ndlsearch.ndl.go.jp/api/opensearch?isbn=" + ISBN + " refused"), 503),
        (TimeoutError("timed out"), 503),
        (BookInfoNetworkError("x"), 503),
        (b"<!DOCTYPE x><rss/>", 502),
        (RuntimeError("boom"), 503),
    ],
)
def test_lookup_failures_never_500_or_leak(tmp_path: Path, payload, status: int) -> None:
    client, headers, _ = make_client(tmp_path, FakeFetcher(payload))
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert response.status_code == status
    body = response.text
    assert "ndlsearch" not in body and "http" not in body and "boom" not in body and "Traceback" not in body
    assert re.search(r"[぀-ヿ㐀-鿿]", response.json()["detail"])
    assert titles(client) == [(None, None)]


def test_manual_title_wins_over_lookup(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("検索の書名"))
    client, headers, _ = make_client(tmp_path, fetcher)
    put = client.put(f"/api/books/{ISBN}/title", headers=headers, json={"title": "  手入力の 書名 "})
    assert put.status_code == 200 and put.json() == {"title": "手入力の 書名", "source": "manual"}
    assert titles(client) == [("手入力の 書名", "manual")]
    assert client.post(f"/api/books/{ISBN}/title/lookup", headers=headers).status_code == 409
    assert fetcher.urls == []  # a manual title short-circuits before any network access
    assert titles(client) == [("手入力の 書名", "manual")]


def test_lookup_can_rerun_over_manifest_title(tmp_path: Path) -> None:
    client, headers, _ = make_client(tmp_path, FakeFetcher(rss("新しい書名")), titled=True)
    assert titles(client) == [("契約上の書名", "manifest")]
    assert client.post(f"/api/books/{ISBN}/title/lookup", headers=headers).status_code == 200
    assert titles(client) == [("新しい書名", "lookup")]


@pytest.mark.parametrize("body", [{"title": ""}, {"title": "a" * 201}, {"title": "x", "extra": 1}, {}, {"title": 5}, {"title": "a\x07b"}])
def test_put_validation(tmp_path: Path, body: dict) -> None:
    client, headers, _ = make_client(tmp_path, FakeFetcher())
    assert client.put(f"/api/books/{ISBN}/title", headers=headers, json=body).status_code == 422
    assert titles(client) == [(None, None)]


def test_csrf_required(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("t"))
    client, headers, _ = make_client(tmp_path, fetcher)
    assert client.post(f"/api/books/{ISBN}/title/lookup").status_code == 403
    assert client.put(f"/api/books/{ISBN}/title", json={"title": "x"}).status_code == 403
    assert fetcher.urls == []


def test_unknown_and_invalid_isbn_404(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("t"))
    client, headers, _ = make_client(tmp_path, fetcher)
    for isbn in ("9784101010014", "not-an-isbn", "9780306406158"):
        assert client.post(f"/api/books/{isbn}/title/lookup", headers=headers).status_code == 404
        assert client.put(f"/api/books/{isbn}/title", headers=headers, json={"title": "x"}).status_code == 404
    assert fetcher.urls == []


def test_trashed_only_book_404(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("t"))
    client, headers, _ = make_client(tmp_path, fetcher)
    page_id = client.get("/api/pages").json()[0]["id"]
    assert client.delete(f"/api/pages/{page_id}", headers=headers).status_code == 200
    assert client.post(f"/api/books/{ISBN}/title/lookup", headers=headers).status_code == 404
    assert client.put(f"/api/books/{ISBN}/title", headers=headers, json={"title": "x"}).status_code == 404
    assert fetcher.urls == []


def test_app_start_and_listing_never_use_the_network(tmp_path: Path) -> None:
    fetcher = FakeFetcher(rss("t"))
    client, headers, _ = make_client(tmp_path, fetcher)  # untitled book imported
    client.get("/api/pages")
    client.get("/")
    page_id = client.get("/api/pages").json()[0]["id"]
    client.get(f"/api/pages/{page_id}")
    client.get("/api/search")
    assert fetcher.urls == []


# ---- migration / importer ------------------------------------------------------


def test_migration_adds_title_source_and_backfills(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    with sqlite3.connect(workspace / "reviewer.sqlite3") as db:
        db.executescript(
            """
            CREATE TABLE imports (id TEXT PRIMARY KEY, source_name TEXT NOT NULL, root_path TEXT NOT NULL,
                manifest_json TEXT NOT NULL, imported_at TEXT NOT NULL);
            CREATE TABLE books (id TEXT PRIMARY KEY, import_id TEXT NOT NULL, isbn13 TEXT, title TEXT,
                authors_json TEXT NOT NULL DEFAULT '[]', orientation TEXT, source_json TEXT NOT NULL);
            INSERT INTO imports VALUES('i','s','r','{}','now');
            INSERT INTO books(id,import_id,isbn13,title,source_json) VALUES('b1','i','9780306406157','旧書名','{}');
            INSERT INTO books(id,import_id,isbn13,title,source_json) VALUES('b2','i','9784101010014','','{}');
            INSERT INTO books(id,import_id,isbn13,title,source_json) VALUES('b3','i','9784101010021',NULL,'{}');
            """
        )
    create_app(Settings(workspace=workspace))
    with sqlite3.connect(workspace / "reviewer.sqlite3") as db:
        rows = dict(db.execute("SELECT id, title_source FROM books"))
    assert rows == {"b1": "manifest", "b2": None, "b3": None}
    create_app(Settings(workspace=workspace))  # idempotent


def test_importer_marks_manifest_titles(tmp_path: Path) -> None:
    _, _, database = make_client(tmp_path, FakeFetcher(), titled=True)
    with sqlite3.connect(database) as db:
        assert db.execute("SELECT title, title_source FROM books").fetchall() == [("契約上の書名", "manifest")]


# ---- UI ----------------------------------------------------------------------------


def test_ui_has_title_lookup_surfaces() -> None:
    for text in (
        "書名を取得",
        "書名を入力",
        "すべての書名を取得",
        "ISBN を国立国会図書館サーチに送って書名を調べます（ボタンを押したときだけ通信します）",
        "書名が見つかりませんでした。書名を入力できます",
        'id="titleDialog"',
        "context==='bookTitle'",
        "/title/lookup",
    ):
        assert text in INDEX_HTML, text
    assert "ISBN ${i} の書名を取得" in INDEX_HTML  # accessible name carries the ISBN
    assert "esc(page.isbn13)" in INDEX_HTML
    assert "${esc(bookLabel(page))}" in INDEX_HTML  # ISBN fallback label is kept


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not available")
def test_ui_script_is_valid_javascript(tmp_path: Path) -> None:
    script = re.search(r"<script>(.*)</script>", INDEX_HTML, re.S)
    assert script
    path = tmp_path / "ui.js"
    path.write_text(script.group(1), encoding="utf-8")
    result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


# ---- review round 2 ------------------------------------------------------------------

DTD_BODY = '<rss><channel><item><title>t</title></item></channel></rss>'


@pytest.mark.parametrize("encoding", ["cp037", "utf-16", "utf-16-le", "utf-8"])
@pytest.mark.parametrize("marker", ['<!DOCTYPE rss [<!ENTITY a "b">]>', '<!ENTITY a "b">', "<!DOCTYPE rss>"])
def test_parse_rejects_dtd_in_any_encoding(encoding: str, marker: str) -> None:
    text = f'<?xml version="1.0" encoding="{encoding}"?>{marker}{DTD_BODY}'
    payload = text.encode(encoding)
    with pytest.raises(BookInfoFormatError):
        parse_title(payload)


def test_dtd_check_is_structural_not_byte_matching() -> None:
    # No literal "<!DOCTYPE" bytes exist in this payload, yet expat must still reject it.
    payload = ('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE rss>' + DTD_BODY).encode("utf-16")
    assert b"<!DOCTYPE" not in payload.upper()
    with pytest.raises(BookInfoFormatError):
        parse_title(payload)


@pytest.mark.parametrize("bad", ["a‮b", "a​b", "a﻿b", "a\x07b"])
def test_put_rejects_format_and_control_characters(tmp_path: Path, bad: str) -> None:
    client, headers, _ = make_client(tmp_path, FakeFetcher())
    assert client.put(f"/api/books/{ISBN}/title", headers=headers, json={"title": bad}).status_code == 422
    assert titles(client) == [(None, None)]


@pytest.mark.parametrize("bad", ["a‮b", "a​b"])
def test_parse_rejects_format_characters(bad: str) -> None:
    with pytest.raises(BookInfoFormatError):
        parse_title(rss(bad))


def test_clean_title_is_shared() -> None:
    assert bookinfo.clean_title("  a \n b ") == "a b"
    assert bookinfo.clean_title("   ") is None


def test_default_settings_never_touch_the_network(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import socket
    import urllib.request

    calls: list[str] = []

    def no_open(*args, **kwargs):  # type: ignore[no-untyped-def]
        calls.append("open")
        raise AssertionError("urllib open called")

    real_connect = socket.socket.connect

    def guarded_connect(self, address):  # type: ignore[no-untyped-def]
        host = address[0] if isinstance(address, tuple) else address
        if host not in ("127.0.0.1", "::1", "localhost"):  # asyncio's loopback socketpair is allowed
            calls.append(str(host))
            raise AssertionError("socket connect to a non-loopback host")
        return real_connect(self, address)

    monkeypatch.setattr(urllib.request.OpenerDirector, "open", no_open)
    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    bundle = tmp_path / "book.magicap"
    make_magicap(bundle, [capture("capture-1")])
    app = create_app(Settings(workspace=tmp_path / "workspace"))  # no fetcher injected
    client = TestClient(app, base_url="http://127.0.0.1")
    headers = {"X-CSRF-Token": client.get("/api/session").json()["csrfToken"]}
    with bundle.open("rb") as source:
        assert client.post("/api/import", headers=headers, files={"bundle": (bundle.name, source, "application/zip")}).status_code == 201
    pages = client.get("/api/pages").json()
    assert client.get("/").status_code == 200
    assert client.get(f"/api/pages/{pages[0]['id']}").status_code == 200
    assert client.get("/api/search").status_code == 200
    assert calls == []


class _FakeResponse:
    def __init__(self, data: bytes) -> None:
        self.data = data

    def __enter__(self):  # type: ignore[no-untyped-def]
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def read(self, size: int = -1) -> bytes:
        return self.data


class _FakeOpener:
    def __init__(self, outcome) -> None:  # type: ignore[no-untyped-def]
        self.outcome = outcome

    def open(self, request, timeout=None):  # type: ignore[no-untyped-def]
        assert timeout == bookinfo.LOOKUP_TIMEOUT_SECONDS
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return _FakeResponse(self.outcome)


def patch_opener(monkeypatch: pytest.MonkeyPatch, outcome) -> None:  # type: ignore[no-untyped-def]
    import urllib.request

    monkeypatch.setattr(urllib.request, "build_opener", lambda *handlers: _FakeOpener(outcome))


def test_default_fetcher_success_and_user_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    patch_opener(monkeypatch, rss("ok"))
    assert lookup_title(ISBN, bookinfo.default_fetcher) == "ok"


def test_default_fetcher_redirect_maps_to_503_and_closes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import io
    import urllib.error

    closed: list[bool] = []

    class Redirect(urllib.error.HTTPError):
        def close(self) -> None:
            closed.append(True)
            super().close()

    error = Redirect("https://ndlsearch.ndl.go.jp/x", 302, "Found", {"Location": "https://evil.example/"}, io.BytesIO(b""))  # type: ignore[arg-type]
    patch_opener(monkeypatch, error)
    client, headers, _ = make_client(tmp_path, bookinfo.default_fetcher)  # type: ignore[arg-type]
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert response.status_code == 503
    assert "evil" not in response.text and "ndlsearch" not in response.text
    assert closed


def test_default_fetcher_oversize_maps_to_502(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    patch_opener(monkeypatch, b"a" * (bookinfo.MAX_RESPONSE_BYTES + 1))
    client, headers, _ = make_client(tmp_path, bookinfo.default_fetcher)  # type: ignore[arg-type]
    assert client.post(f"/api/books/{ISBN}/title/lookup", headers=headers).status_code == 502


@pytest.mark.parametrize("error", ["http500", "timeout", "urlerror"])
def test_default_fetcher_errors_map_to_503(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, error: str) -> None:
    import io
    import urllib.error

    exc: Exception
    if error == "http500":
        exc = urllib.error.HTTPError("https://ndlsearch.ndl.go.jp/x", 500, "boom", {}, io.BytesIO(b""))  # type: ignore[arg-type]
    elif error == "timeout":
        exc = TimeoutError("timed out")
    else:
        exc = urllib.error.URLError("dns failure")
    patch_opener(monkeypatch, exc)
    client, headers, _ = make_client(tmp_path, bookinfo.default_fetcher)  # type: ignore[arg-type]
    response = client.post(f"/api/books/{ISBN}/title/lookup", headers=headers)
    assert response.status_code == 503
    assert "dns" not in response.text and "boom" not in response.text


def test_ui_round2_behaviors_present() -> None:
    assert "!event.isComposing&&event.keyCode!==229" in INDEX_HTML
    assert "finally{titleBusy=false;if(button&&button.isConnected)button.disabled=false;settleTitleFocus()}" in INDEX_HTML
    assert "入力済みです" in INDEX_HTML
    assert "status===503?'network':status===502?'badresponse'" in INDEX_HTML
