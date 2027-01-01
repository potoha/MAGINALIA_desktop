# Bug Fix: Shelf refresh reports a change in number while a query is active

- **Slug**: slf-03-search-refresh-delta
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

For search scope the message is the count only.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/renderer/shelf-refresh-feedback.ts` | modified | search scope returns the count only |
| `apps/desktop/src/renderer/shelf-refresh-feedback.test.ts` | updated tests | tests of the old wording now check the requirement |

## Tests Added or Updated

- `shelf-refresh-feedback.test.ts` "gives only the count, with no change in number, while a query is active (SLF-03)" (added, unchanged and decreased).

## Local Verification

- Commands run: see test.md.

## Deviations from Assessment

None.
