/**
 * What may leave the machine (#65 S5: SYNC-29, SYNC-30, SYNC-31, SEC-09, F7, F11, F20).
 *
 * Two independent layers:
 *   1. `.gitignore` defaults per folder kind, appended idempotently.
 *   2. A pre-push scan of every commit that would be sent (for the first push,
 *      the whole local History). It does not trust `.gitignore`: it checks
 *      paths, blob sizes and secret patterns in the commits themselves.
 * A finding blocks the push. Paths are returned for display only and must not
 * be logged.
 */

import { randomUUID } from "node:crypto";
import { promises as nodeFs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";


import type { NeedsReviewCause } from "./sync-state.js";

const fs = { promises: nodeFs };

/** Same values as `RepositoryKind` in @maginalia/repository-core (kept local: that package is ESM-only). */
export type RepositoryKind = "project" | "workbench" | "shelf";

export const BLOCK_BLOB_BYTES = 100 * 1024 * 1024;
export const WARN_BLOB_BYTES = 50 * 1024 * 1024;
/** Blobs larger than this are not read for secret patterns (size is still checked). */
const SECRET_SCAN_MAX_BYTES = 2 * 1024 * 1024;

const IMAGE_AND_PDF = ["pdf", "jpg", "jpeg", "png", "webp", "gif", "tif", "tiff", "bmp", "heic", "heif"];
/** Other originals a Shelf may hold (media, office files, e-books, archives). Never sent. */
const SHELF_OTHER_ORIGINALS = ["svg", "avif", "mp3", "m4a", "wav", "flac", "mp4", "mov", "webm", "epub", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "7z", "rar"];
/**
 * A Shelf backup carries its database only: the text records (Format v0.1
 * JSON/YAML), the library settings and plain notes. Anything else is an
 * original. An image is never sent; a record keeps the image's source URL
 * instead, so another device can fetch it again (PO 2026-12-07).
 */
const SHELF_DATA_EXTENSIONS = ["json", "jsonl", "yaml", "yml", "md", "txt", "magi", "csv", "tsv", "bib", "ris"];

/** `.gitignore` lines each kind must have. Shared lines come from the repository template. */
export const GITIGNORE_DEFAULTS: Readonly<Record<RepositoryKind, readonly string[]>> = Object.freeze({
  shelf: [
    "# MAGINALIA backup: originals stay on this computer",
    "sources/",
    "covers/*",
    "!covers/README.md",
    ...IMAGE_AND_PDF.map((ext) => `*.${ext}`),
    ...SHELF_OTHER_ORIGINALS.map((ext) => `*.${ext}`),
    ".maginalia-local/",
  ],
  workbench: [
    "# MAGINALIA backup: child Projects have their own backup",
    "projects/",
    ".maginalia-local/",
  ],
  project: [
    "# MAGINALIA backup: assets are not sent for now",
    "assets/",
    ".maginalia-local/",
  ],
});

/**
 * Append missing default lines to `<root>/.gitignore`. Existing lines are
 * never changed or reordered. Returns true when the file changed.
 */
export async function ensureBackupGitignore(root: string, kind: RepositoryKind): Promise<boolean> {
  const path = join(root, ".gitignore");
  let contents = "";
  try {
    const stat = await nodeFs.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    contents = await nodeFs.readFile(path, "utf8");
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") return false;
  }
  const present = new Set(contents.split(/\r?\n/u).map((line) => line.trim()));
  const missing = GITIGNORE_DEFAULTS[kind].filter((line) => !present.has(line));
  if (missing.every((line) => line.startsWith("#"))) return false;
  const separator = contents === "" || contents.endsWith("\n") ? "" : "\n";
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await nodeFs.writeFile(temporary, `${contents}${separator}${missing.join("\n")}\n`, { encoding: "utf8", flag: "wx" });
  try {
    await nodeFs.rename(temporary, path);
  } catch (error) {
    await nodeFs.unlink(temporary).catch(() => undefined);
    throw error;
  }
  return true;
}

/** True when `path` (POSIX, relative) must never be sent for this kind. */
export function isExcludedPath(kind: RepositoryKind, path: string): boolean {
  const lower = path.normalize("NFC").toLowerCase();
  const segments = lower.split("/");
  if (segments[0] === ".maginalia-local") return true;
  const extension = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (kind) {
    case "shelf":
      if (segments[0] === "sources") return true;
      if (segments[0] === "covers" && lower !== "covers/readme.md") return true;
      if (lower === ".gitignore") return false;
      return !SHELF_DATA_EXTENSIONS.includes(extension);
    case "workbench":
      return segments[0] === "projects";
    case "project":
      return segments[0] === "assets";
  }
}

const SECRET_FILE_PATTERNS = [
  /^\.env(?:\..*)?$/i,
  /^(?:\.npmrc|\.netrc|\.pypirc|\.dockerconfigjson)$/i,
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|authorized_keys)$/i,
  /\.(?:pem|key|p12|pfx|jks|kdbx)$/i,
];
const SECRET_CONTENT_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\b(?:ghp|gho|ghs|ghr|ghu)_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

