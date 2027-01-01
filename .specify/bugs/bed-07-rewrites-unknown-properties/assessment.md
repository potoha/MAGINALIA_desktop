# Bug Assessment: Editing one property rewrites the whole front matter

- **Slug**: bed-07-rewrites-unknown-properties
- **Created**: 2027-01-01
- **Source**: pasted text (work order; recorded in PR #257, `specs/002-spec-code-traceability/findings.md`)
- **Verdict**: valid
- **Severity**: medium

## Report

BED-07 requires that unknown items are not changed by a single byte, but applying the properties form rewrites the whole YAML. The Product Owner approved the fix on 2027-01-01.

## Symptom

Applying the form changes spacing and indentation of items that were not edited. Only the changed properties' lines should change.

## Reproduction

1. Open a document whose front matter has `aliases: [a,  b]` and a block list without indentation.
2. Change only the title in the properties form.
3. The untouched lines are reformatted.

## Suspected Code Paths

- `apps/desktop/src/renderer/document-properties.ts` `serializeMetadata` — re-serializes the whole YAML document.
- `apps/desktop/src/renderer/document-properties.ts` `readDocumentProperties` — `toJS()` is outside the `try`, so an alias without an anchor throws.

## Root Cause Hypothesis

`document.toString()` reformats every node. Confidence: high.

## Proposed Remediation

**Preferred**: replace only the span from the key start to the value end of each changed property; re-read the result and accept it only when the requested values read back and unknown items are equal. Otherwise change nothing and tell the user to edit the source. Treat a `toJS()` throw as invalid YAML.

**Files likely to change**: `document-properties.ts`, `document-properties.test.ts`.

**Tests to add or update**: line-level preservation (LF, CRLF with BOM), quotes/block lists/comments, alias and flow-document refusal, alias without anchor.

## Risks & Considerations

- This code writes user manuscripts; a wrong range would corrupt front matter. The read-back check is the guard.
- `imageAlignEdit` (EDT-16) also rewrites the whole YAML and is out of scope.

## Open Questions

- None for this fix.
