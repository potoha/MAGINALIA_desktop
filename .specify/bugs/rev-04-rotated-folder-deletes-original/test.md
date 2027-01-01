# Bug Verification: rotation deletes an original that lives in a folder named `.rotated`

- **Slug**: rev-04-rotated-folder-deletes-original
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The reproduction test now passes, including a second rotation. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `test_rev_04_original_in_a_folder_named_rotated_is_never_deleted` | pass | |
| Targeted tests | `pytest -q tests/test_rotate.py tests/test_reviewer_requirements.py -k "rev_04 or rotat or original or old_file or database_failure"` | pass | 38 passed, exit 0 |
| Regression suite | `pytest -q` | pass with 2 unrelated failures | 578 passed, 5 skipped; known `test_deep_json...` and REV-24 (separate bug) |
| Lint / type-check | - | skipped | none configured for this change |

## Residual Risks

- Real-device check: NOT VERIFIED.

## Recommendation

Close the bug.
