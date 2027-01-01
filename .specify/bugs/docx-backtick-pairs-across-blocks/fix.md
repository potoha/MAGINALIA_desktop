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

## Review follow-up (2027-01-01)

PDF, DOCX checks and the image collector share `quoteParagraphs`. Backtick fences need no blank line before them; an unmatched
backtick run is read as Pandoc reads it. A span across the continuation lines of a list item is not fixed (findings.md, EDT-16).
