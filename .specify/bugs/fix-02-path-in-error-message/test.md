# Bug Verification: full path shown in an export error message

- **Slug**: fix-02-path-in-error-message
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The path no longer appears and existing Japanese messages still pass. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | existing "uncommon error on a Japanese path" test | pass | |
| New test | absolute forms dropped, relative path kept | pass | |
| Regression suite | `npm test --workspace @maginalia/desktop -- spec-command-coverage citation-uses export-error-message export-controller` | pass | 72 passed, exit 0 |
| Type-check | `npm run typecheck` | pass | exit 0 |

## Review follow-up (2027-01-01)

The POSIX match missed paths after Japanese text or `、` `。`, a file at the root, and a first folder with a space. The new test failed before the pattern was widened and passes now; messages with relative image paths are still kept.

Limits that remain, because the text cannot be told apart from a relative path or ordinary prose:

- After Japanese letters, only a system root is recognised (`home`, `Users`, `Volumes`, `tmp`, `var`, `etc`, `opt`, `usr`, `mnt`, `media`, `private`, `root`, `srv`); `は/secret.docx` or `は/data/a.docx` passes. A relative path such as `資料/tmp/a.png` is dropped to the generic sentence.
- A root-level file whose name has a space or no extension (`/my file.docx`, `/secret`) passes.
- A first folder with more than three spaces passes.

## Residual Risks

- A real export failure in the app: NOT VERIFIED.
- The path check is a pattern; an unusual path form could pass.

## Recommendation

Close the bug.
