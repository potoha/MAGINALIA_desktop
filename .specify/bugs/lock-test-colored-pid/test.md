# Bug Verification: the dead-process lock test fails when colored output is forced

- **Slug**: lock-test-colored-pid
- **Date**: 2026-12-28
- **Result**: verified

## Checks Performed

- `FORCE_COLOR=1 npx vitest run sync-review-fixes` failed before and passes after (35 of 35).

## Residual Risks

Windows is NOT VERIFIED.
