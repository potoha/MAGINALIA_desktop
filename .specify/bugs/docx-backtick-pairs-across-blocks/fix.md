# Bug Fix: Inline code pairs within its block

- **Slug**: docx-backtick-pairs-across-blocks
- **Fixed**: 2027-01-01
- **Status**: applied

| File | Change |
|------|--------|
| `apps/desktop/src/export-docx.ts` | backtick runs pair by length within the paragraph / list item / table; escaped backticks are literal; closed fences are skipped |
| `apps/desktop/src/export-project-images.ts` | quoted paragraphs are read one by one (fences kept whole) |
| `apps/desktop/src/export-docx.test.ts` | new cases |
| `specs/export-output.md` | note under OUT-04 |
