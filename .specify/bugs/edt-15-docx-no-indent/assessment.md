# Bug Assessment: `<<` paragraph keeps its indent in DOCX

- **Slug**: edt-15-docx-no-indent
- **Created**: 2026-12-31
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, EDT-15)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

With 段落の字下げ on, a paragraph marked `<<` is still indented in DOCX.

## Symptom

The paragraph gets the style `No Indent`, but the style carries no indent setting, so it inherits the one-character first-line indent of `Body Text`. Expected: first-line indent 0 (EDT-15).

## Reproduction

1. `npm test --workspace @maginalia/desktop -- export-docx` with Pandoc 3.9.0.2.
2. "writes a `<<` paragraph with the No Indent style, flush (EDT-15)" fails.
3. A direct Pandoc run shows `<w:style ... w:styleId="NoIndent">` with `basedOn BodyText` and no `w:pPr`.

## Suspected Code Paths

- `apps/desktop/src/export-docx.ts` `setParagraphIndent` — changes `NoIndent` only if the reference template already has it.
- `apps/desktop/src/export-docx.ts` `writeDocxWithPandoc` — patches Pandoc's default reference.docx, which has no `NoIndent`. Pandoc adds the style later, in the output.

## Root Cause Hypothesis

The style tweak runs before the style exists, so it never applies. Confidence: high.

## Proposed Remediation

**Preferred**: add the `No Indent` paragraph style (based on `Body Text`) to the reference template when it is missing, then set its indent to 0. Pandoc matches the style by name and reuses it.

**Alternatives**:
- Patch `word/styles.xml` of the Pandoc output: needs a second unzip and zip of the final file.

**Files likely to change**:
- `apps/desktop/src/export-docx.ts`
- `apps/desktop/src/export-docx.test.ts`

**Tests to add or update**:
- The failing test covers it; also assert the style is defined once.

## Risks & Considerations

- The custom styles are now listed in every DOCX, also when unused (as `Bouten` and `Note Call` already are).

## Open Questions

- None.
