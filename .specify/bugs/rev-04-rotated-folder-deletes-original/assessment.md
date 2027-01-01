# Bug Assessment: rotation deletes an original that lives in a folder named `.rotated`

- **Slug**: rev-04-rotated-folder-deletes-original
- **Created**: 2026-12-31
- **Source**: pasted text (`specs/002-spec-code-traceability/findings.md`, REV-04)
- **Verdict**: valid
- **Severity**: high (irreversible loss of an imported original image; narrow trigger)

## Report (verbatim or summarized)

REV-04 requires that an original image in a folder named `.rotated/` is not deleted. It is deleted on rotation.

## Symptom

Rotating a page whose original image is at `<dir>/.rotated/<name>` removes that original. Expected: the original stays.

## Reproduction

1. Point a page's `image_path` at a file inside a folder named `.rotated`.
2. Rotate the page once.
3. The original file is gone (`test_rev_04_original_in_a_folder_named_rotated_is_never_deleted` fails).

## Suspected Code Paths

- `sidecars/reviewer/src/marginalia_reviewer/db.py` `rotate_page` — deletes `old_path` when `is_rotated_copy(old_path)`; also skips recording `original_image_path` for such a path.
- `sidecars/reviewer/src/marginalia_reviewer/rotate.py` `is_rotated_copy` — decides by parent folder name only.

Sibling deletions checked: `_remove_page_files` and `_remove_import_dir` run only from an explicit permanent delete (REV-24/25) and do not look at folder names; the `unlink` calls in `rotate_page`'s failure branch, `rotate_image_file`, `app.py`, `layout_probe.py` remove files the same operation created; the importers' `rmtree` removes their own failed destination; `sweep_orphan_imports` only moves. Only `rotate_page` deletes by folder name.

## Root Cause Hypothesis

The folder name is used as proof that the sidecar created the file. It is not proof. Confidence: high.

## Proposed Remediation

**Preferred**: use the database record. Store `original_image_path = COALESCE(original_image_path, old_path)` on every rotation, and delete `old_path` only when the page already had an `original_image_path`, `old_path` differs from it, and `old_path` is in `.rotated`.

**Alternatives**:
- Compare file names with the 32-hex pattern the rotation writes: still a guess based on the name.

**Files likely to change**: `db.py`.

**Tests to add or update**: the existing failing test, extended with a second rotation.

## Risks & Considerations

- A row rotated before `original_image_path` existed (column added after rotation) has a copy in `image_path` and NULL. The next rotation records that copy as the original and keeps it: one extra file, never a loss.
- For an original inside `.rotated`, the copy is written next to it (not in `.rotated/.rotated`). Unchanged.

## Plan check

`MAGINALIA_IDE/plan` 17 (line 525) and 31 record that page rotation exists; neither specifies file retention. No conflict.

## Open Questions

- None.
