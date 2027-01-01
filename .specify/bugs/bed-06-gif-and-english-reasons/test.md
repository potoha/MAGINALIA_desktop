# Bug Verification: Picker and Japanese reasons

- **Slug**: bed-06-gif-and-english-reasons
- **Tested**: 2027-01-01
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Automated checks pass. The reproduction in the real app was not run, so the result is partial.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | GIF absent from the picker; dragging a GIF shows a Japanese reason and leaves the text unchanged | not-run | Asked of the Product Owner in the PR |
| New / updated tests | `npm test --workspace @maginalia/desktop -- dropped-image project-assets` | pass | targeted run passed; document-properties 28 passed after the review fixes |
| Regression suite | `npm test --workspace @maginalia/desktop` | fail (known) | 3432 passed, 4 failed, 2 skipped |
| Lint / type-check | `npm run typecheck` | pass | |

## Output Excerpts

- Full run failures: `installer-shortcut` (3), `project-service` SLF-04 (1).
- Rerun alone: `project-service` passed; `installer-shortcut` still fails 3 (known CRLF failures, files untouched). `shelf-native-mutex` needs `build:native` in a new worktree and passed after it.

## Residual Risks

- Real app behavior on Windows is NOT VERIFIED.

## Recommendation

Keep open until the Product Owner's check in the real app passes.
