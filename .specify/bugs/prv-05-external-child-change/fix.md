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

## Review follow-up (2027-01-01)

The fixed interval became a self-scheduling check (max(2 s, 10 x last duration)), skipped while the window is hidden; each target
is read once per composition; a build discarded by closing, a late older composition and a failed composition no longer lose a change.
A child open in a tab is still read from its session.
