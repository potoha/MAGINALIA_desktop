# Bug Fix: A changed ISBN (and other indexed fields) on the Shelf is not noticed

- **Slug**: lix-08-shelf-fingerprint
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The fingerprint is a digest of `shelfEntries(entities)`, so it covers exactly the indexed content.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/features/library-index/main/builder.ts` | modified | `shelfFingerprint` |
| `apps/desktop/src/features/library-index/library-index.test.ts` | added test | |
| `specs/library-index.md` | modified | LIX-08 test column |

## Tests Added or Updated

- `library-index.test.ts` "notices a book's ISBN changed on the Shelf" (existing, was failing).
- "changes the Shelf fingerprint when any indexed field changes (LIX-08)".

## Local Verification

- Commands run: see test.md.

## Deviations from Assessment

None.
