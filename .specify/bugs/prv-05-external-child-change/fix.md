# Bug Fix: The preview follows a synced child changed outside the app

- **Slug**: prv-05-external-child-change
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Changes

| File | Change |
|------|--------|
| `apps/desktop/src/features/export-preview/renderer/child-watch.ts` | new `SyncedChildWatch` |
| `apps/desktop/src/renderer/main.ts` | the preview build composes through the watch; 2 s interval |
| `apps/desktop/src/features/export-preview/renderer/child-watch.test.ts` | new tests |
| `specs/export-preview.md`, `specs/002-spec-code-traceability/findings.md` | requirement and finding |

The 0.7 s debounce and "no rebuild while hidden" are unchanged.
