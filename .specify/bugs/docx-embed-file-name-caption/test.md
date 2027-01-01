# Bug Verification: DOCX prints the file name under a `![[...]]` image

- **Slug**: docx-embed-file-name-caption
- **Tested**: 2027-01-01
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The test that reproduced the bug failed before the change and passes now.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `npx vitest run src/export-docx.test.ts` | pass | failed before the change; 16 passed, real Pandoc |

## Residual Risks

- How the page looks in Word or LibreOffice: NOT VERIFIED.

## Recommendation

Close the bug. Full-suite results for this batch are in specs/002-spec-code-traceability/handoff.md.

## Follow-up (2027-01-01)

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Regression reproduction (pre-fix) | `npx vitest run src/export-docx.test.ts -t "unpaired backtick"` | fail | 0 images of 1, real Pandoc |
| Post-fix | `npx vitest run src/export-docx.test.ts` | pass | 17 passed, real Pandoc |
