from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import UTC, date, datetime, tzinfo
from pathlib import Path
from typing import Any, Callable, Iterator

from .candidates import (
    annotation_candidates,
    capture_ocr_candidates,
    ocr_columns,
    ocr_transcription,
    resolve_ocr_orientation,
)
from .combine import (
    CombineError,
    MSG_NOT_COMBINED,
    MSG_NOT_FOUND,
    MSG_DUPLICATE,
    MSG_UNCOMBINE_APPROVED,
    MSG_UNCOMBINE_WAS_APPROVED,
    book_key,
    find_combine_candidates,
    parse_ordinary_page_range,
    parse_page_range,
    plan_combination,
)
from .rotate import is_rotated_copy, normalize_degrees, rotate_geometry
from .trash import (
    MSG_APPROVED_CONFIRM,
    MSG_MERGE_INVOLVED,
    MSG_MERGE_SOURCE,
    MSG_MERGE_SOURCE_PURGE,
    MSG_NOT_FOUND as MSG_TRASH_NOT_FOUND,
    MSG_NOT_IN_TRASH,
    MSG_NOT_TRASHED,
    MSG_PARENT_TRASHED,
    MSG_RUNNING,
    TRASH_KINDS,
    TrashError,
    live_annotation_sql,
    live_page_sql,
)

REVIEW_STATES = frozenset({"PENDING", "RUNNING", "NEEDS_REVIEW", "APPROVED", "FAILED"})
MAX_SEARCH_QUERY_LENGTH = 500
MAX_SEARCH_BOOK_LENGTH = 200
MAX_SEARCH_ISBN_LENGTH = 32
MAX_SEARCH_LIMIT = 100
MAX_SEARCH_OFFSET = 100_000
IMPORT_DIR_NAME = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# Orphan import directories are moved here (never deleted by the sidecar); the name is not an import id.
ORPHAN_DIRNAME = ".orphaned"
ORPHAN_MIN_AGE_SECONDS = 24 * 60 * 60
PACKAGE_ID = re.compile(r"^capkg:[0-7][0-9A-HJKMNP-TV-Z]{25}$")

LOGGER = logging.getLogger(__name__)
APPROVED_ANNOTATION_MESSAGE = "承認済みの引用を含むページは回転できません"


class PageRotationConflict(Exception):
    """The page is in a state (APPROVED/RUNNING) that cannot be rotated."""


class PageApprovalConflict(Exception):
    """The page or capture cannot be approved in its current state."""


def _derived_get_date(created_at: object, local_tz: tzinfo | None = None) -> str | None:
    """Format a package ``createdAt`` as the 12-digit ``YYYYMMDD0000`` acquisition date (local day).

    Aware timestamps are converted to the local time zone and naive ones are read as local time
    (REV-40). ``local_tz`` overrides the machine's zone, for tests; None means the system zone.
    The time of day is always 0000: the real acquisition time is unknown. Missing or unparseable
    values yield None (never invented).
    """
    if not isinstance(created_at, str) or not created_at.strip():
        return None
    text = created_at.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        stamp = datetime.fromisoformat(text)
    except ValueError:
        return None
    if stamp.tzinfo is not None:
        try:
            stamp = stamp.astimezone(local_tz)
        except (OverflowError, OSError, ValueError):
            return None
    if not 1000 <= stamp.year <= 9999:
        return None
    return stamp.strftime("%Y%m%d") + "0000"


SUPPLEMENT_SOURCE_KINDS = ("book", "selfpublish")
SUPPLEMENT_DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
MSG_SUPPLEMENT_KIND = "種類は「書籍」か「自費出版」から選んでください"
MSG_SUPPLEMENT_DATE = "入手日は、実在する日付を年月日で入力してください"
MSG_SUPPLEMENT_FUTURE = "入手日に未来の日付は指定できません"


def _local_today() -> date:
    return datetime.now().date()


def validate_provenance_supplement(source_kind: object, acquired_date: object) -> tuple[str, str]:
    """Validate a supplement form (REV-46) and return ``(kind, YYYYMMDD0000)``; raise ValueError (Japanese)."""
    if not isinstance(source_kind, str) or source_kind not in SUPPLEMENT_SOURCE_KINDS:
        raise ValueError(MSG_SUPPLEMENT_KIND)
    if not isinstance(acquired_date, str) or not SUPPLEMENT_DATE.fullmatch(acquired_date):
        raise ValueError(MSG_SUPPLEMENT_DATE)
    try:
        day = date.fromisoformat(acquired_date)
    except ValueError:
        raise ValueError(MSG_SUPPLEMENT_DATE) from None
    if day.year < 1000:
        raise ValueError(MSG_SUPPLEMENT_DATE)
    if day > _local_today():
        raise ValueError(MSG_SUPPLEMENT_FUTURE)
    return source_kind, day.strftime("%Y%m%d") + "0000"


def _manifest_provenance(value: object, supplement: tuple[str, str] | None = None) -> dict[str, Any]:
    """Provenance fields of a manifest. ``supplement`` is the stored ``(kind, getDate)`` of its import.

    A supplement only applies to a derived (schema-1) provenance: it replaces the derived values and
    swaps ``provenanceDerived`` for ``provenanceSupplemented``.
    """
    if not isinstance(value, str):
        return {}
    try:
        manifest = json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return {}
    if not isinstance(manifest, dict):
        return {}
    source = manifest.get("source") if isinstance(manifest.get("source"), dict) else {}
    legacy_book = manifest.get("book") if isinstance(manifest.get("book"), dict) else {}
    get_value = manifest.get("get") if isinstance(manifest.get("get"), dict) else {}
    authors = source.get("authors", legacy_book.get("authors"))
    files = source.get("files")
    result: dict[str, Any] = {
        "packageId": manifest.get("packageId"),
    }
    fields = {
        "sourceKind": source.get("kind"),
        "getDate": get_value.get("date"),
        "isbn13": source.get("isbn13") or legacy_book.get("isbn13"),
        "url": source.get("url"),
        "title": source.get("title") or legacy_book.get("title"),
        "publisher": source.get("publisher") or legacy_book.get("publisher"),
        "year": source.get("year", legacy_book.get("year")),
        "circleName": source.get("circleName"),
        "eventName": source.get("eventName"),
    }
    # Schema-1 packages carry no ``source``/``get``. When both are absent and the legacy ``book``
    # object exists, derive them: the kind is "book" and the acquisition date is the package's own
    # ``createdAt`` (a deliberate trade-off: not the true acquisition time). Explicit values are
    # never overridden, and an unusable ``createdAt`` leaves the provenance absent.
    if legacy_book and source.get("kind") is None and get_value.get("date") is None:
        derived_date = _derived_get_date(manifest.get("createdAt"))
        if derived_date is not None:
            fields["sourceKind"] = "book"
            fields["getDate"] = derived_date
            result["provenanceDerived"] = True
            if supplement is not None:
                # The derived values stay available so Desktop can rebuild an interrupted
                # provisional write exactly as it was begun (REV-48 recovery).
                result["derivedSourceKind"], result["derivedGetDate"] = fields["sourceKind"], fields["getDate"]
                fields["sourceKind"], fields["getDate"] = supplement
                del result["provenanceDerived"]
                result["provenanceSupplemented"] = True
    result.update({key: value for key, value in fields.items() if value is not None})
    if isinstance(authors, str):
        authors = [authors]
    if isinstance(authors, list) and authors:
        result["authors"] = [item for item in authors if isinstance(item, str)]
    if isinstance(files, list):
        result["sourceFiles"] = files
    return result


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _like_pattern(value: str) -> str:
    """Build a literal substring pattern for SQLite LIKE."""
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


