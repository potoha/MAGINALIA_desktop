# Bug Fix: a Project outside every Research Table cannot be opened once a Research Table exists

- **Slug**: open-unlinked-project
- **Fixed**: 2026-12-28
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

"Project を開く" now opens a Project whose marker has `parent = null` after asking, without registering it and without changing the marker. It also works from inside one of the Table's Projects, where it did nothing before.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/workdesk-service.ts` | added `unlinkedProjectRoot` | reads the marker only |
| `apps/desktop/src/workdesk-ipc.ts` | modified `registerWorkdeskProject` | unlinked Projects are opened, not registered |
| `apps/desktop/src/main.ts` | added the question | 開く / キャンセル |
| `apps/desktop/src/renderer/main.ts` | added `chooseExistingProject` | saves open tabs before the switch |
| `docs/design/exo-access-map.md` | regenerated | line numbers moved |

## Tests Added or Updated

- `apps/desktop/src/workdesk-ipc.test.ts` — asked, cancel changes nothing, opened unregistered.
- `apps/desktop/src/workdesk-service.test.ts` — unlinked and linked Projects are told apart; the marker is unchanged.
- `apps/desktop/test/open-unlinked-project-smoke.mjs` — real Electron, from inside a Project and from the Table's home.

## Deviations from Assessment

None.

## Follow-ups

- No requirement in `specs/` covers opening Projects from a Research Table, so none was changed.
- `MAGINALIA_IDE/plan` could not be read from this environment.
