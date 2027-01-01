# Bug Assessment: A changed ISBN (and other indexed fields) on the Shelf is not noticed

- **Slug**: lix-08-shelf-fingerprint
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, Product Owner approval)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

After changing only a book ISBN on the Shelf, the next search uses the old index. LIX-08 says changes appear in the next search.

## Symptom

After changing only a book ISBN on the Shelf, the next search uses the old index. LIX-08 says changes appear in the next search.

## Reproduction

1. Search once, change `isbn13` of a book, search again with `isbn:` after the check interval.

## Suspected Code Paths

- `apps/desktop/src/features/library-index/main/builder.ts` `shelfFingerprint`

## Root Cause Hypothesis

`shelfFingerprint` lists fields by hand and misses book `isbn13` and annotation `url`, `isbn13`, `source`, `location.path` and the Reviewer alias, all of which are indexed. Confidence: high.

## Proposed Remediation

**Preferred**: The fingerprint is a digest of `shelfEntries(entities)`, so it covers exactly the indexed content.

**Tests to add or update**:
- `library-index.test.ts` "notices a book's ISBN changed on the Shelf" (existing, was failing).
- "changes the Shelf fingerprint when any indexed field changes (LIX-08)".

## Risks & Considerations

- The fingerprint format changed, so an existing cache is rebuilt once on the first search.
- Detection on a real Windows Shelf: NOT VERIFIED.
