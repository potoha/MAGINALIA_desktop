# Tasks: One Workdesk backup that holds its child Projects

Tests are included because the constitution requires a test per requirement. US = user story in [spec.md](./spec.md).

## Phase 1: Setup

- [x] T001 Write spec, plan and design documents in specs/001-workdesk-single-backup/

## Phase 2: Foundational

- [x] T002 Included and left-out child folders in apps/desktop/src/repository-filesystem.ts and apps/desktop/src/repository-local-history.ts
- [x] T003 Child zones and the independent record (data-model.md, Independent record) in apps/desktop/src/workdesk-service.ts
- [x] T004 One history policy for local versions and the backup in apps/desktop/src/main.ts and apps/desktop/src/repository-service.ts

## Phase 3: US1 one destination (P1)

- [x] T005 [US1] Setup, boundary scan and choice (SyncRemoteEntry.includeProjects) in apps/desktop/src/sync/
- [x] T006 [US1] Status and choice over IPC (BackupStatusView) in apps/desktop/src/features/backup-sync/main/backup-sync-main.ts
- [x] T007 [US1] Checkbox and wording in apps/desktop/src/features/backup-sync/renderer/register.ts
- [x] T008 [US1] End-to-end test in apps/desktop/src/features/backup-sync/main/workdesk-projects.test.ts

## Phase 4: US2 send on switch and quit (P1)

- [x] T009 [US2] Allow `project-open` and `shutdown` while the choice is on in apps/desktop/src/sync/sync-orchestrator.ts
- [x] T010 [US2] Flush, then send the Workdesk when any Project opens in apps/desktop/src/features/backup-sync/
- [x] T011 [US2] Send-mode wording while the choice is on in apps/desktop/src/features/backup-sync/renderer/register.ts
- [x] T012 [US2] Tests in apps/desktop/src/features/backup-sync/main/workdesk-projects.test.ts

## Phase 5: US3 leave when independent (P1)

- [x] T013 [US3] Keep a departed Project's files in apps/desktop/src/repository-receive.ts
- [x] T014 [US3] Leave out after the first own backup in apps/desktop/src/features/backup-sync/main/backup-sync-main.ts
- [x] T015 [US3] Second-device, interrupted-receive and not-yet-arrived tests in apps/desktop/src/features/backup-sync/main/workdesk-projects.test.ts

## Phase 6: US4 restore (P2)

- [x] T016 [US4] Learn restored children in apps/desktop/src/workdesk-service.ts and set the choice in apps/desktop/src/sync/sync-restore.ts
- [x] T017 [US4] Restore test in apps/desktop/src/features/backup-sync/main/workdesk-projects.test.ts

## Phase 7: Polish

- [x] T018 Real-Electron steps in apps/desktop/test/backup-sync-electron-probe.mjs
- [x] T019 Carry requirements back into specs/git-sync.md and specs/index.md
- [x] T020 Manual, bundled HTML and PDF, release notes, access maps
- [x] T021 Converge: compare the code with the spec

## Dependencies

Phase 2 blocks all stories. US1 blocks US2, US3 and US4, which are independent of each other. The MVP is US1. Nothing runs in parallel: the stories share files.
