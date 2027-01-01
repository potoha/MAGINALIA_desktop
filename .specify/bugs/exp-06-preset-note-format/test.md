# Bug Verification: export presets drop the note format settings

- **Slug**: exp-06-preset-note-format
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The reproduction test passes after the fix and no regressions were found in the checks run.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) and regression | `npm test --workspace @maginalia/desktop -- spec-command-coverage export-presets export-settings export-controller` | pass | 7 files, 79 tests |
| Type-check | `npm run typecheck` | pass | exit 0 |
| Real app | Electron | not-run | |

## Residual Risks

- Not checked in the running app (NOT VERIFIED).

## Recommendation

Close the bug. Save affected presets again.
