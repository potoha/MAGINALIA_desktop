# Bug Assessment: DOCX prints the file name under a `![[...]]` image

- **Slug**: docx-embed-file-name-caption
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, Product Owner approval)
- **Verdict**: valid
- **Severity**: low

## Report (verbatim or summarized)

DOCX prints the file name of a `![[path]]` embed as a caption (aligned or not); PDF and preview print none. Product Owner choice B: keep printing the description of `![desc](path)`, print nothing for embeds.

## Symptom

DOCX prints the file name of a `![[path]]` embed as a caption (aligned or not); PDF and preview print none. Product Owner choice B: keep printing the description of `![desc](path)`, print nothing for embeds.

## Reproduction

1. Export `![[a.png]]` to DOCX with Pandoc 3.9.0.2.

## Suspected Code Paths

- `apps/desktop/src/export-docx.ts`

## Root Cause Hypothesis

`rewriteInlineImages` writes the file name as alt text, and Pandoc turns a lone image with alt text into a figure with that caption. Confidence: high.

## Proposed Remediation

**Preferred**: Append an empty Word run after a rewritten embed so Pandoc makes no figure; the alt text stays as the picture description but is not printed. A paragraph that is one unaligned embed gets the Pandoc style "Figure", so it stays unindented as before.

**Tests to add or update**:
- `export-docx.test.ts` "prints no file name for `![[…]]` embeds, aligned or not, and keeps written descriptions (EDT-16)".

## Risks & Considerations

- How the page looks in Word or LibreOffice: NOT VERIFIED.

## Follow-up (2027-01-01): regression from the first fix

The first fix (db29914) appended `` `<w:r/>`{=openxml} `` after each embed. Its backtick paired with an unpaired `` ` `` in the same paragraph (in the text or in a file name), and the `![[...]]` image was dropped from the DOCX. Reproduced with real Pandoc. Severity: high (content is lost).
