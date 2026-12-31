# Bug Fix: image-only paragraph is not aligned in DOCX

- **Slug**: edt-16-docx-image-alignment
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The three Image styles are added to the reference template before Pandoc runs. In an aligned paragraph holding one image with alt text, the alt text follows a line break in the same paragraph, so Pandoc makes no figure and keeps the style.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/export-docx.ts` | modified | Image styles in the template; `captionInImageParagraph`; character style `Image Caption Text` |
| `apps/desktop/src/export-docx.test.ts` | added test | caption, list-like alt text, unaligned image |

## Tests Added or Updated

- `export-docx.test.ts` "aligns an image paragraph with its own style (EDT-16)" (was failing).
- `export-docx.test.ts` "keeps the caption inside an aligned image paragraph and leaves other images as figures (EDT-16)".

## Local Verification

- Commands run: see test.md.
- Manual checks: see test.md.

## Deviations from Assessment

None.

## Follow-ups

- Product Owner: should DOCX print image captions at all? PDF and preview print none, and a `![[...]]` embed prints its file name.
