# Bug Assessment: The file that holds a secret is not named on screen

- **Slug**: sync-30-secret-path-not-shown
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, SYNC-30, Product Owner approval to investigate)
- **Verdict**: valid
- **Severity**: medium (nothing leaks; backup and local History stop, and the person cannot tell which file to fix)

## Report (verbatim or summarized)

SYNC-30 says path names are shown on screen. With a secret in the working folder, the checkpoint stops with `unsafe-secret` before the pre-push scan, so no path name appears.

## Symptom

A folder holds a file that matches the secret rules. Sync now shows "同期に確認が必要" with "パスワードや鍵のような内容が含まれている可能性があります。" and the detail "このフォルダの履歴を確認できませんでした。", but no file name. Creating a destination for a folder without History shows only "このフォルダの履歴を確認できませんでした。".

## Reproduction

Through the app's IPC (create destination, Sync now) against the local fake host, in `apps/desktop/src/features/backup-sync/main/backup-sync-main.test.ts`, describe "files that stop a send, through setup and Sync now (SYNC-30)". Both tests fail today:

1. "Sync now names the file that holds a secret": configured Project, add `notes/メモ.md` containing a token-shaped string, Sync now. Observed `state: "NEEDS_REVIEW"`, `findings: []`. Nothing is sent (the remote head is unchanged).
2. "creating a destination names the file that holds a secret": Project without History that already holds the file. Observed `kind: "error"`, `findings: []`, no remote repository created.

Also observed with a temporary probe (not committed):

- Local History (`createHistorySnapshot`) rejects with `unsafe-secret`, so no local version is recorded either while the file is there.
- When the folder has History and `.gitignore` needs no new line, destination creation succeeds: an empty private repository is created and registered, the message is "バックアップ先を作成しました。最初のバックアップは次の同期で送ります。", and the state is NEEDS_REVIEW without a file name.
- Removing the file and running again works (SYNCED); a failed first setup leaves nothing that blocks a retry.
- A secret committed by another Git tool stays blocked with no file name, both while the file is in the folder and after it is removed from the folder. The checkpoint also checks every blob of the HEAD tree (`readHeadTree`), so the app cannot record the removal. The earlier note in findings.md, that names appear when the secret is already in History, does not hold when it is in the latest commit.

Not verified: the real Electron dialog. By code, `features/backup-sync/renderer/register.ts:430` lists files only when `findings` is not empty.

## Suspected Code Paths

- `apps/desktop/src/repository-filesystem.ts:732` (`checkSecret` while capturing the working tree; the error carries no path)
- `apps/desktop/src/repository-local-history.ts:790` (`checkSecret` on the HEAD tree; same)
- `apps/desktop/src/sync/sync-orchestrator.ts:213` (`unsafe-secret` and `unsafe-path` return `secret-detected` without `findings`)
- `apps/desktop/src/sync/sync-setup.ts:70` and `:74` (every History failure becomes `local-history`)

## Root Cause Hypothesis

Two layers check for secrets. The History capture runs first, stops at the first match, and drops the path. The pre-push scan (`scanOutgoing`), which does return paths, is never reached for content in the working folder. Confidence: high.

Note: the same branch maps `unsafe-path` (symbolic link, hard link) to `secret-detected`, so such a file would also be described as a password or key. Read from code, not reproduced.

## Proposed Remediation

Not applied. The Product Owner decides.

**Preferred (A)**: the History capture reports the offending path. `LocalRepositoryError` already has `paths` (used by `receive-blocked`); fill it for `unsafe-secret`, carry it through the `repository-filesystem` error, and have `runSync` and `setupBackupDestination` return it as `findings` of kind `secret`. Show the names instead of the "履歴を確認できませんでした" detail. Never pass the paths to the logger. Names only the first offending file per run, which is enough to act on; collecting all of them means not stopping at the first match.

**Alternatives**:
- (B) Leave History untouched; after an `unsafe-secret` failure, the Sync layer scans the working folder itself for names. Smaller change to History, but duplicates the capture rules (ignore, tracked files, excluded directories) and can drift.
- (C) Keep the behavior and change SYNC-30 so that names are shown only for the pre-push scan. No code change; the person still cannot find the file.

**Files likely to change** (A):
- `apps/desktop/src/repository-filesystem.ts`, `apps/desktop/src/repository-local-history.ts`
- `apps/desktop/src/sync/sync-orchestrator.ts`, `apps/desktop/src/sync/sync-setup.ts`
- `apps/desktop/src/features/backup-sync/main/backup-sync-main.ts`
- `specs/git-sync.md`

**Tests to add or update**:
- The two failing tests above.
- The path does not reach the log.

## Risks & Considerations

- (A) changes an error shape shared by local History and Sync (module boundary).
- The message for a failed setup needs a new outcome or a `findings` field; `history-blocked` wording is about past History and does not fit.
- A fix for `sync-30-large-file-stays-pending` needs the same "capture reports the path" mechanism; do both together.

## Open Questions

- [NEEDS CLARIFICATION: A, B or C.]
- [NEEDS CLARIFICATION: should a destination be created at all when the first checkpoint cannot be made?]
- [NEEDS CLARIFICATION: what recovery, if any, for a secret already committed by another tool.]
