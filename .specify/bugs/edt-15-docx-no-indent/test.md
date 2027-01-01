# Bug Verification: `<<` paragraph keeps its indent in DOCX

- **Slug**: edt-15-docx-no-indent
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The paragraph is flush in real Pandoc output and in Word. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | EDT-15 test with Pandoc 3.9.0.2 | pass | real conversion |
| Word reading | open a generated DOCX read-only through Word automation | pass | `No Indent`: character indent 0, first line 0; body paragraphs: 1 |
| Regression suite | `npm test --workspace @maginalia/desktop -- spec-command-coverage export-docx export-pdf export-controller export-presets paragraph-indent image-align` | fail (expected) | 130 passed, 1 failed: the EDT-16 test, not fixed yet |
| Type-check | `npm run typecheck` | pass | exit 0 |

## Residual Risks

- LibreOffice and other readers: NOT VERIFIED.

## Recommendation

Close the bug.
