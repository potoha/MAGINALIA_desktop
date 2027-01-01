# Bug Fix: rotation deletes an original that lives in a folder named `.rotated`

- **Slug**: rev-04-rotated-folder-deletes-original
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Rotation now decides from the database record, not the folder name, whether the previous image is a copy it may delete. The first original is always recorded, and is never removed by rotation.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `sidecars/reviewer/src/marginalia_reviewer/db.py` | modified | `rotate_page`: always record the original; delete only a `.rotated` file that differs from a previously recorded original |
| `sidecars/reviewer/tests/test_reviewer_requirements.py` | extended test | second rotation: original stays, superseded copy is removed |
| `specs/reviewer.md`, `specs/002-spec-code-traceability/findings.md` | modified | note removed, finding marked fixed |

## Tests Added or Updated

- `test_reviewer_requirements.py::test_rev_04_original_in_a_folder_named_rotated_is_never_deleted`

## Local Verification

- `uv run --frozen --extra test python -m pytest -q` in `sidecars/reviewer`: 578 passed, 5 skipped, 2 failed (known `test_deep_json...`; REV-24, fixed separately).

## Deviations from Assessment

None.

## Follow-ups

- None required.
