# Bug Verification: absolute path logged when a file removal fails

- **Slug**: rev-24-absolute-path-in-log
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

Neither removal-failure log contains the absolute path. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `test_rev_24_failed_removal_is_logged_without_the_absolute_path` | pass | part of full suite |
| New test | `test_rev_24_failed_removal_of_an_old_copy_is_logged_without_the_absolute_path` | pass | part of full suite |
| Regression suite | `pytest -q` | pass with 1 known failure | 580 passed, 5 skipped, `test_deep_json...` |
| Spec coverage | `npm test --workspace @maginalia/desktop -- spec-command-coverage` | pass | 31 passed, exit 0 |
| Lint / type-check | - | skipped | none configured for this change |

## Residual Risks

- Real-device check: NOT VERIFIED.
- `sweep_orphan_imports` has the same logging pattern (not part of this bug).

## Recommendation

Close the bug.
