# Bug Fix: DOCX prints the file name under a `![[...]]` image

- **Slug**: docx-embed-file-name-caption
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Append an empty Word run after a rewritten embed so Pandoc makes no figure; the alt text stays as the picture description but is not printed. A paragraph that is one unaligned embed gets the Pandoc style "Figure", so it stays unindented as before.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/export-docx.ts` | modified | `NO_FIGURE`, `isLoneEmbed` |
| `apps/desktop/src/export-docx.test.ts` | added test | |
| `specs/cm6-editor.md` | modified | EDT-16 sentence |

## Tests Added or Updated

- `export-docx.test.ts` "prints no file name for `![[…]]` embeds, aligned or not, and keeps written descriptions (EDT-16)".

## Local Verification

- Commands run: see test.md.

## Deviations from Assessment

None.
