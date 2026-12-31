# Bug Verification: image-only paragraph is not aligned in DOCX

- **Slug**: edt-16-docx-image-alignment
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

Aligned images are aligned and not indented in real Pandoc output and in Word. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | EDT-16 test with Pandoc 3.9.0.2 | pass | real conversion |
| Word reading | open a generated DOCX read-only through Word automation | pass | `Image Right`: alignment right, character indent 0; caption in the same paragraph |
| Regression suite | `npm test --workspace @maginalia/desktop -- spec-command-coverage export-docx export-pdf export-controller export-presets paragraph-indent image-align` | pass | 132 passed, exit 0 |
| Type-check | `npm run typecheck` | pass | exit 0 |

## Review follow-up (2027-01-01)

A review found that the alt text, written twice in an aligned paragraph, could lose the image in DOCX (a lone backtick or `$`) or break the caption (`[`, a leading `^`). The new test with real Pandoc failed before the escaping (no image for `a\`b`) and passes now, as does the check of the produced Markdown; `export-docx` 15 passed. Closed code spans and `$…$` math in the alt are kept.

## Residual Risks

- How the page looks in Word, and LibreOffice: NOT VERIFIED.
- Export from the running app: NOT VERIFIED.

## Recommendation

Close the bug.
