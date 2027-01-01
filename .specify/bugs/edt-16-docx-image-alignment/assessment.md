# Bug Assessment: image-only paragraph is not aligned in DOCX

- **Slug**: edt-16-docx-image-alignment
- **Created**: 2026-12-31
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, EDT-16)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

With `image-align` set, the image in DOCX stays where it was.

## Symptom

The image paragraph has the style `Captioned Figure` instead of `Image Left / Center / Right`, with no `w:jc`. Expected: the Image style with zero indent and the matching `w:jc` (EDT-16).

## Reproduction

1. `npm test --workspace @maginalia/desktop -- export-docx` with Pandoc 3.9.0.2.
2. "aligns an image paragraph with its own style (EDT-16)" fails.
3. A direct Pandoc run: a paragraph with one image and non-empty alt text inside a `custom-style` div becomes `CaptionedFigure` + `ImageCaption`; with empty alt or two images it keeps the div's style.

## Suspected Code Paths

- `apps/desktop/src/export-docx.ts` `rewriteInlineImages` — `![[a.png]]` becomes `![a.png](...)`, so the alt text is never empty.
- `apps/desktop/src/export-docx.ts` `setParagraphIndent` — the Image styles are absent from the reference template, so `w:jc` and indent are never set.

## Root Cause Hypothesis

Two causes: Pandoc's implicit figure drops the div's style, and the style tweak runs before the style exists. Confidence: high.

## Proposed Remediation

**Preferred**: add the three Image styles to the reference template (shared with edt-15). In an aligned paragraph holding one image with alt text, append a Word line break and the alt text as the caption, so Pandoc makes no figure. The caption text DOCX prints today is kept, under the image and aligned with it, in italics through a character style. Only aligned paragraphs change.

**Alternatives**:
- Drop the caption for aligned images (matches PDF and preview, which print none): removes text DOCX prints today.
- Keep the figure and post-process `document.xml`: needs markers and a second zip pass.

**Files likely to change**:
- `apps/desktop/src/export-docx.ts`
- `apps/desktop/src/export-docx.test.ts`

**Tests to add or update**:
- The failing test covers the style; add a real-Pandoc test for alt text starting like a list, for the caption, and for an unaligned image staying a figure.

## Risks & Considerations

- For aligned images the caption moves from its own `Image Caption` paragraph into the image paragraph.

## Open Questions

- Whether DOCX should print these captions at all (a `![[...]]` embed prints its file name; PDF and preview print none). Existing behavior, kept.