export type BoundaryFindingKind = "excluded" | "too-large" | "secret";

export interface BoundaryFinding {
  readonly kind: BoundaryFindingKind;
  /** Relative path for display on the review screen only. Never log it. */
  readonly path: string;
  readonly bytes?: number;
}

export interface BoundaryReport {
  readonly blocked: boolean;
  readonly findings: readonly BoundaryFinding[];
  /** Files over 50 MiB but under 100 MiB: warn, do not block. */
  readonly warnings: readonly BoundaryFinding[];
  readonly commitsScanned: number;
}

/** The NEEDS_REVIEW cause to show for a blocked report. */
export function reviewCauseFor(report: BoundaryReport): NeedsReviewCause | null {
  if (!report.blocked) return null;
  if (report.findings.some((finding) => finding.kind === "secret")) return "secret-detected";
  if (report.findings.some((finding) => finding.kind === "too-large")) return "file-too-large";
  return "excluded-content";
}

/**
 * Scan every commit reachable from `localHead` that is not reachable from
 * `remoteHead` (all of History when `remoteHead` is null, as on the first
 * push). Read-only.
 */
export async function scanOutgoing(
  rootReal: string,
  kind: RepositoryKind,
  localHead: string,
  remoteHead: string | null,
): Promise<BoundaryReport> {
  const known = new Set<string>();
  if (remoteHead) {
    try {
      for (const entry of await git.log({ fs, dir: rootReal, ref: remoteHead })) known.add(entry.oid);
    } catch {
      // Remote history not available locally: scan everything (safe side).
    }
  }
  const commits = await git.log({ fs, dir: rootReal, ref: localHead });
  const findings = new Map<string, BoundaryFinding>();
  const warnings = new Map<string, BoundaryFinding>();
  const seenTrees = new Set<string>();
  const seenBlobs = new Set<string>();
  let scanned = 0;

  async function visitTree(treeOid: string, prefix: string): Promise<void> {
    const treeKey = `${prefix}\0${treeOid}`;
    if (seenTrees.has(treeKey)) return;
    seenTrees.add(treeKey);
    const { tree } = await git.readTree({ fs, dir: rootReal, oid: treeOid });
    for (const entry of tree) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === "tree") {
        await visitTree(entry.oid, path);
        continue;
      }
      if (entry.type !== "blob") continue;
      const name = entry.path;
      if (isExcludedPath(kind, path)) findings.set(`excluded:${path}`, { kind: "excluded", path });
      if (SECRET_FILE_PATTERNS.some((pattern) => pattern.test(name))) findings.set(`secret:${path}`, { kind: "secret", path });
      if (seenBlobs.has(entry.oid)) continue;
      seenBlobs.add(entry.oid);
      const { blob } = await git.readBlob({ fs, dir: rootReal, oid: entry.oid });
      const bytes = blob.byteLength;
      if (bytes > BLOCK_BLOB_BYTES) findings.set(`large:${path}`, { kind: "too-large", path, bytes });
      else if (bytes > WARN_BLOB_BYTES) warnings.set(`large:${path}`, { kind: "too-large", path, bytes });
      if (bytes <= SECRET_SCAN_MAX_BYTES) {
        const text = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength).toString("latin1");
        if (SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(text))) {
          findings.set(`secret:${path}`, { kind: "secret", path });
        }
      }
    }
  }

  for (const entry of commits) {
    if (known.has(entry.oid)) continue;
    scanned += 1;
    await visitTree(entry.commit.tree, "");
  }
  const list = [...findings.values()].sort((a, b) => a.path.localeCompare(b.path));
  return Object.freeze({
    blocked: list.length > 0,
    findings: list,
    warnings: [...warnings.values()],
    commitsScanned: scanned,
  });
}

/** SYNC-05: `maginalia-<kind>-<first 8 of UUID>`, ASCII only, no private words. */
export function backupRepositoryName(kind: RepositoryKind, folderId: string, attempt = 1): string {
  const label = kind === "workbench" ? "workdesk" : kind;
  const short = folderId.replace(/-/g, "").slice(0, 8).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(short)) throw new TypeError("folderId must be a UUID");
  return attempt <= 1 ? `maginalia-${label}-${short}` : `maginalia-${label}-${short}-${attempt}`;
}

export const BACKUP_REPOSITORY_DESCRIPTION = "MAGINALIA backup";
