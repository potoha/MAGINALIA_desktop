# Bug Fix: absolute path logged when a file removal fails

- **Slug**: rev-24-absolute-path-in-log
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Both removal-failure logs now record the file name and the exception type, without a traceback.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `sidecars/reviewer/src/marginalia_reviewer/db.py` | modified | `_remove_page_files`, `rotate_page` |
| `sidecars/reviewer/tests/test_reviewer_requirements.py` | added test | superseded-copy removal failure |
| `specs/reviewer.md`, `specs/002-spec-code-traceability/findings.md` | modified | note removed, findings marked fixed |

## Tests Added or Updated

- `test_reviewer_requirements.py::test_rev_24_failed_removal_of_an_old_copy_is_logged_without_the_absolute_path`

## Local Verification

- `uv run --frozen --extra test python -m pytest -q` in `sidecars/reviewer`: 580 passed, 5 skipped, 1 known failure (`test_deep_json...`), exit 1.

## Deviations from Assessment

None.

## Follow-ups

- `sweep_orphan_imports` still logs with `exc_info=True`, which can include absolute paths (REV-26; outside this work order).
