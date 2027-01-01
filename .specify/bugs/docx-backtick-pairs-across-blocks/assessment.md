# Bug Assessment: A lone backtick leaves a later image unconverted in Word export

- **Slug**: docx-backtick-pairs-across-blocks
- **Created**: 2027-01-01
- **Source**: pasted text (review finding; Product Owner approval)
- **Verdict**: valid, narrower than reported
- **Severity**: low

## Reproduction

`export-docx.test.ts` "pairs inline code within one block only" (real Pandoc 3.9.0.2): `- ` 一` followed by an item with
`![[a.png]]` and another backtick produced no picture.

The export model already splits paragraphs at blank lines, so the pairing never crossed the whole document. It crossed
blocks inside one model block: list items and quoted paragraphs.

## Root Cause

1. `rewriteInlineImages` paired a backtick with the next one anywhere in the block.
2. `collectExportImageReferences` joined a quotation's paragraphs before inline parsing, so it missed the image too
   (shared by PDF and preview).

## Pandoc behaviour checked

Paragraphs (soft breaks) and list items behave as CommonMark. In a pipe table, Pandoc pairs backticks across cells and
even rows, and merges them into one code cell. The rewrite therefore does not treat a cell as a block.
