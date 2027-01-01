# Bug Fix: An unreadable index file is overwritten instead of set aside

- **Slug**: lix-01-unreadable-index
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Only ENOENT counts as missing; any other failure sets the file aside (`setAside`). If it cannot be set aside, the index is kept in memory only.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/features/library-index/main/library-index-main.ts` | modified | `setAside` |
| `apps/desktop/src/features/library-index/library-index.test.ts` | added test | failed set-aside |
| `specs/library-index.md` | modified | D-LIX-01, LIX-01 test column |

## Tests Added or Updated

- `library-index.test.ts` "sets an unreadable file aside before writing a new one".
- "keeps an unreadable file it cannot set aside (LIX-01)".

## Local Verification

- Commands run: see test.md.

## Deviations from Assessment

None.

## Follow-up (2027-01-01)

- Concurrent calls share one cache read (`loading`, the same shape as `building`).
- Test: `library-index.test.ts` "writes the index again when a search and a rebuild both meet a corrupt cache (LIX-01)".