class Workspace:
    def __init__(self, database_path: Path) -> None:
        self.database_path = database_path
        database_path.parent.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.database_path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connect() as db:
            db.executescript(
                """
                CREATE TABLE IF NOT EXISTS imports (
                    id TEXT PRIMARY KEY,
                    source_name TEXT NOT NULL,
                    root_path TEXT NOT NULL,
                    manifest_json TEXT NOT NULL,
                    imported_at TEXT NOT NULL,
                    package_id TEXT,
                    deleted_at_ms INTEGER
                );
                CREATE TABLE IF NOT EXISTS import_provenance_supplements (
                    import_id TEXT PRIMARY KEY REFERENCES imports(id) ON DELETE CASCADE,
                    source_kind TEXT NOT NULL,
                    get_date TEXT NOT NULL,
                    supplemented_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS books (
                    id TEXT PRIMARY KEY,
                    import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
                    isbn13 TEXT,
                    title TEXT,
                    title_source TEXT,
                    authors_json TEXT NOT NULL DEFAULT '[]',
                    orientation TEXT,
                    source_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS pages (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                    source_page_id TEXT,
                    image_path TEXT NOT NULL,
                    image_media_type TEXT NOT NULL DEFAULT 'image/jpeg',
                    width INTEGER,
                    height INTEGER,
                    captured_at TEXT,
                    status TEXT NOT NULL CHECK(status IN ('PENDING','RUNNING','NEEDS_REVIEW','APPROVED','FAILED')),
                    mobile_ocr_regions_json TEXT NOT NULL DEFAULT '[]',
                    ocr_regions_json TEXT NOT NULL DEFAULT '[]',
                    ocr_provenance_json TEXT,
                    ocr_orientation_override TEXT NOT NULL DEFAULT 'AUTO' CHECK(ocr_orientation_override IN ('AUTO','VERTICAL','HORIZONTAL')),
                    error_summary TEXT,
                    updated_at TEXT NOT NULL,
                    deleted_at_ms INTEGER,
                    original_image_path TEXT
                );
                CREATE TABLE IF NOT EXISTS annotations (
                    id TEXT PRIMARY KEY,
                    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
                    source_annotation_id TEXT,
                    geometry_json TEXT NOT NULL DEFAULT '[]',
                    highlight_quote TEXT NOT NULL DEFAULT '',
                    sentence_before TEXT NOT NULL DEFAULT '',
                    sentence_after TEXT NOT NULL DEFAULT '',
                    page_label TEXT NOT NULL DEFAULT '',
                    chapter_label TEXT NOT NULL DEFAULT '',
                    comment TEXT NOT NULL DEFAULT '',
                    created_at TEXT,
                    source_capture_id TEXT,
                    source_book_id TEXT,
                    selected_region_json TEXT,
                    capture_ocr_json TEXT NOT NULL DEFAULT '{}',
                    phone_comment TEXT NOT NULL DEFAULT '',
                    review_state TEXT NOT NULL DEFAULT 'PENDING',
                    reviewed_at_ms INTEGER,
                    merged_into_id TEXT,
                    combined_from_json TEXT,
                    approved_once INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    deleted_at_ms INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_pages_status ON pages(status, updated_at);
                CREATE INDEX IF NOT EXISTS idx_annotations_page ON annotations(page_id);
                """
            )
            import_columns = {row[1] for row in db.execute("PRAGMA table_info(imports)")}
            if "package_id" not in import_columns:
                db.execute("ALTER TABLE imports ADD COLUMN package_id TEXT")
            if "deleted_at_ms" not in import_columns:
                # Soft delete ("trash"): NULL = live. See trash.py for the visibility rules.
                db.execute("ALTER TABLE imports ADD COLUMN deleted_at_ms INTEGER")
            # Index valid package identities from already-imported manifests.
            # If historical duplicate imports exist, keep their rows intact and
            # index the first one; every future retry will still be blocked.
            for row in db.execute(
                "SELECT id, manifest_json FROM imports WHERE package_id IS NULL ORDER BY imported_at, id"
            ).fetchall():
                try:
                    manifest = json.loads(row["manifest_json"])
                except (TypeError, json.JSONDecodeError):
                    continue
                package_id = manifest.get("packageId") if isinstance(manifest, dict) else None
                if not isinstance(package_id, str) or not PACKAGE_ID.fullmatch(package_id):
                    continue
                if db.execute("SELECT 1 FROM imports WHERE package_id=? LIMIT 1", (package_id,)).fetchone():
                    continue
                db.execute("UPDATE imports SET package_id=? WHERE id=?", (package_id, row["id"]))
            columns = {row[1] for row in db.execute("PRAGMA table_info(annotations)")}
            if "reviewed_at_ms" not in columns:
                db.execute("ALTER TABLE annotations ADD COLUMN reviewed_at_ms INTEGER")
            approved_once_missing = "approved_once" not in columns
            # Additive migration for .magicap v1 captures. Legacy strokes and
            # their publication fields remain untouched.
            for column, definition in (
                ("source_capture_id", "TEXT"),
                ("source_book_id", "TEXT"),
                ("selected_region_json", "TEXT"),
                ("capture_ocr_json", "TEXT NOT NULL DEFAULT '{}'"),
                ("phone_comment", "TEXT NOT NULL DEFAULT ''"),
                ("review_state", "TEXT NOT NULL DEFAULT 'PENDING'"),
                # Page-spanning combination: sources point at the merged row; the merged
                # row lists its ordered source ids. Both are NULL for ordinary annotations.
                ("merged_into_id", "TEXT"),
                ("combined_from_json", "TEXT"),
                ("deleted_at_ms", "INTEGER"),
            ):
                if column not in columns:
                    db.execute(f"ALTER TABLE annotations ADD COLUMN {column} {definition}")
            if approved_once_missing:
                # Sticky "was approved at least once" mark (REV-57). A row that is APPROVED right now
                # may already be on the Shelf, so existing databases start from the current state.
                # One savepoint so the column and its backfill are atomic: a crash in between leaves no
                # column, and the next start repeats both steps. (sqlite3 does not open a transaction
                # before DDL, so without this the ALTER would autocommit on its own.)
                db.execute("SAVEPOINT approved_once_migration")
                db.execute("ALTER TABLE annotations ADD COLUMN approved_once INTEGER NOT NULL DEFAULT 0")
                db.execute("UPDATE annotations SET approved_once=1 WHERE review_state='APPROVED'")
                db.execute("RELEASE approved_once_migration")
            page_columns = {row[1] for row in db.execute("PRAGMA table_info(pages)")}
            if "mobile_ocr_regions_json" not in page_columns:
                db.execute("ALTER TABLE pages ADD COLUMN mobile_ocr_regions_json TEXT NOT NULL DEFAULT '[]'")
            if "image_media_type" not in page_columns:
                db.execute("ALTER TABLE pages ADD COLUMN image_media_type TEXT NOT NULL DEFAULT 'image/jpeg'")
            if "ocr_orientation_override" not in page_columns:
                db.execute("ALTER TABLE pages ADD COLUMN ocr_orientation_override TEXT NOT NULL DEFAULT 'AUTO'")
            if "deleted_at_ms" not in page_columns:
                db.execute("ALTER TABLE pages ADD COLUMN deleted_at_ms INTEGER")
            if "original_image_path" not in page_columns:
                # Set on the first rotation so purging the page can also remove the untouched original.
                db.execute("ALTER TABLE pages ADD COLUMN original_image_path TEXT")
            book_columns = {row[1] for row in db.execute("PRAGMA table_info(books)")}
            if "title_source" not in book_columns:
                # NULL / 'manifest' / 'lookup' / 'manual' (see bookinfo.py and set_book_title).
                db.execute("ALTER TABLE books ADD COLUMN title_source TEXT")
                db.execute("UPDATE books SET title_source='manifest' WHERE title IS NOT NULL AND TRIM(title)<>''")
            db.execute("CREATE INDEX IF NOT EXISTS idx_books_isbn13 ON books(isbn13)")
            db.execute("CREATE INDEX IF NOT EXISTS idx_annotations_merged_into ON annotations(merged_into_id)")
            for table in ("imports", "pages", "annotations"):
                db.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_{table}_deleted ON {table}(deleted_at_ms) "
                    "WHERE deleted_at_ms IS NOT NULL"
                )
            db.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_imports_package_id_unique "
                "ON imports(package_id) WHERE package_id IS NOT NULL"
            )
            db.execute("CREATE INDEX IF NOT EXISTS idx_pages_book_status_updated ON pages(book_id, status, updated_at)")
            db.execute(
                "CREATE INDEX IF NOT EXISTS idx_annotations_review_state_reviewed "
                "ON annotations(review_state, reviewed_at_ms, updated_at)"
            )

    def has_package_id(self, package_id: str) -> bool:
        with self.connect() as db:
            return db.execute(
                "SELECT 1 FROM imports WHERE package_id=? LIMIT 1", (package_id,)
            ).fetchone() is not None

    def recover_interrupted(self) -> int:
        with self.connect() as db:
            result = db.execute(
                "UPDATE pages SET status='PENDING', error_summary='OCR interrupted; ready to retry', updated_at=? "
                "WHERE status='RUNNING'",
                (now_iso(),),
            )
            return result.rowcount

    def list_pages(self) -> list[dict[str, Any]]:
        with self.connect() as db:
            rows = db.execute(
                """SELECT pages.id, pages.source_page_id, pages.status, pages.error_summary,
                          annotations.page_label, annotations.chapter_label, books.isbn13, books.title,
                          books.title_source
                   FROM pages JOIN books ON books.id=pages.book_id
                   LEFT JOIN annotations ON annotations.id=(
                       SELECT id FROM annotations
                       WHERE page_id=pages.id AND merged_into_id IS NULL AND deleted_at_ms IS NULL ORDER BY id LIMIT 1
                   )
                   WHERE {live_page}
                   AND NOT (
                       EXISTS (SELECT 1 FROM annotations
                               WHERE page_id=pages.id AND (merged_into_id IS NOT NULL OR deleted_at_ms IS NOT NULL))
                       AND NOT EXISTS (SELECT 1 FROM annotations
                                       WHERE page_id=pages.id AND merged_into_id IS NULL AND deleted_at_ms IS NULL)
                   )
                   ORDER BY pages.updated_at DESC, pages.id""".format(live_page=live_page_sql("pages"))
            ).fetchall()
        return [dict(row) for row in rows]

    def book_title_state(self, isbn13: str) -> list[dict[str, Any]] | None:
        """Books with this ISBN (all imports); None when no book has a live page."""
        with self.connect() as db:
            live = db.execute(
                "SELECT 1 FROM pages JOIN books ON books.id=pages.book_id WHERE books.isbn13=? AND "
                + live_page_sql("pages")
                + " LIMIT 1",
                (isbn13,),
            ).fetchone()
            if live is None:
                return None
            rows = db.execute("SELECT id, title, title_source FROM books WHERE isbn13=?", (isbn13,)).fetchall()
        return [dict(row) for row in rows]

    def set_book_title(self, isbn13: str, title: str, source: str) -> bool:
        """Set the title on every book row of this ISBN. A lookup never overwrites a manual title."""
        guard = " AND COALESCE(title_source,'')<>'manual'" if source != "manual" else ""
        with self.connect() as db:
            result = db.execute(
                "UPDATE books SET title=?, title_source=? WHERE isbn13=?" + guard, (title, source, isbn13)
            )
            return result.rowcount > 0

    def get_page_ocr_raw(self, page_id: str) -> tuple[Any, Any] | None:
        """Read stored OCR JSON columns for a live page, tolerating malformed JSON."""
        with self.connect() as db:
            row = db.execute(
                "SELECT ocr_regions_json, ocr_provenance_json FROM pages WHERE id=? AND " + live_page_sql("pages"),
                (page_id,),
            ).fetchone()
        if row is None:
            return None

        def parse_optional_json(raw: Any) -> Any:
            if not isinstance(raw, str) or not raw:
                return None
            try:
                return json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                return None

        return parse_optional_json(row["ocr_regions_json"]), parse_optional_json(row["ocr_provenance_json"])

    def get_page(self, page_id: str) -> dict[str, Any] | None:
        with self.connect() as db:
            page = db.execute(
                """SELECT pages.*, books.isbn13, books.title, books.title_source, books.authors_json, books.orientation,
                          imports.package_id, imports.manifest_json, imports.id AS import_id,
                          supplements.source_kind AS supplement_kind, supplements.get_date AS supplement_date
                   FROM pages JOIN books ON books.id=pages.book_id
                   JOIN imports ON imports.id=books.import_id
                   LEFT JOIN import_provenance_supplements AS supplements ON supplements.import_id=imports.id
                   WHERE pages.id=? AND """ + live_page_sql("pages"),
                (page_id,),
            ).fetchone()
            if page is None:
                return None
            annotations = db.execute(
                "SELECT * FROM annotations WHERE page_id=? AND merged_into_id IS NULL AND deleted_at_ms IS NULL "
                "ORDER BY id",
                (page_id,),
            ).fetchall()
            import_counts = self._scope_counts(db, "import", page["import_id"])
        result = dict(page)
        result.pop("deleted_at_ms", None)
        result.pop("original_image_path", None)  # absolute machine path: never exposed
        supplement_kind = result.pop("supplement_kind", None)
        supplement_date = result.pop("supplement_date", None)
        supplement = (supplement_kind, supplement_date) if supplement_kind and supplement_date else None
        result["import_counts"] = {
            "pages": import_counts["pages"],
            "annotations": import_counts["annotations"],
            "approvedAnnotations": import_counts["approvedAnnotations"],
        }
        result["mobile_ocr_regions"] = json.loads(result.pop("mobile_ocr_regions_json"))
        result["ocr_regions"] = json.loads(result.pop("ocr_regions_json"))
        result["ocr_provenance"] = (
            json.loads(result.pop("ocr_provenance_json")) if result["ocr_provenance_json"] else None
        )
        book_orientation = result.get("orientation") if result.get("orientation") in {"VERTICAL", "HORIZONTAL"} else None
        override = str(result.get("ocr_orientation_override") or "AUTO")
        page_layout = result["ocr_provenance"].get("layout") if isinstance(result["ocr_provenance"], dict) else None
        page_layout_orientation = page_layout.get("orientation") if isinstance(page_layout, dict) else None
        page_orientation = resolve_ocr_orientation(
            override, book_orientation, result["ocr_regions"], page_layout_orientation
        )
        result["page_ocr_orientation"] = page_orientation
        result["page_ocr_transcription"] = ocr_transcription(result["ocr_regions"], page_orientation, breaks=True)
        # ORQ-09: the same text with one OCR line per row; the browser picks which of the two to show.
        result["page_ocr_transcription_lines"] = ocr_transcription(
            result["ocr_regions"], page_orientation, breaks=True, line_breaks=True
        )
        result["page_ocr_columns"] = ocr_columns(result["ocr_regions"], page_orientation)
        result["authors"] = json.loads(result.pop("authors_json"))
        result["source_provenance"] = _manifest_provenance(result.pop("manifest_json", None), supplement)
        result["annotations"] = []
        candidate_regions = result["ocr_regions"] or result["mobile_ocr_regions"]
        for row in annotations:
            annotation = dict(row)
            annotation["geometry"] = json.loads(annotation.pop("geometry_json"))
            combined_raw = annotation.pop("combined_from_json", None)
            annotation["combined_from"] = json.loads(combined_raw) if combined_raw else None
            selected_raw = annotation.pop("selected_region_json", None)
            annotation["selected_region"] = json.loads(selected_raw) if selected_raw else None
            if annotation["selected_region"] is not None:
                # The Android rectangle remains authoritative. This result was
                # recognized from a JPEG crop of that rectangle, not inferred
                # from any full-page OCR boxes it happens to intersect.
                capture_ocr = json.loads(annotation.pop("capture_ocr_json") or "{}")
                annotation["capture_ocr"] = capture_ocr or None
                capture_provenance = capture_ocr.get("provenance") if isinstance(capture_ocr, dict) else None
                capture_layout = capture_provenance.get("layout") if isinstance(capture_provenance, dict) else None
                capture_layout_orientation = (
                    capture_layout.get("orientation") if isinstance(capture_layout, dict) else None
                )
                capture_orientation = resolve_ocr_orientation(
                    override,
                    book_orientation,
                    capture_ocr.get("regions", []) if isinstance(capture_ocr, dict) else [],
                    capture_layout_orientation,
                )
                annotation["capture_ocr_orientation"] = capture_orientation
                capture_regions = capture_ocr.get("regions", []) if isinstance(capture_ocr, dict) else []
                annotation["candidates"] = capture_ocr_candidates(capture_regions, capture_orientation)
                annotation["candidates"]["columns"] = ocr_columns(capture_regions, capture_orientation)
            else:
                annotation.pop("capture_ocr_json", None)
                candidate_orientation = str(result.get("orientation") or "HORIZONTAL")
                annotation["candidates"] = annotation_candidates(
                    annotation["geometry"], candidate_regions, candidate_orientation
                )
                annotation["candidates"]["columns"] = ocr_columns(candidate_regions, candidate_orientation)
            result["annotations"].append(annotation)
        return result

    def transition(self, page_id: str, expected: set[str], target: str, error: str | None = None) -> bool:
        if target not in REVIEW_STATES or not expected <= REVIEW_STATES:
            raise ValueError("invalid review state")
        placeholders = ",".join("?" for _ in expected)
        with self.connect() as db:
            result = db.execute(
                f"UPDATE pages SET status=?, error_summary=?, updated_at=? WHERE id=? AND status IN ({placeholders}) "
                f"AND {live_page_sql('pages')}",
                (target, error, now_iso(), page_id, *sorted(expected)),
            )
            return result.rowcount == 1

    def fail_ocr(self, page_id: str, error: str) -> None:
        summary = error.strip()[:1000] or "OCR failed"
        self.transition(page_id, {"RUNNING"}, "FAILED", summary)

    def save_ocr(
        self,
        page_id: str,
        regions: list[dict[str, Any]],
        provenance: dict[str, Any],
        capture_ocr: dict[str, dict[str, Any]] | None = None,
    ) -> bool:
        with self.connect() as db:
            page_result = db.execute(
                "UPDATE pages SET ocr_regions_json=?, ocr_provenance_json=?, status='NEEDS_REVIEW', "
                "error_summary=NULL, updated_at=? WHERE id=? AND status='RUNNING'",
                (json.dumps(regions, ensure_ascii=False), json.dumps(provenance), now_iso(), page_id),
            )
            if page_result.rowcount != 1:
                return False
            db.execute(
                "UPDATE annotations SET capture_ocr_json='{}' "
                "WHERE page_id=? AND selected_region_json IS NOT NULL AND merged_into_id IS NULL "
                "AND deleted_at_ms IS NULL",
                (page_id,),
            )
            for annotation_id, evidence in (capture_ocr or {}).items():
                db.execute(
                    "UPDATE annotations SET capture_ocr_json=? WHERE id=? AND page_id=? AND selected_region_json IS NOT NULL AND merged_into_id IS NULL AND deleted_at_ms IS NULL",
                    (json.dumps(evidence, ensure_ascii=False), annotation_id, page_id),
                )
            return True

    def update_ocr_regions(self, page_id: str, regions: list[dict[str, Any]]) -> bool:
        with self.connect() as db:
            result = db.execute(
                """UPDATE pages SET ocr_regions_json=?, status='NEEDS_REVIEW', updated_at=?
                   WHERE id=? AND status IN ('NEEDS_REVIEW','APPROVED','FAILED') AND """ + live_page_sql("pages"),
                (json.dumps(regions, ensure_ascii=False), now_iso(), page_id),
            )
            if result.rowcount:
                db.execute("UPDATE annotations SET reviewed_at_ms=NULL WHERE page_id=?", (page_id,))
            return result.rowcount == 1

    def update_ocr_orientation_override(self, page_id: str, override: str) -> bool:
        if override not in {"AUTO", "VERTICAL", "HORIZONTAL"}:
            raise ValueError("invalid OCR orientation override")
        with self.connect() as db:
            result = db.execute(
                """UPDATE pages SET ocr_orientation_override=?, status='NEEDS_REVIEW', updated_at=?
                   WHERE id=? AND status IN ('NEEDS_REVIEW','APPROVED','FAILED') AND """ + live_page_sql("pages"),
                (override, now_iso(), page_id),
            )
            if result.rowcount:
                db.execute("UPDATE annotations SET reviewed_at_ms=NULL WHERE page_id=?", (page_id,))
            return result.rowcount == 1

    def rotate_page(self, page_id: str, degrees: int, rotate_image: Callable[[Path], tuple[Path, int, int]]) -> dict[str, Any] | None:
        """Rotate a page image clockwise and transform all normalized geometry with it.

        Returns None if the page does not exist; raises PageRotationConflict when the page is
        APPROVED/RUNNING, has an approved annotation, or changed while the image was rotated.
        Page OCR results (and per-capture OCR evidence) are cleared because they describe the
        old orientation; the Reviewer must re-run Page OCR.
        """
        degrees = normalize_degrees(degrees)
        with self.connect() as db:
            page = db.execute(
                "SELECT * FROM pages WHERE id=? AND " + live_page_sql("pages"), (page_id,)
            ).fetchone()
            approved = db.execute(
                "SELECT 1 FROM annotations WHERE page_id=? AND review_state='APPROVED' LIMIT 1",
                (page_id,),
            ).fetchone()
        if page is None:
            return None
        if page["status"] in {"APPROVED", "RUNNING"}:
            raise PageRotationConflict("page is approved or running and cannot be rotated")
        if approved is not None:
            raise PageRotationConflict(APPROVED_ANNOTATION_MESSAGE)
        old_path = Path(str(page["image_path"]))
        # The (slow) image transform runs outside any database transaction.
        new_path, width, height = rotate_image(old_path)
        try:
            with self.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                current = db.execute(
                    "SELECT status, image_path FROM pages WHERE id=? AND " + live_page_sql("pages"), (page_id,)
                ).fetchone()
                if current is None or current["image_path"] != page["image_path"] or current["status"] != page["status"]:
                    raise PageRotationConflict("page changed while it was being rotated")
                if db.execute(
                    "SELECT 1 FROM annotations WHERE page_id=? AND review_state='APPROVED' LIMIT 1",
                    (page_id,),
                ).fetchone():
                    raise PageRotationConflict(APPROVED_ANNOTATION_MESSAGE)
                mobile = rotate_geometry(json.loads(page["mobile_ocr_regions_json"]), degrees)
                status = "PENDING" if page["status"] == "FAILED" else page["status"]
                now = now_iso()
                result = db.execute(
                    """UPDATE pages SET image_path=?, width=?, height=?, mobile_ocr_regions_json=?,
                              original_image_path=COALESCE(original_image_path, ?),
                              ocr_regions_json='[]', ocr_provenance_json=NULL, ocr_orientation_override='AUTO',
                              status=?, error_summary=NULL, updated_at=?
                       WHERE id=? AND image_path=? AND status NOT IN ('APPROVED','RUNNING')
                         AND """ + live_page_sql("pages"),
                    (str(new_path), width, height, json.dumps(mobile, ensure_ascii=False),
                     None if is_rotated_copy(old_path) else str(old_path), status, now,
                     page_id, page["image_path"]),
                )
                if result.rowcount != 1:
                    raise PageRotationConflict("page changed while it was being rotated")
                for row in db.execute(
                    "SELECT id, geometry_json, selected_region_json FROM annotations WHERE page_id=?", (page_id,)
                ).fetchall():
                    selected = row["selected_region_json"]
                    db.execute(
                        """UPDATE annotations SET geometry_json=?, selected_region_json=?, capture_ocr_json='{}',
                                  reviewed_at_ms=CASE WHEN deleted_at_ms IS NULL THEN NULL ELSE reviewed_at_ms END,
                                  updated_at=? WHERE id=?""",
                        (
                            json.dumps(rotate_geometry(json.loads(row["geometry_json"]), degrees), ensure_ascii=False),
                            json.dumps(rotate_geometry(json.loads(selected), degrees)) if selected else None,
                            now,
                            row["id"],
                        ),
                    )
        except BaseException:
            # Covers conflicts, SQL errors and a failing commit: the new file is never referenced.
            new_path.unlink(missing_ok=True)
            raise
        if old_path != new_path and is_rotated_copy(old_path):
            try:
                old_path.unlink(missing_ok=True)  # only copies in the dedicated subdirectory are removed
            except OSError:
                LOGGER.warning("could not remove superseded rotated image %s", old_path, exc_info=True)
        return {"width": width, "height": height, "status": status}

    def update_annotation(self, annotation_id: str, fields: dict[str, str]) -> bool:
        allowed = {
            "highlight_quote", "sentence_before", "sentence_after", "page_label", "chapter_label", "comment"
        }
        if set(fields) != allowed or not all(isinstance(value, str) for value in fields.values()):
            raise ValueError("all review fields are required strings")
        with self.connect() as db:
            result = db.execute(
                """UPDATE annotations SET highlight_quote=?, sentence_before=?, sentence_after=?,
                          page_label=?, chapter_label=?, comment=?, updated_at=? WHERE id=? AND merged_into_id IS NULL
                          AND """ + live_annotation_sql("annotations"),
                (
                    fields["highlight_quote"], fields["sentence_before"], fields["sentence_after"],
                    fields["page_label"], fields["chapter_label"], fields["comment"], now_iso(), annotation_id,
                ),
            )
            if result.rowcount:
                db.execute(
                    """UPDATE pages SET status='NEEDS_REVIEW', updated_at=?
                       WHERE id=(SELECT page_id FROM annotations WHERE id=?) AND status='APPROVED'""",
                    (now_iso(), annotation_id),
                )
                db.execute("UPDATE annotations SET reviewed_at_ms=NULL WHERE id=?", (annotation_id,))
                db.execute("UPDATE annotations SET review_state='NEEDS_REVIEW' WHERE id=? AND selected_region_json IS NOT NULL", (annotation_id,))
            return result.rowcount == 1

    def approve_capture(self, annotation_id: str, reviewed_at_ms: int) -> bool:
        """Approve one .magicap capture without inventing legacy chapter/context."""
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            annotation = db.execute(
                "SELECT page_id, highlight_quote, page_label, selected_region_json FROM annotations "
                "WHERE id=? AND merged_into_id IS NULL AND " + live_annotation_sql("annotations"),
                (annotation_id,),
            ).fetchone()
            if annotation is None or annotation["selected_region_json"] is None:
                return False
            page = db.execute(
                "SELECT status FROM pages WHERE id=? AND " + live_page_sql("pages"),
                (annotation["page_id"],),
            ).fetchone()
            if page is None:
                return False
            if page["status"] == "RUNNING":
                raise PageApprovalConflict("OCR 実行中のため承認できません")
            if not str(annotation["highlight_quote"]).strip() or not str(annotation["page_label"]).strip():
                raise ValueError("quote and page label are required")
            result = db.execute(
                "UPDATE annotations SET review_state='APPROVED', approved_once=1, reviewed_at_ms=?, updated_at=? WHERE id=? AND "
                + live_annotation_sql("annotations"),
                (reviewed_at_ms, now_iso(), annotation_id),
            )
            if result.rowcount:
                remaining = db.execute(
                    "SELECT COUNT(*) FROM annotations WHERE page_id=? AND selected_region_json IS NOT NULL AND review_state!='APPROVED' AND merged_into_id IS NULL "
                    "AND deleted_at_ms IS NULL",
                    (annotation["page_id"],),
                ).fetchone()[0]
                db.execute(
                    "UPDATE pages SET status=?, error_summary=NULL, updated_at=? WHERE id=? AND "
                    + live_page_sql("pages"),
                    ("APPROVED" if remaining == 0 else "NEEDS_REVIEW", now_iso(), annotation["page_id"]),
                )
            return result.rowcount == 1

    def approve_page(self, page_id: str, reviewed_at_ms: int) -> bool:
        with self.connect() as db:
            page = db.execute(
                "SELECT status FROM pages WHERE id=? AND " + live_page_sql("pages"),
                (page_id,),
            ).fetchone()
            if page is None:
                return False
            annotations = db.execute(
                "SELECT highlight_quote, page_label, chapter_label, selected_region_json FROM annotations "
                "WHERE page_id=? AND merged_into_id IS NULL AND deleted_at_ms IS NULL",
                (page_id,),
            ).fetchall()
            if any(annotation["selected_region_json"] is not None for annotation in annotations):
                raise PageApprovalConflict("capture pages must be approved per capture")
            for annotation in annotations:
                required = ("highlight_quote", "page_label", "chapter_label")
                if not all(str(annotation[field]).strip() for field in required):
                    raise ValueError("quote and page label are required; legacy annotations also require chapter label")
            result = db.execute(
                "UPDATE pages SET status='APPROVED', error_summary=NULL, updated_at=? "
                "WHERE id=? AND status IN ('NEEDS_REVIEW','APPROVED') AND " + live_page_sql("pages"),
                (now_iso(), page_id),
            )
            if result.rowcount:
                db.execute(
                    "UPDATE annotations SET reviewed_at_ms=?, updated_at=? WHERE page_id=? AND deleted_at_ms IS NULL",
                    (reviewed_at_ms, now_iso(), page_id),
                )
            return result.rowcount == 1

    def search_quotes(
        self,
        *,
        query: str = "",
        isbn: str | None = None,
        book: str | None = None,
        status: str | None = "APPROVED",
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        """Search reviewed quote records without creating a second source of truth."""
        if not isinstance(query, str) or len(query) > MAX_SEARCH_QUERY_LENGTH:
            raise ValueError(f"query must be at most {MAX_SEARCH_QUERY_LENGTH} characters")
        if isbn is not None and (not isinstance(isbn, str) or len(isbn) > MAX_SEARCH_ISBN_LENGTH):
            raise ValueError(f"isbn must be at most {MAX_SEARCH_ISBN_LENGTH} characters")
        if book is not None and (not isinstance(book, str) or len(book) > MAX_SEARCH_BOOK_LENGTH):
            raise ValueError(f"book must be at most {MAX_SEARCH_BOOK_LENGTH} characters")
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_SEARCH_LIMIT:
            raise ValueError(f"limit must be between 1 and {MAX_SEARCH_LIMIT}")
        if not isinstance(offset, int) or isinstance(offset, bool) or not 0 <= offset <= MAX_SEARCH_OFFSET:
            raise ValueError(f"offset must be between 0 and {MAX_SEARCH_OFFSET}")

        query = query.strip()
        isbn = isbn.strip() if isbn is not None else None
        book = book.strip() if book is not None else None
        requested_status = status.strip().upper() if isinstance(status, str) else "APPROVED"
        requested_status = requested_status or "APPROVED"
        if requested_status not in REVIEW_STATES | {"ALL"}:
            raise ValueError("invalid review state")

        review_state = (
            "CASE WHEN annotations.selected_region_json IS NOT NULL "
            "THEN annotations.review_state ELSE pages.status END"
        )
        quote = "COALESCE(annotations.highlight_quote, '')"
        comment = "COALESCE(annotations.comment, '')"
        title = "COALESCE(books.title, '')"
        authors = "COALESCE(books.authors_json, '')"
        page_label = "COALESCE(annotations.page_label, '')"
        conditions = [
            f"TRIM({quote}) <> ''",
            "annotations.merged_into_id IS NULL",
            live_annotation_sql("annotations"),
        ]
        parameters: dict[str, object] = {"limit": limit, "offset": offset}
        if requested_status != "ALL":
            conditions.append(f"({review_state}) = :status")
            parameters["status"] = requested_status
        if query:
            parameters["query"] = _like_pattern(query)
            conditions.append(
                "(" + " OR ".join(
                    f"{field} LIKE :query ESCAPE '\\'"
                    for field in (quote, comment, title, authors, page_label)
                ) + ")"
            )
        if isbn:
            conditions.append("books.isbn13 = :isbn")
            parameters["isbn"] = isbn
        if book:
            conditions.append(f"{title} LIKE :book ESCAPE '\\'")
            parameters["book"] = _like_pattern(book)

        from_sql = (
            "FROM annotations "
            "JOIN pages ON pages.id = annotations.page_id "
            "JOIN books ON books.id = pages.book_id "
            "JOIN imports ON imports.id = books.import_id "
            "LEFT JOIN import_provenance_supplements AS supplements ON supplements.import_id = imports.id "
            "WHERE " + " AND ".join(conditions)
        )
        if query:
            order_sql = (
                f"CASE WHEN {quote} LIKE :query ESCAPE '\\' THEN 0 "
                f"WHEN {comment} LIKE :query ESCAPE '\\' THEN 1 "
                f"WHEN ({title} LIKE :query ESCAPE '\\' OR {authors} LIKE :query ESCAPE '\\') THEN 2 "
                f"WHEN {page_label} LIKE :query ESCAPE '\\' THEN 3 ELSE 4 END, "
                "COALESCE(annotations.reviewed_at_ms, 0) DESC, annotations.updated_at DESC, annotations.id"
            )
        else:
            order_sql = (
                "COALESCE(annotations.reviewed_at_ms, 0) DESC, annotations.updated_at DESC, annotations.id"
            )
        with self.connect() as db:
            total = int(db.execute(f"SELECT COUNT(*) {from_sql}", parameters).fetchone()[0])
            rows = db.execute(
                f"""SELECT annotations.id AS annotation_id,
                              annotations.source_capture_id AS capture_id,
                              pages.id AS page_id,
                              pages.source_page_id AS source_page_id,
                              books.isbn13 AS isbn13,
                              books.title AS title,
                              books.authors_json AS authors_json,
                              imports.manifest_json AS manifest_json,
                              supplements.source_kind AS supplement_kind,
                              supplements.get_date AS supplement_date,
                              annotations.highlight_quote AS quote,
                              annotations.page_label AS page_label,
                              annotations.comment AS comment,
                              {review_state} AS review_state,
                              annotations.reviewed_at_ms AS reviewed_at_ms,
                              annotations.combined_from_json AS combined_from_json
                       {from_sql}
                       ORDER BY {order_sql}
                       LIMIT :limit OFFSET :offset""",
                parameters,
            ).fetchall()

        results: list[dict[str, Any]] = []
        for row in rows:
            try:
                parsed_authors = json.loads(row["authors_json"] or "[]")
            except (TypeError, json.JSONDecodeError):
                parsed_authors = []
            authors_list = [item for item in parsed_authors if isinstance(item, str)] if isinstance(parsed_authors, list) else []
            supplement = (
                (row["supplement_kind"], row["supplement_date"])
                if row["supplement_kind"] and row["supplement_date"] else None
            )
            provenance = _manifest_provenance(row["manifest_json"], supplement)
            page_fields = self._shelf_page_fields(row["page_label"], row["combined_from_json"])
            results.append(
                {
                    "annotationId": row["annotation_id"],
                    "captureId": row["capture_id"],
                    "pageId": row["page_id"],
                    "sourcePageId": row["source_page_id"],
                    "isbn13": row["isbn13"],
                    "title": row["title"],
                    "authors": authors_list,
                    "quote": row["quote"],
                    "pageLabel": row["page_label"],
                    "comment": row["comment"],
                    "reviewState": row["review_state"],
                    "reviewedAtMs": row["reviewed_at_ms"],
                    **page_fields,
                    **provenance,
                }
            )
        return results, total

    _APPROVED_QUOTE_FROM = (
        "FROM annotations "
        "JOIN pages ON pages.id = annotations.page_id "
        "JOIN books ON books.id = pages.book_id "
        "JOIN imports ON imports.id = books.import_id "
        "LEFT JOIN import_provenance_supplements AS supplements ON supplements.import_id = imports.id "
        "WHERE TRIM(COALESCE(annotations.highlight_quote, '')) <> '' "
        "AND annotations.merged_into_id IS NULL AND imports.deleted_at_ms IS NULL AND {live} "
        "AND (CASE WHEN annotations.selected_region_json IS NOT NULL "
        "THEN annotations.review_state ELSE pages.status END) = 'APPROVED'"
    )

    def _approved_quote_from(self) -> str:
        return self._APPROVED_QUOTE_FROM.format(live=live_annotation_sql("annotations"))

    def provenance_supplements_needed(self) -> list[dict[str, Any]]:
        """Packages whose approved quotes carry a derived (schema-1) provenance (REV-47).

        One row per live import; ``supplemented`` rows keep their stored values so they can be
        corrected again. Only counts and book labels are returned (no paths).
        """
        with self.connect() as db:
            rows = db.execute(
                f"""SELECT imports.id AS import_id, imports.package_id AS package_id,
                           imports.manifest_json AS manifest_json,
                           MIN(books.isbn13) AS isbn13, MIN(books.title) AS title,
                           COUNT(annotations.id) AS quote_count,
                           supplements.source_kind AS supplement_kind,
                           supplements.get_date AS supplement_date
                    {self._approved_quote_from()}
                    GROUP BY imports.id ORDER BY imports.imported_at, imports.id"""
            ).fetchall()
        result: list[dict[str, Any]] = []
        for row in rows:
            if not _manifest_provenance(row["manifest_json"]).get("provenanceDerived"):
                continue
            supplement = None
            if row["supplement_kind"] and row["supplement_date"]:
                supplement = {"sourceKind": row["supplement_kind"], "getDate": row["supplement_date"]}
            result.append({
                "importId": row["import_id"],
                "packageId": row["package_id"],
                "isbn13": row["isbn13"],
                "title": row["title"],
                "quoteCount": int(row["quote_count"]),
                "supplemented": supplement is not None,
                "supplement": supplement,
            })
        return result

    def set_provenance_supplement(
        self, import_id: str, source_kind: object, acquired_date: object
    ) -> dict[str, Any] | None:
        """Store (or replace) the supplement of one import. None when the import is missing or trashed.

        Raises ValueError (Japanese message) for an invalid form (REV-46) and LookupError when the
        import has no derived provenance to supplement. Nothing is written in either case.
        """
        kind, get_date = validate_provenance_supplement(source_kind, acquired_date)
        with self.connect() as db:
            row = db.execute(
                "SELECT manifest_json FROM imports WHERE id=? AND deleted_at_ms IS NULL", (import_id,)
            ).fetchone()
            if row is None:
                return None
            if not _manifest_provenance(row["manifest_json"]).get("provenanceDerived"):
                raise LookupError("この取り込みには、補足が必要な入手情報はありません")
            db.execute(
                "INSERT INTO import_provenance_supplements(import_id, source_kind, get_date, supplemented_at) "
                "VALUES(?,?,?,?) ON CONFLICT(import_id) DO UPDATE SET source_kind=excluded.source_kind, "
                "get_date=excluded.get_date, supplemented_at=excluded.supplemented_at",
                (import_id, kind, get_date, now_iso()),
            )
            first = db.execute(
                f"SELECT annotations.id {self._approved_quote_from()} AND imports.id=? "
                "ORDER BY annotations.id LIMIT 1",
                (import_id,),
            ).fetchone()
        return {
            "importId": import_id,
            "sourceKind": kind,
            "getDate": get_date,
            "annotationId": first[0] if first else None,
        }

    @staticmethod
    def _shelf_page_fields(page_label: object, combined_from_json: object) -> dict[str, Any]:
        """Shelf-facing page fields for a range label.

        The Desktop Shelf bridge only accepts a plain positive integer ``pageLabel`` (anything else
        stays ``pending-location``), so a range such as ``12–13`` (a combined quote, or an ordinary
        label like ``110-112``) is exposed to it as its start page ``12``. The original label and
        the numeric range are kept in additional fields. Single and non-range labels are untouched.
        """
        if combined_from_json:
            page_range = parse_page_range(page_label)
        else:
            page_range = parse_ordinary_page_range(page_label)
        if page_range is None:
            return {}
        return {
            "pageLabel": str(page_range[0]),
            "pageLabelDisplay": page_label,
            "pageStart": page_range[0],
            "pageEnd": page_range[1],
        }

    def _capture_rows(self, db: sqlite3.Connection, ids: list[str] | None = None) -> list[dict[str, Any]]:
        """Capture annotations with book identity and the quote the review screen would show."""
        sql = (
            "SELECT annotations.*, pages.ocr_orientation_override AS ocr_override, pages.status AS page_status, "
            "books.isbn13 AS isbn13, books.title AS book_title, books.orientation AS book_orientation "
            "FROM annotations JOIN pages ON pages.id=annotations.page_id JOIN books ON books.id=pages.book_id "
            "WHERE annotations.selected_region_json IS NOT NULL AND " + live_annotation_sql("annotations")
        )
        parameters: list[Any] = []
        if ids is not None:
            sql += f" AND annotations.id IN ({','.join('?' for _ in ids)})"
            parameters = list(ids)
        sql += " ORDER BY annotations.created_at, annotations.rowid"
        rows: list[dict[str, Any]] = []
        for raw in db.execute(sql, parameters).fetchall():
            row = dict(raw)
            quote = str(row["highlight_quote"] or "")
            if not quote.strip():
                try:
                    capture_ocr = json.loads(row.get("capture_ocr_json") or "{}")
                except (TypeError, json.JSONDecodeError):
                    capture_ocr = {}
                regions = capture_ocr.get("regions", []) if isinstance(capture_ocr, dict) else []
                book_orientation = row["book_orientation"] if row["book_orientation"] in {"VERTICAL", "HORIZONTAL"} else None
                orientation = resolve_ocr_orientation(str(row["ocr_override"] or "AUTO"), book_orientation, regions)
                quote = capture_ocr_candidates(regions, orientation)["quote"]
            row["quote"] = quote
            row["book_key"] = book_key(row["isbn13"], row["source_book_id"])
            rows.append(row)
        return rows

    def combine_candidates(self) -> list[dict[str, Any]]:
        """Suggested groups of captures spanning consecutive pages of one book (read-only)."""
        with self.connect() as db:
            rows = self._capture_rows(db)
        return find_combine_candidates(rows)

    def combine_captures(self, ids: list[str]) -> dict[str, Any]:
        """Create one merged capture from ordered, page-consecutive captures; sources are hidden.

        The merged row lives on the first source's page (same image, rectangle and import) so the
        review, approval and Shelf flows treat it like any other capture. Raises CombineError.
        """
        if not isinstance(ids, list) or not all(isinstance(item, str) and item for item in ids):
            raise CombineError(422, MSG_NOT_FOUND)
        if len(set(ids)) != len(ids):
            raise CombineError(422, MSG_DUPLICATE)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            by_id = {row["id"]: row for row in self._capture_rows(db, ids)}
            if any(item not in by_id for item in ids):
                raise CombineError(404, MSG_NOT_FOUND)
            ordered = [by_id[item] for item in ids]
            plan = plan_combination(ordered)
            first = ordered[0]
            merged_id = str(uuid.uuid4())
            now = now_iso()
            db.execute(
                """INSERT INTO annotations(
                       id, page_id, source_annotation_id, geometry_json, highlight_quote, sentence_before,
                       sentence_after, page_label, chapter_label, comment, created_at, source_capture_id,
                       source_book_id, selected_region_json, capture_ocr_json, phone_comment, review_state,
                       reviewed_at_ms, merged_into_id, combined_from_json, updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    merged_id, first["page_id"], first["source_annotation_id"], first["geometry_json"],
                    plan["highlight_quote"], plan["sentence_before"], plan["sentence_after"], plan["page_label"],
                    plan["chapter_label"], plan["comment"], first["created_at"], first["source_capture_id"],
                    first["source_book_id"], first["selected_region_json"], "{}", plan["phone_comment"],
                    "NEEDS_REVIEW", None, None, json.dumps(ids), now,
                ),
            )
            db.execute(
                f"UPDATE annotations SET merged_into_id=?, updated_at=? WHERE id IN ({','.join('?' for _ in ids)})",
                (merged_id, now, *ids),
            )
        return {
            "id": merged_id,
            "pageId": first["page_id"],
            "pageLabel": plan["page_label"],
            "pageStart": plan["pageStart"],
            "pageEnd": plan["pageEnd"],
            "quote": plan["highlight_quote"],
            "combinedFrom": list(ids),
        }

    def uncombine_capture(self, merged_id: str) -> dict[str, Any] | None:
        """Restore the sources of a merged capture and delete it. None if it does not exist."""
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT page_id, review_state, approved_once, combined_from_json FROM annotations WHERE id=? AND "
                + live_annotation_sql("annotations"),
                (merged_id,),
            ).fetchone()
            if row is None:
                return None
            if not row["combined_from_json"]:
                raise CombineError(409, MSG_NOT_COMBINED)
            if row["review_state"] == "APPROVED":
                raise CombineError(409, MSG_UNCOMBINE_APPROVED)
            if row["approved_once"]:
                raise CombineError(409, MSG_UNCOMBINE_WAS_APPROVED)
            restored = [
                item["id"]
                for item in db.execute(
                    "SELECT id FROM annotations WHERE merged_into_id=? ORDER BY created_at, rowid", (merged_id,)
                ).fetchall()
            ]
            db.execute("UPDATE annotations SET merged_into_id=NULL, updated_at=? WHERE merged_into_id=?", (now_iso(), merged_id))
            db.execute("DELETE FROM annotations WHERE id=?", (merged_id,))
        return {"restored": restored, "pageId": row["page_id"]}

    def publication_rows(self, isbn13: str) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
        with self.connect() as db:
            book = db.execute(
                "SELECT books.* FROM books JOIN imports ON imports.id=books.import_id "
                "WHERE books.isbn13=? AND imports.deleted_at_ms IS NULL ORDER BY books.rowid DESC LIMIT 1",
                (isbn13,),
            ).fetchone()
            if book is None:
                return None
            rows = db.execute(
                """SELECT annotations.*, pages.source_page_id
                   FROM annotations JOIN pages ON pages.id=annotations.page_id
                   WHERE pages.book_id=? AND pages.status='APPROVED' AND annotations.merged_into_id IS NULL
                     AND """ + live_annotation_sql("annotations") + """
                   ORDER BY annotations.reviewed_at_ms, annotations.id""",
                (book["id"],),
            ).fetchall()
        return dict(book), [dict(row) for row in rows]

    # ------------------------------------------------------------------
    # Trash (soft delete). Visibility rules live in trash.py; every query above applies them.
    # ------------------------------------------------------------------

    @staticmethod
    def _approved(row: sqlite3.Row | dict[str, Any]) -> bool:
        """Same notion of "approved" as search_quotes: capture rows use their own state, legacy rows the page's."""
        if row["selected_region_json"] is not None:
            return row["review_state"] == "APPROVED"
        return row["page_status"] == "APPROVED"

    @staticmethod
    def _page_scope(kind: str, item_id: str, *, include_trashed_pages: bool) -> tuple[str, tuple[str, ...]]:
        """SQL (over alias ``a`` = annotations) selecting the annotations that belong to a page/import."""
        if kind == "page":
            return "a.page_id=?", (item_id,)
        trashed = "" if include_trashed_pages else " AND pages.deleted_at_ms IS NULL"
        return (
            "a.page_id IN (SELECT pages.id FROM pages JOIN books ON books.id=pages.book_id "
            f"WHERE books.import_id=?{trashed})",
            (item_id,),
        )

    def _scope_counts(self, db: sqlite3.Connection, kind: str, item_id: str) -> dict[str, int]:
        """Children that would be (or were) hidden together with the item, not counting ones trashed earlier."""
        if kind == "annotation":
            rows = db.execute(
                "SELECT a.review_state, a.selected_region_json, p.status AS page_status "
                "FROM annotations a JOIN pages p ON p.id=a.page_id WHERE a.id=?",
                (item_id,),
            ).fetchall()
            pages = 0
        else:
            scope, parameters = self._page_scope(kind, item_id, include_trashed_pages=False)
            rows = db.execute(
                "SELECT a.review_state, a.selected_region_json, p.status AS page_status "
                "FROM annotations a JOIN pages p ON p.id=a.page_id "
                f"WHERE {scope} AND a.deleted_at_ms IS NULL AND a.merged_into_id IS NULL",
                parameters,
            ).fetchall()
            if kind == "page":
                pages = 1
            else:
                pages = int(
                    db.execute(
                        "SELECT COUNT(*) FROM pages JOIN books ON books.id=pages.book_id "
                        "WHERE books.import_id=? AND pages.deleted_at_ms IS NULL",
                        (item_id,),
                    ).fetchone()[0]
                )
        return {
            "pages": pages,
            "annotations": len(rows),
            "approvedAnnotations": sum(1 for row in rows if self._approved(row)),
        }

    @staticmethod
    def _merge_involved(db: sqlite3.Connection, kind: str, item_id: str) -> bool:
        """True when a page/import holds a merged row or a merge source (trashed rows included)."""
        scope, parameters = Workspace._page_scope(kind, item_id, include_trashed_pages=True)
        return db.execute(
            f"SELECT 1 FROM annotations a WHERE {scope} AND (a.merged_into_id IS NOT NULL OR a.combined_from_json IS NOT NULL) LIMIT 1",
            parameters,
        ).fetchone() is not None

    @staticmethod
    def _resync_page_status(db: sqlite3.Connection, page_id: str) -> None:
        """Keep a reviewed capture page's status in line with its live captures after a delete/restore."""
        page = db.execute("SELECT status FROM pages WHERE id=?", (page_id,)).fetchone()
        if page is None or page["status"] not in {"NEEDS_REVIEW", "APPROVED"}:
            return
        states = [
            row["review_state"]
            for row in db.execute(
                "SELECT review_state FROM annotations WHERE page_id=? AND selected_region_json IS NOT NULL "
                "AND merged_into_id IS NULL AND deleted_at_ms IS NULL",
                (page_id,),
            ).fetchall()
        ]
        # A page edit (regions/orientation) clears reviewed_at_ms; such a quote must be re-approved,
        # so restoring it never promotes the page back to APPROVED on its own.
        unreviewed = db.execute(
            "SELECT 1 FROM annotations WHERE page_id=? AND selected_region_json IS NOT NULL "
            "AND merged_into_id IS NULL AND deleted_at_ms IS NULL AND reviewed_at_ms IS NULL LIMIT 1",
            (page_id,),
        ).fetchone()
        if not states:
            return
        target = "APPROVED" if all(state == "APPROVED" for state in states) and not unreviewed else "NEEDS_REVIEW"
        if target != page["status"]:
            db.execute("UPDATE pages SET status=?, updated_at=? WHERE id=?", (target, now_iso(), page_id))

    def _require_kind(self, kind: str) -> None:
        if kind not in TRASH_KINDS:
            raise TrashError(404, MSG_TRASH_NOT_FOUND)

    def soft_delete(self, kind: str, item_id: str, now_ms: int, confirm_approved: bool = False) -> dict[str, Any]:
        """Move a quote, page or import to the trash. Nothing is removed; ``restore_trash`` undoes it.

        Raises TrashError: 404 (missing or already trashed), 409 (running OCR, merge involvement,
        approved content without ``confirm_approved``).
        """
        self._require_kind(kind)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if kind == "annotation":
                row = db.execute(
                    "SELECT annotations.*, pages.status AS page_status FROM annotations "
                    "JOIN pages ON pages.id=annotations.page_id WHERE annotations.id=? AND "
                    + live_annotation_sql("annotations"),
                    (item_id,),
                ).fetchone()
                if row is None:
                    raise TrashError(404, MSG_TRASH_NOT_FOUND)
                if row["merged_into_id"]:
                    raise TrashError(409, MSG_MERGE_SOURCE)
                if row["page_status"] == "RUNNING":
                    raise TrashError(409, MSG_RUNNING)
                page_id = row["page_id"]
                table = "annotations"
            elif kind == "page":
                row = db.execute(
                    "SELECT pages.* FROM pages WHERE pages.id=? AND " + live_page_sql("pages"), (item_id,)
                ).fetchone()
                if row is None:
                    raise TrashError(404, MSG_TRASH_NOT_FOUND)
                if row["status"] == "RUNNING":
                    raise TrashError(409, MSG_RUNNING)
                page_id = None
                table = "pages"
            else:
                row = db.execute(
                    "SELECT id FROM imports WHERE id=? AND deleted_at_ms IS NULL", (item_id,)
                ).fetchone()
                if row is None:
                    raise TrashError(404, MSG_TRASH_NOT_FOUND)
                if db.execute(
                    "SELECT 1 FROM pages JOIN books ON books.id=pages.book_id "
                    "WHERE books.import_id=? AND pages.status='RUNNING' LIMIT 1",
                    (item_id,),
                ).fetchone():
                    raise TrashError(409, MSG_RUNNING)
                page_id = None
                table = "imports"
            if kind != "annotation" and self._merge_involved(db, kind, item_id):
                raise TrashError(409, MSG_MERGE_INVOLVED)
            counts = self._scope_counts(db, kind, item_id)
            if counts["approvedAnnotations"] and not confirm_approved:
                raise TrashError(409, MSG_APPROVED_CONFIRM)
            db.execute(f"UPDATE {table} SET deleted_at_ms=? WHERE id=?", (now_ms, item_id))
            if page_id is not None:
                self._resync_page_status(db, page_id)
        return {"type": kind, "id": item_id, "deletedAtMs": now_ms, "counts": counts}

    def _trashed_row(self, db: sqlite3.Connection, kind: str, item_id: str) -> sqlite3.Row:
        """The row of an item that carries its own trash mark; 404 if absent, 409 if not trashed or its parent is."""
        table = {"annotation": "annotations", "page": "pages", "import": "imports"}[kind]
        row = db.execute(f"SELECT * FROM {table} WHERE id=?", (item_id,)).fetchone()
        if row is None:
            raise TrashError(404, MSG_TRASH_NOT_FOUND)
        if row["deleted_at_ms"] is None:
            raise TrashError(409, MSG_NOT_TRASHED)
        return row

    def _require_live_parent(self, db: sqlite3.Connection, kind: str, row: sqlite3.Row) -> None:
        if kind == "annotation":
            parent = db.execute(
                "SELECT 1 FROM pages WHERE id=? AND " + live_page_sql("pages"), (row["page_id"],)
            ).fetchone()
        elif kind == "page":
            parent = db.execute(
                "SELECT 1 FROM books JOIN imports ON imports.id=books.import_id "
                "WHERE books.id=? AND imports.deleted_at_ms IS NULL",
                (row["book_id"],),
            ).fetchone()
        else:
            return
        if parent is None:
            raise TrashError(409, MSG_PARENT_TRASHED)

    def restore_trash(self, kind: str, item_id: str) -> dict[str, Any]:
        """Clear the item's own trash mark. Children trashed on their own earlier keep their marks."""
        self._require_kind(kind)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._trashed_row(db, kind, item_id)
            self._require_live_parent(db, kind, row)
            table = {"annotation": "annotations", "page": "pages", "import": "imports"}[kind]
            db.execute(f"UPDATE {table} SET deleted_at_ms=NULL WHERE id=?", (item_id,))
            if kind == "annotation":
                self._resync_page_status(db, row["page_id"])
            counts = self._scope_counts(db, kind, item_id)
        return {"type": kind, "id": item_id, "counts": counts}

    def list_trash(self) -> list[dict[str, Any]]:
        """Items carrying their own trash mark whose parent is not itself trashed (newest first).

        Children hidden only because a parent is trashed are not listed; they are counted in the parent.
        """
        items: list[dict[str, Any]] = []
        with self.connect() as db:
            for row in db.execute(
                """SELECT imports.id, imports.source_name, imports.deleted_at_ms, books.title, books.isbn13
                   FROM imports LEFT JOIN books ON books.import_id=imports.id
                   WHERE imports.deleted_at_ms IS NOT NULL
                   GROUP BY imports.id"""
            ).fetchall():
                items.append(
                    {
                        "type": "import",
                        "id": row["id"],
                        "title": row["title"] or (f"ISBN {row['isbn13']}" if row["isbn13"] else ""),
                        "sourceName": row["source_name"],
                        "pageLabel": "",
                        "quote": "",
                        "deletedAtMs": row["deleted_at_ms"],
                        "counts": self._scope_counts(db, "import", row["id"]),
                    }
                )
            for row in db.execute(
                """SELECT pages.id, pages.source_page_id, pages.deleted_at_ms, books.title, books.isbn13,
                          (SELECT page_label FROM annotations WHERE page_id=pages.id AND merged_into_id IS NULL
                           AND deleted_at_ms IS NULL ORDER BY id LIMIT 1) AS page_label
                   FROM pages JOIN books ON books.id=pages.book_id JOIN imports ON imports.id=books.import_id
                   WHERE pages.deleted_at_ms IS NOT NULL AND imports.deleted_at_ms IS NULL"""
            ).fetchall():
                items.append(
                    {
                        "type": "page",
                        "id": row["id"],
                        "title": row["title"] or (f"ISBN {row['isbn13']}" if row["isbn13"] else ""),
                        "sourcePageId": row["source_page_id"],
                        "pageLabel": row["page_label"] or "",
                        "quote": "",
                        "deletedAtMs": row["deleted_at_ms"],
                        "counts": self._scope_counts(db, "page", row["id"]),
                    }
                )
            for row in db.execute(
                """SELECT annotations.id, annotations.highlight_quote, annotations.page_label,
                          annotations.deleted_at_ms, annotations.combined_from_json, books.title, books.isbn13
                   FROM annotations JOIN pages ON pages.id=annotations.page_id
                   JOIN books ON books.id=pages.book_id
                   WHERE annotations.deleted_at_ms IS NOT NULL AND """ + live_page_sql("pages")
            ).fetchall():
                items.append(
                    {
                        "type": "annotation",
                        "id": row["id"],
                        "title": row["title"] or (f"ISBN {row['isbn13']}" if row["isbn13"] else ""),
                        "pageLabel": row["page_label"] or "",
                        "quote": (row["highlight_quote"] or "")[:200],
                        "merged": bool(row["combined_from_json"]),
                        "deletedAtMs": row["deleted_at_ms"],
                        "counts": self._scope_counts(db, "annotation", row["id"]),
                    }
                )
        items.sort(key=lambda item: (-int(item["deletedAtMs"] or 0), item["type"], item["id"]))
        return items

    @staticmethod
    def _resolve(path_text: object) -> Path | None:
        try:
            return Path(str(path_text)).resolve()
        except (OSError, RuntimeError, ValueError):
            return None

    @staticmethod
    def _valid_import_root(root_text: object, import_id: str, imports_root: Path) -> Path | None:
        """The import directory if it is exactly ``<imports_root>/<import_id>`` (resolved, not a link)."""
        try:
            if Path(str(root_text)).is_symlink():
                return None
            root = Path(str(root_text)).resolve()
            base = imports_root.resolve()
        except (OSError, RuntimeError, ValueError):
            return None
        if root.parent != base or root.name != import_id:
            return None
        return root

    @staticmethod
    def _declared_source_paths(manifest_json: object, root: Path) -> set[Path]:
        """Files the manifest declares as canonical source files (``source.files[].path``)."""
        try:
            manifest = json.loads(manifest_json) if isinstance(manifest_json, str) else {}
        except (TypeError, json.JSONDecodeError):
            return set()
        source = manifest.get("source") if isinstance(manifest, dict) else None
        files = source.get("files") if isinstance(source, dict) else None
        declared: set[Path] = set()
        for item in files if isinstance(files, list) else []:
            if isinstance(item, dict) and isinstance(item.get("path"), str):
                resolved = Workspace._resolve(root.joinpath(*item["path"].split("/")))
                if resolved is not None:
                    declared.add(resolved)
        return declared

    @staticmethod
    def _remove_page_files(
        candidates: list[str], root: Path | None, keep: set[Path]
    ) -> tuple[int, int]:
        """Unlink page files that lie strictly inside the owning import and are referenced nowhere else.

        Returns (removed, failed). Refused/skipped files (outside the import, links, still referenced)
        are logged and counted as neither.
        """
        removed = failed = 0
        if root is None:
            return removed, failed
        for text in dict.fromkeys(text for text in candidates if text):
            path = Path(str(text))
            try:
                if path.is_symlink():
                    LOGGER.warning("refusing to delete a symbolic link: %s", path.name)
                    continue
            except OSError:
                continue
            resolved = Workspace._resolve(text)
            if resolved is None or root not in resolved.parents:
                LOGGER.warning("refusing to delete a file outside its import directory: %s", path.name)
                continue
            if resolved in keep:
                LOGGER.info("keeping %s: it is still referenced", resolved.name)
                continue
            try:
                if resolved.is_file():
                    resolved.unlink()
                    removed += 1
            except OSError:
                failed += 1
                LOGGER.warning("could not remove %s", resolved.name, exc_info=True)
        return removed, failed

    @staticmethod
    def _remove_import_dir(root: Path | None) -> tuple[int, int]:
        """Remove a validated import directory; returns (removed, failed) file counts."""
        if root is None or not root.is_dir():
            if root is None:
                LOGGER.warning("refusing to delete an import directory that is not <imports>/<import id>")
            return 0, 0
        total = sum(len(names) for _, _, names in os.walk(root))
        shutil.rmtree(root, ignore_errors=True)
        remaining = sum(len(names) for _, _, names in os.walk(root)) if root.exists() else 0
        if remaining:
            LOGGER.warning("could not fully remove import directory %s", root.name)
        return total - remaining, remaining

    def sweep_orphan_imports(self, imports_root: Path, *, min_age_seconds: float = ORPHAN_MIN_AGE_SECONDS) -> int:
        """Non-destructive startup tidy-up: move old orphan import directories into ``.orphaned``.

        A directory counts as an orphan when it is a direct child named like an import id and no
        ``imports`` row has that id. Nothing is ever deleted here: orphans are renamed to
        ``<imports_root>/.orphaned/<name>`` (numeric suffix on a clash) and logged. A human or a later
        feature decides whether ``.orphaned`` is ever emptied; this code never does.

        Skipped on purpose: directories (or their direct children) modified within ``min_age_seconds``
        (another process may be mid-import, before its row exists), symlinks/junctions, files, names that
        are not import ids, and everything when the table has no rows at all while import-like
        directories exist (an empty, replaced or restored database; only a warning is logged).
        Returns the number of directories moved.
        """
        try:
            base = imports_root.resolve()
            entries = [entry for entry in base.iterdir() if IMPORT_DIR_NAME.fullmatch(entry.name)] if base.is_dir() else []
        except OSError:
            return 0
        if not entries:
            return 0
        with self.connect() as db:
            known = {row[0] for row in db.execute("SELECT id FROM imports")}
        if not known:
            LOGGER.warning(
                "imports table is empty but %d import-like directories exist; leaving them untouched", len(entries)
            )
            return 0
        cutoff = time.time() - min_age_seconds
        moved = 0
        for entry in entries:
            if entry.name in known:
                continue
            try:
                if entry.is_symlink() or not entry.is_dir():
                    continue
                resolved = entry.resolve()
                if resolved.parent != base or resolved.name != entry.name:
                    continue  # junction or other redirect
                newest = max([resolved.stat().st_mtime, *(child.stat().st_mtime for child in resolved.iterdir())])
                if newest > cutoff:
                    continue
                orphaned = base / ORPHAN_DIRNAME
                orphaned.mkdir(exist_ok=True)
                target = orphaned / entry.name
                suffix = 1
                while target.exists():
                    target = orphaned / f"{entry.name}.{suffix}"
                    suffix += 1
                resolved.rename(target)
            except OSError:
                LOGGER.warning("could not move orphan import directory %s", entry.name, exc_info=True)
                continue
            LOGGER.info("moved orphan import directory %s to %s/%s", entry.name, ORPHAN_DIRNAME, target.name)
            moved += 1
        return moved

    def purge_trash(self, kind: str, item_id: str, allowed_root: Path) -> dict[str, Any]:
        """Permanently delete an item that is in the trash (rows, then files strictly inside ``allowed_root``).

        Files are removed after the commit and never outside ``allowed_root`` (the workspace import
        directory); OSErrors are logged, not raised. Purging a merged row releases its hidden sources.
        """
        self._require_kind(kind)
        removed = failed = 0
        page_files: tuple[list[str], Path | None, set[Path]] | None = None
        import_root: Path | None = None
        imports_root = allowed_root
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._trashed_row(db, kind, item_id)
            if kind != "import":
                try:
                    self._require_live_parent(db, kind, row)
                except TrashError as exc:
                    raise TrashError(409, MSG_NOT_IN_TRASH) from exc
            counts = self._scope_counts(db, kind, item_id)
            if kind == "annotation":
                if row["merged_into_id"] or db.execute(
                    "SELECT 1 FROM annotations WHERE id<>? AND combined_from_json LIKE ? LIMIT 1",
                    (item_id, f'%"{item_id}"%'),
                ).fetchone():
                    raise TrashError(409, MSG_MERGE_SOURCE_PURGE)
                if row["combined_from_json"]:
                    db.execute(
                        "UPDATE annotations SET merged_into_id=NULL, updated_at=? WHERE merged_into_id=?",
                        (now_iso(), item_id),
                    )
                db.execute("DELETE FROM annotations WHERE id=?", (item_id,))
                self._resync_page_status(db, row["page_id"])
            elif kind == "page":
                if self._merge_involved(db, "page", item_id):
                    raise TrashError(409, MSG_MERGE_INVOLVED)
                owner = db.execute(
                    "SELECT imports.id, imports.root_path, imports.manifest_json FROM pages "
                    "JOIN books ON books.id=pages.book_id JOIN imports ON imports.id=books.import_id "
                    "WHERE pages.id=?",
                    (item_id,),
                ).fetchone()
                root = self._valid_import_root(owner["root_path"], owner["id"], imports_root) if owner else None
                keep: set[Path] = set()
                if root is not None:
                    keep |= self._declared_source_paths(owner["manifest_json"], root)
                    for other in db.execute(
                        "SELECT image_path, original_image_path FROM pages WHERE id<>?", (item_id,)
                    ).fetchall():
                        for text in (other["image_path"], other["original_image_path"]):
                            resolved = self._resolve(text) if text else None
                            if resolved is not None:
                                keep.add(resolved)
                page_files = ([row["image_path"], row["original_image_path"]], root, keep)
                db.execute("DELETE FROM pages WHERE id=?", (item_id,))
            else:
                if self._merge_involved(db, "import", item_id):
                    raise TrashError(409, MSG_MERGE_INVOLVED)
                import_root = self._valid_import_root(row["root_path"], item_id, imports_root)
                db.execute("DELETE FROM imports WHERE id=?", (item_id,))
        if page_files is not None:
            removed, failed = self._remove_page_files(*page_files)
        elif kind == "import":
            removed, failed = self._remove_import_dir(import_root)
        return {
            "type": kind,
            "id": item_id,
            "counts": counts,
            "filesRemoved": removed,
            "filesFailed": failed,
        }
