"""Reviewer import for the MAGICAP v3.1 Capture Bundle (PROVISIONAL).

Status: provisional. The shared v3.1 contract (docs/magicap-bundle-contract-v3.1.md)
is not yet approved cross-product; this importer exists because the Product
Owner explicitly instructed Reviewer support ahead of that approval. Do not treat
it as an accepted public contract.

Routing: a file is a Bundle only when its root ``manifest.json`` has
``format == "maginalia-capture-bundle"``; the filename suffix never decides.
Every child is validated by the unchanged ``MagicapImporter`` v3 path and each
child becomes its own ``imports`` row plus one ``books`` row. Import is
all-or-nothing: every child is validated and extracted before one SQLite
transaction inserts them all, and any failure removes every extracted directory.

Known limit: the Bundle ID is not stored durably (that needs a DB schema change
owned elsewhere), so replay protection relies on the per-package ``packageId``
uniqueness that ``MagicapImporter`` already enforces.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
import sqlite3
import stat
import tempfile
import unicodedata
import uuid
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

from .db import Workspace
from .importer import (
    MAGICAP_CAPTURE_PATH,
    MAGICAP_SAFE_ID,
    BundleValidationError,
    DuplicateCapturePackageError,
    ImportLimits,
    MagicapImporter,
    UnsupportedCapturePackageVersion,
)
from .schema import ContractValidationError, validate_contract

BUNDLE_FORMAT = "maginalia-capture-bundle"
BUNDLE_VERSION = "3.1"
BUNDLE_SCHEMA = "magicap-bundle-v3.1-manifest.schema.json"
MAX_JSON_BYTES = 1024 * 1024
CHUNK_BYTES = 64 * 1024
ALLOWED_METHODS = {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}
_WINDOWS_DEVICE = re.compile(
    r"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", re.IGNORECASE
)


class BundleV31ValidationError(BundleValidationError):
    """The Bundle or one child is invalid; nothing was imported."""


def _fail(message: str) -> None:
    raise BundleV31ValidationError(message)


def peek_is_bundle_v31(zip_path: Path) -> bool:
    """Cheap, non-raising check of the root manifest ``format`` (never the filename)."""
    try:
        with zipfile.ZipFile(zip_path) as archive:
            info = archive.getinfo("manifest.json")
            if info.file_size > MAX_JSON_BYTES or info.compress_type not in ALLOWED_METHODS:
                return False
            value = json.loads(archive.read(info).decode("utf-8-sig"))
    except (KeyError, OSError, ValueError, RuntimeError, EOFError, NotImplementedError, zipfile.BadZipFile):
        return False
    return isinstance(value, dict) and value.get("format") == BUNDLE_FORMAT


def _object_hook(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            _fail(f"duplicate JSON object key: {key!r}")
        result[key] = value
    return result


def _reject_constant(value: str) -> None:
    _fail(f"non-finite JSON number is not allowed: {value}")


def _finite_float(value: str) -> float:
    parsed = float(value)
    if not math.isfinite(parsed):
        _fail("non-finite JSON number is not allowed")
    return parsed


def _check_strings(value: Any) -> None:
    if isinstance(value, str):
        try:
            value.encode("utf-8", "strict")
        except UnicodeEncodeError as exc:
            raise BundleV31ValidationError("JSON contains an unpaired surrogate") from exc
    elif isinstance(value, list):
        for item in value:
            _check_strings(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            _check_strings(key)
            _check_strings(item)


def _strict_json(data: bytes, label: str) -> Any:
    try:
        text = data.decode("utf-8", "strict")
        if text.startswith("﻿"):
            _fail(f"{label} must not start with a UTF-8 byte-order mark")
        parsed = json.loads(
            text, object_pairs_hook=_object_hook, parse_constant=_reject_constant, parse_float=_finite_float
        )
        _check_strings(parsed)
    except BundleV31ValidationError:
        raise
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise BundleV31ValidationError(f"{label} must be strict UTF-8 JSON") from exc
    return parsed


def _safe_member(name: str) -> PurePosixPath:
    if not isinstance(name, str) or not name:
        _fail("ZIP member name must be a non-empty string")
    if "\\" in name or "\x00" in name or name.startswith("/"):
        _fail(f"unsafe ZIP member path: {name!r}")
    if any(ord(char) < 0x20 or ord(char) == 0x7F for char in name):
        _fail(f"control character in ZIP member path: {name!r}")
    parts = name.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        _fail(f"empty or traversal ZIP path component: {name!r}")
    for part in parts:
        if any(char in part for char in '<>"|?*') or ":" in part:
            _fail(f"Windows-illegal character in ZIP path: {name!r}")
        if part.endswith((".", " ")) or _WINDOWS_DEVICE.match(part):
            _fail(f"Windows-ambiguous or reserved ZIP path component: {name!r}")
        if len(part.encode("utf-16-le", "strict")) // 2 > 255:
            _fail(f"ZIP path component exceeds the portable name limit: {name!r}")
    return PurePosixPath(*parts)


def _alias_keys(name: str) -> set[str]:
    return {unicodedata.normalize(form, name).casefold() for form in ("NFC", "NFKC")}


def _check_member(info: zipfile.ZipInfo, limits: ImportLimits) -> None:
    original = getattr(info, "orig_filename", info.filename)
    if original != info.filename:
        _fail(f"ZIP member name was truncated or contains NUL: {original!r}")
    try:
        original.encode("utf-8", "strict")
    except UnicodeEncodeError as exc:
        raise BundleV31ValidationError("ZIP member name is not valid Unicode") from exc
    if not info.flag_bits & 0x800 and any(ord(char) > 0x7F for char in original):
        _fail(f"non-ASCII ZIP member name is not marked UTF-8: {original!r}")
    if info.compress_type not in ALLOWED_METHODS:
        _fail(
            f"unsupported ZIP compression method {info.compress_type} for {info.filename!r}; "
            "only STORED and DEFLATED are allowed"
        )
    if info.is_dir():
        _fail(f"directory ZIP entries are not allowed: {info.filename!r}")
    if info.flag_bits & 0x41:
        _fail(f"encrypted ZIP entries are not allowed: {info.filename!r}")
    if stat.S_IFMT(info.external_attr >> 16) not in {0, stat.S_IFREG} or info.external_attr & 0x400:
        _fail(f"symbolic links and special ZIP entries are not allowed: {info.filename!r}")
    if info.file_size < 0 or info.file_size > limits.max_entry_bytes:
        _fail(f"ZIP entry exceeds the per-entry size limit: {info.filename!r}")
    if info.file_size and info.compress_size == 0:
        _fail(f"invalid ZIP compression metadata: {info.filename!r}")
    if info.compress_size and info.file_size / info.compress_size > limits.max_compression_ratio:
        _fail(f"ZIP entry exceeds the compression-ratio limit: {info.filename!r}")
    _safe_member(original)


@dataclass
class _Budget:
    limits: ImportLimits
    entries: int = 0
    expanded: int = 0

    def add(self, entries: int, expanded: int) -> None:
        self.entries += entries
        self.expanded += expanded
        if self.entries > self.limits.max_entries:
            _fail("bundle exceeds the shared entry-count limit")
        if self.expanded > self.limits.max_uncompressed_bytes:
            _fail("bundle exceeds the shared expanded-size limit")


def _index(archive: zipfile.ZipFile, limits: ImportLimits, label: str) -> tuple[dict[str, zipfile.ZipInfo], int]:
    infos = archive.infolist()
    if not infos:
        _fail(f"{label} contains no ZIP entries")
    if len(infos) > limits.max_entries:
        _fail(f"{label} contains too many entries")
    by_name: dict[str, zipfile.ZipInfo] = {}
    aliases: set[str] = set()
    total = 0
    for info in infos:
        _check_member(info, limits)
        name = PurePosixPath(info.filename).as_posix()
        keys = _alias_keys(name)
        if aliases & keys:
            _fail(f"duplicate or aliased ZIP member: {info.filename!r}")
        aliases |= keys
        by_name[name] = info
        total += info.file_size
        if total > limits.max_uncompressed_bytes:
            _fail(f"{label} exceeds the expanded-size limit")
    return by_name, total


def _read_bounded(
    archive: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    *,
    cap: int,
    expected_bytes: int | None = None,
    digest: Any | None = None,
    output: Any | None = None,
) -> bytes | None:
    if info.file_size > cap:
        _fail(f"ZIP entry exceeds its bounded-read limit: {info.filename!r}")
    if expected_bytes is not None and info.file_size != expected_bytes:
        _fail(f"ZIP entry size does not match the declared size: {info.filename!r}")
    collected = bytearray() if output is None and digest is None else None
    total = 0
    try:
        with archive.open(info, "r") as source:
            while chunk := source.read(min(CHUNK_BYTES, cap - total + 1)):
                total += len(chunk)
                if total > cap or total > info.file_size:
                    _fail(f"actual ZIP entry bytes exceed the bounded metadata: {info.filename!r}")
                if collected is not None:
                    collected.extend(chunk)
                if digest is not None:
                    digest.update(chunk)
                if output is not None:
                    output.write(chunk)
    except BundleV31ValidationError:
        raise
    except (OSError, RuntimeError, zipfile.BadZipFile, EOFError, NotImplementedError) as exc:
        raise BundleV31ValidationError(f"could not safely read ZIP entry {info.filename!r}") from exc
    if total != info.file_size:
        _fail(f"actual ZIP entry size differs from central-directory metadata: {info.filename!r}")
    return bytes(collected) if collected is not None else None


def _json_entry(archive: zipfile.ZipFile, entries: dict[str, zipfile.ZipInfo], name: str) -> Any:
    info = entries.get(name)
    if info is None:
        _fail(f"required JSON member is missing: {name}")
    if info.file_size > MAX_JSON_BYTES:
        _fail(f"JSON member exceeds the JSON size limit: {name}")
    data = _read_bounded(archive, info, cap=MAX_JSON_BYTES)
    assert data is not None
    return _strict_json(data, name)


def _check_date(value: str) -> None:
    try:
        parsed = datetime.strptime(value, "%Y%m%d%H%M")
    except (TypeError, ValueError) as exc:
        raise BundleV31ValidationError("get.date must be a real YYYYMMDDHHMM calendar time") from exc
    if parsed.strftime("%Y%m%d%H%M") != value:
        _fail("get.date must be a real YYYYMMDDHHMM calendar time")


def _check_package_path(value: str) -> None:
    path = _safe_member(value)
    if len(path.parts) != 2 or path.parts[0] != "packages" or not path.name.endswith(".magicap") or path.name == ".magicap":
        _fail(f"child package path must be packages/<name>.magicap: {value!r}")


class BundleV31Importer:
    """Atomic importer for ``maginalia-capture-bundle`` 3.1 (provisional)."""

    def __init__(
        self,
        workspace: Workspace,
        imports_root: Path,
        limits: ImportLimits,
        magicap_importer: MagicapImporter | None = None,
    ) -> None:
        self.workspace = workspace
        self.imports_root = imports_root
        self.limits = limits
        self.magicap = magicap_importer or MagicapImporter(workspace, imports_root, limits)

    def import_bundle(self, zip_path: Path, source_name: str) -> list[str]:
        """Import every child or nothing. Returns import IDs in manifest order."""
        lower = source_name.casefold()
        if not (lower.endswith(".magicap") or lower.endswith(".magicap.zip")):
            _fail("Capture Bundles must use a .magicap or .magicap.zip filename")
        if zip_path.stat().st_size > self.limits.max_zip_bytes:
            _fail("outer ZIP exceeds the compressed-size limit")
        self.imports_root.mkdir(parents=True, exist_ok=True)
        destinations: list[Path] = []
        prepared: list[tuple[str, dict[str, Any], list[dict[str, Any]], Path, str]] = []
        try:
            with tempfile.TemporaryDirectory(prefix=".bundle-stage-", dir=self.imports_root) as stage:
                prepared = self._validate_all(zip_path, Path(stage), destinations)
            return self._persist_all(source_name, prepared)
        except sqlite3.IntegrityError as exc:
            self._cleanup(destinations)
            # A concurrent import won the packageId race: report it as a duplicate.
            for _, manifest, _, _, _ in prepared:
                if self.workspace.has_package_id(manifest["packageId"]):
                    raise DuplicateCapturePackageError(manifest["packageId"]) from exc
            raise
        except BaseException:
            self._cleanup(destinations)
            raise

    @staticmethod
    def _cleanup(destinations: list[Path]) -> None:
        for destination in destinations:
            shutil.rmtree(destination, ignore_errors=True)

    def _validate_all(
        self, zip_path: Path, stage: Path, destinations: list[Path]
    ) -> list[tuple[str, dict[str, Any], list[dict[str, Any]], Path, str]]:
        try:
            outer = zipfile.ZipFile(zip_path, "r")
        except (OSError, zipfile.BadZipFile) as exc:
            raise BundleV31ValidationError("bundle is not a readable, valid ZIP archive") from exc
        with outer:
            try:
                entries, outer_bytes = _index(outer, self.limits, "outer bundle")
                raw = _json_entry(outer, entries, "manifest.json")
                if not isinstance(raw, dict):
                    _fail("root manifest must be an object")
                if raw.get("format") != BUNDLE_FORMAT:
                    _fail("manifest.format is not maginalia-capture-bundle")
                if raw.get("version") != BUNDLE_VERSION:
                    raise UnsupportedCapturePackageVersion(
                        f"Unsupported Capture Bundle version: {raw.get('version')!r}"
                    )
                try:
                    validate_contract(raw, BUNDLE_SCHEMA)
                except ContractValidationError as exc:
                    raise BundleV31ValidationError(str(exc)) from exc
                packages = raw["packages"]
                self._check_outer_references(packages, entries)
                # Duplicate preflight before any extraction: reject the whole bundle.
                for package in packages:
                    if self.workspace.has_package_id(package["packageId"]):
                        raise DuplicateCapturePackageError(package["packageId"])
                budget = _Budget(self.limits)
                budget.add(len(entries), outer_bytes)
                prepared = []
                for index, package in enumerate(packages):
                    prepared.append(
                        self._validate_child(outer, entries[package["path"]], package, stage, index, budget, destinations)
                    )
                return prepared
            except (zipfile.BadZipFile, OSError, RuntimeError, EOFError) as exc:
                raise BundleV31ValidationError("bundle is not a readable, valid ZIP archive") from exc

    @staticmethod
    def _check_outer_references(packages: list[dict[str, Any]], entries: dict[str, zipfile.ZipInfo]) -> None:
        declared = {"manifest.json"}
        package_ids: set[str] = set()
        paths: set[str] = set()
        groups: set[tuple[str, str]] = set()
        capture_ids: set[str] = set()
        for package in packages:
            _check_package_path(package["path"])
            path_key = unicodedata.normalize("NFC", package["path"]).casefold()
            if path_key in paths:
                _fail(f"duplicate or aliased child package path: {package['path']!r}")
            paths.add(path_key)
            if package["packageId"] in package_ids:
                _fail(f"duplicate child packageId: {package['packageId']}")
            package_ids.add(package["packageId"])
            _check_date(package["get"]["date"])
            group = (package["bookId"], package["get"]["date"])
            if group in groups:
                _fail("duplicate exact (bookId, get.date) group")
            groups.add(group)
            for capture_id in package["captureIds"]:
                if capture_id in capture_ids:
                    _fail(f"duplicate capture ID across bundle: {capture_id}")
                capture_ids.add(capture_id)
            declared.add(package["path"])
        if set(entries) != declared:
            _fail(
                "outer ZIP members must match manifest declarations "
                f"(unexpected={sorted(set(entries) - declared)}, missing={sorted(declared - set(entries))})"
            )

    def _validate_child(
        self,
        outer: zipfile.ZipFile,
        info: zipfile.ZipInfo,
        package: dict[str, Any],
        stage: Path,
        index: int,
        budget: _Budget,
        destinations: list[Path],
    ) -> tuple[str, dict[str, Any], list[dict[str, Any]], Path, str]:
        path = package["path"]
        child_path = stage / f"child-{index}.magicap"
        digest = hashlib.sha256()
        with child_path.open("xb") as handle:
            _read_bounded(
                outer, info, cap=self.limits.max_entry_bytes,
                expected_bytes=package["sizeBytes"], digest=digest, output=handle,
            )
        if digest.hexdigest() != package["sha256"]:
            _fail(f"SHA-256 mismatch for child package: {path}")
        try:
            with zipfile.ZipFile(child_path, "r") as child:
                entries, expanded = _index(child, self.limits, path)
                budget.add(len(entries), expanded)
                inner = _json_entry(child, entries, "manifest.json")
                if not isinstance(inner, dict):
                    _fail(f"{path}: inner manifest must be an object")
                if inner.get("version") != 3 or isinstance(inner.get("version"), bool):
                    _fail(f"{path}: child must be an unchanged .magicap v3 package")
                records = []
                for name in sorted(n for n in entries if MAGICAP_CAPTURE_PATH.fullmatch(n)):
                    value = _json_entry(child, entries, name)
                    if not isinstance(value, dict):
                        _fail(f"{path}: {name} must contain an object")
                    records.append(value)
                for entry in child.infolist():  # stream everything: verifies CRC and real sizes
                    _read_bounded(child, entry, cap=self.limits.max_entry_bytes, digest=hashlib.sha256())
            self._check_agreement(path, package, inner, records)
            manifest = self.magicap._read_manifest(child_path)
            import_id = str(uuid.uuid4())
            destination = self.imports_root / import_id
            destinations.append(destination)
            checked_manifest, captures = self.magicap._validate_and_extract(child_path, destination, manifest)
            if checked_manifest != inner:
                _fail(f"{path}: inner manifest changed during validation")
            if {item["id"] for item in captures} != set(package["captureIds"]):
                _fail(f"{path}: validated inner capture IDs differ from outer manifest")
        except BundleV31ValidationError:
            raise
        except (BundleValidationError, ContractValidationError) as exc:
            raise BundleV31ValidationError(f"{path}: invalid inner v3 package: {exc}") from exc
        except (OSError, zipfile.BadZipFile, RuntimeError, EOFError) as exc:
            raise BundleV31ValidationError(f"{path}: child package is not a readable ZIP") from exc
        return import_id, checked_manifest, captures, destination, path

    @staticmethod
    def _check_agreement(path: str, package: dict[str, Any], inner: dict[str, Any], records: list[dict[str, Any]]) -> None:
        if inner.get("packageId") != package["packageId"]:
            _fail(f"{path}: outer and inner packageId differ")
        inner_get = inner.get("get")
        if not isinstance(inner_get, dict) or inner_get.get("date") != package["get"]["date"]:
            _fail(f"{path}: outer and inner get.date differ")
        if len(records) != inner.get("captureCount"):
            _fail(f"{path}: inner captureCount does not match capture records")
        ids: list[str] = []
        for record in records:
            capture_id = record.get("id")
            if not isinstance(capture_id, str) or not MAGICAP_SAFE_ID.fullmatch(capture_id):
                _fail(f"{path}: capture id is unsafe or missing")
            ids.append(capture_id)
            if record.get("bookId") != package["bookId"]:
                _fail(f"{path}: outer bookId does not exactly match every capture")
        if not ids:
            _fail(f"{path}: a bundle child must contain at least one capture")
        if len(set(ids)) != len(ids):
            _fail(f"{path}: duplicate capture ID in child package")
        if set(ids) != set(package["captureIds"]):
            _fail(f"{path}: outer captureIds do not exactly match child capture IDs")

    def _persist_all(
        self,
        source_name: str,
        prepared: list[tuple[str, dict[str, Any], list[dict[str, Any]], Path, str]],
    ) -> list[str]:
        # One connection and one commit: any failure rolls back every child.
        with self.workspace.connect() as db:
            for import_id, manifest, captures, destination, path in prepared:
                self.magicap._persist(import_id, f"{source_name}::{path}", destination, manifest, captures, db=db)
        return [item[0] for item in prepared]
