# Bug Fix: `<<` paragraph keeps its indent in DOCX

- **Slug**: edt-15-docx-no-indent
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The `No Indent` style is now added to the reference template before Pandoc runs, with first-line indent 0, so Pandoc reuses it.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/export-docx.ts` | modified | `withParagraphStyle`, used in `setParagraphIndent` |
| `apps/desktop/src/export-docx.test.ts` | modified | style defined once; assertions accept Pandoc's ` />` |

## Tests Added or Updated

- `export-docx.test.ts` "writes a `<<` paragraph with the No Indent style, flush (EDT-15)".

## Local Verification

- Commands run: see test.md.
- Manual checks: see test.md.

## Deviations from Assessment

The existing assertion required `<w:ind w:firstLineChars="0"/>` without a space; Pandoc writes `... />`. The assertion was widened to allow whitespace.

## Follow-ups

- None.
