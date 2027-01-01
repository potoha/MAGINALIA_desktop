# Bug Fix: Rebuild as the first action overwrites an index from a newer build

- **Slug**: lix-01-rebuild-newer-index
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

A forced build calls `loadCache` when nothing is in memory yet.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/features/library-index/main/library-index-main.ts` | modified | `obtain` |
| `specs/library-index.md` | modified | LIX-01 test column |

## Tests Added or Updated

- `library-index.test.ts` "does not overwrite an index from a newer build when the first action is a rebuild" (existing, was failing).

## Local Verification

- Commands run: see test.md.

## Deviations from Assessment

None.
