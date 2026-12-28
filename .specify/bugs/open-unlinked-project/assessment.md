# Bug Assessment: a Project outside every Research Table cannot be opened once a Research Table exists

- **Slug**: open-unlinked-project
- **Created**: 2026-12-28
- **Source**: pasted text (Windows test notebook, reported by the Product Owner)
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

After the tutorial created a Research Table, the test Project could no longer be opened, neither from the panel nor from the command palette.

## Symptom

Expected: "Project を開く" opens any MAGINALIA Project. Observed: with a Research Table open it cannot open a Project that belongs to no Research Table.

## Reproduction

1. Create or open a Research Table (the tutorial does this).
2. Choose "Project を開く" and pick a Project whose `project.magi` has `parent = null`.

## Suspected Code Paths

- `apps/desktop/src/renderer/main.ts:openStandaloneProject` — with a Research Table open, runs `maginalia.workdesk.registerProject`. That command has `when: "workdesk.homeActive"`, so inside a child Project nothing happens at all.
- `apps/desktop/src/workdesk-ipc.ts:registerWorkdeskProject` — `validateExternalProject` with `expectedWorkdeskIdentityId` refuses `parent = null` before the choice "登録せずに開く" is offered.
- `apps/desktop/src/workdesk-service.ts:restorePrimary` — the Research Table is restored at every launch and there is no command that closes it.

## Root Cause Hypothesis

The two paths above together leave no way to open an unlinked Project. Confidence: high (read in code).

## Proposed Remediation

**Preferred**: in `registerWorkdeskProject`, when the chosen folder is a valid Project with `parent = null`, ask whether to open it without registering it; leave its marker unchanged. In the renderer, make "Project を開く" call that flow from inside a child Project too, through the loader that saves open tabs first.

**Alternatives**:
- A command that closes the Research Table. Larger change, and it does not help someone who does not know the command.

**Files likely to change**:
- `apps/desktop/src/workdesk-service.ts`
- `apps/desktop/src/workdesk-ipc.ts`
- `apps/desktop/src/main.ts`
- `apps/desktop/src/renderer/main.ts`
- `apps/desktop/src/workdesk-ipc.test.ts`, `workdesk-service.test.ts`

**Tests to add or update**:
- Unlinked Project: asked, opened unregistered, nothing written; cancel changes nothing.
- A Project linked to another Research Table is still refused.

## Risks & Considerations

- A Project of another Research Table must stay refused.
- Open tabs must be saved before the Project is replaced.
