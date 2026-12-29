# Implementation Plan: One Workdesk backup that holds its child Projects

**Branch**: `claude/project-thread-izwm95` | **Date**: 2026-12-29 | **Spec**: [spec.md](./spec.md)

## Summary

The Workdesk's History records the files of its child Projects when the person turned the choice on, so the existing one-repository sync sends them. A child with a destination of its own is left out of the next version. Sending on a Project switch and on quit reuses the existing `project-open` and `shutdown` triggers, which are allowed in every send mode while the choice is on.

## Technical Context

**Language/Version**: TypeScript, Electron 3-process app
**Primary Dependencies**: isomorphic-git through `apps/desktop/src/repository-local-history.ts` and `apps/desktop/src/sync/`
**Storage**: ordinary files; machine-local registry in userData (`sync-remotes`)
**Testing**: Vitest with the loopback fake Git host; `apps/desktop/test/backup-sync-electron-probe.mjs` for real Electron
**Target Platform**: Windows (checked on Linux here; Windows is NOT VERIFIED)
**Project Type**: desktop app
**Performance Goals**: opening a Project never waits for a send; quitting waits at most the existing 5 s budget
**Constraints**: offline-capable; no force push; no deletion of local files when a Project leaves
**Scale/Scope**: the Workdesk and its Projects together stay within the History limits (10,000 files, 128 MB)

## Constitution Check

| Principle | Result |
|---|---|
| I. Local-first, portable | PASS. Only Project UUIDs are added, in `.maginalia/workdesk-independent-projects.json`; no absolute paths. |
| II. Never damage the manuscript | PASS by design: receiving a version without a Project only untracks it. The Workdesk still does not own Project identity; only the backup unit changes, by Product Owner instruction. |
| III. No developer knowledge | PASS. One checkbox; command `maginalia.sync.workdeskAll` opens it. |
| IV. Spec and code together | SYNC-34 in `specs/git-sync.md`, `specs/index.md`, tests that cite the ID. |
| V. Honest evidence | The real hosting service and Windows are reported NOT VERIFIED. |
| VI. Bounded scope | No per-Project merging, no way back from independent (spec, Assumptions). `MAGINALIA_IDE/plan` needs a write-back of the changed ownership rule. |

## Project Structure

```text
apps/desktop/src/
├── repository-filesystem.ts, repository-local-history.ts   # included / left-out child folders
├── repository-receive.ts                                   # keep a departed Project's files
├── workdesk-service.ts                                     # which children are included; portable record
├── sync/                                                   # boundary, setup, restore, triggers
├── features/backup-sync/{main,renderer,shared}/            # status, choice, wording
└── main.ts                                                 # one history policy for local versions and backup
```

**Structure Decision**: extend the existing modules; no new package. Contracts are the internal IPC in `features/backup-sync/shared/ipc-contract.ts`, so there is no `contracts/` directory.

## Complexity Tracking

None.
