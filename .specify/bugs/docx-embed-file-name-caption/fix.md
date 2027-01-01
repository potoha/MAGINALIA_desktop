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

## Follow-up (2027-01-01)

- The appended marker is now `[]{.no-figure}`, an empty span closed in itself. `<!-- -->` was tried first: an unclosed `<!--` earlier in the paragraph paired with it and still swallowed the image.
- The file name used as alt text now escapes `\`, `` ` ``, `$`, `[` and `]`.
- Test: `export-docx.test.ts` "keeps every `![[…]]` embed beside an unpaired backtick, in the text or in a file name (EDT-16)".

Not changed (older than db29914): `rewriteInlineImages` reads from one backtick to the next across table cells and list items, so a lone `` ` `` in one and a file name holding a backtick in a later one leave the embeds between them unrewritten.
