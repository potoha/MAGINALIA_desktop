# Bug Assessment: One file over 16 MiB stops the backup without naming it

- **Slug**: sync-30-large-file-stays-pending
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, SYNC-30, Product Owner approval to investigate)
- **Verdict**: valid
- **Severity**: high (backup and local History stop; the cause is not named; by code the footer then reads as synced)

## Report (verbatim or summarized)

With one file over 16 MiB, the local History limit fails first, the state stays "同期待ち", and the file is not named. The 100 MiB check and the 50 MiB warning are never reached.

## Symptom

Sync now shows "同期待ち" and "このフォルダの履歴を確認できませんでした。" with no file name, on every run. SYNC-30 expects NEEDS_REVIEW with the path name above 100 MiB, and a warning above 50 MiB.

## Reproduction

Through the app's IPC (create destination, Sync now) against the local fake host, in `apps/desktop/src/features/backup-sync/main/backup-sync-main.test.ts`, describe "files that stop a send, through setup and Sync now (SYNC-30)". All three fail today:

1. "a file over the History limit of 16 MiB is sent, or is named as the cause": `資料/論文.pdf` of 16 MiB + 1 byte. Observed `{"kind":"error","message":"このフォルダの履歴を確認できませんでした。","state":"PENDING","findings":[]}`.
2. "a file over 100 MiB is NEEDS_REVIEW and is named": `資料/録音.wav` of 100 MiB + 1 byte. Observed `state: "PENDING"`, `findings: []`.
3. "a file that stops the checkpoint is still counted as unsent": after the failed Sync, status is `{"state":"PENDING","unsent":false}`.

A Project's `.gitignore` excludes `assets/` only, so a large PDF or recording placed anywhere else is captured.

Also observed with a temporary probe (not committed):

- Local History (`createHistorySnapshot`) rejects with `limits-exceeded`: no local version is recorded while the file is there.
- A folder without History: destination creation fails with the same message and no file name; removing the file and retrying works.
- A folder with History whose `.gitignore` needs no new line: an empty private repository is created and registered, the message says the first backup goes with the next Sync, and that Sync can never succeed.
- Removing the file makes the next Sync succeed.

Not verified: the real Electron footer and dialog. By code, `footerText` (`features/backup-sync/renderer/register.ts`) with `state: "PENDING"` and `unsent: false` returns "HH:MM 同期しました" with the time of the last successful send.

Not tested, same code path by reading: the limits of 128 MiB in total and 10,000 files.

## Suspected Code Paths

- `apps/desktop/src/repository-local-history.ts:63` and `apps/desktop/src/repository-filesystem.ts:33` (`maxFileBytes: 16 MiB`)
- `apps/desktop/src/repository-filesystem.ts:293` (`reserveSize` throws `limits-exceeded` without a path)
- `apps/desktop/src/sync/sync-orchestrator.ts:204` (falls through to `local-history`, shown as PENDING)
- `apps/desktop/src/features/backup-sync/main/backup-sync-main.ts:485` (`hasUnrecordedChanges` hits the same limit; the error is swallowed and `unsent` stays false)

## Root Cause Hypothesis

The History limit (16 MiB per file) is lower than the backup thresholds (50 and 100 MiB), and History runs first. Its failure is treated as a temporary one ("try again later"), although retrying cannot succeed. The thresholds in `scanOutgoing` are reachable only through commits made outside the app, and such a commit also exceeds the History limit on the HEAD tree. `statusFor` also never passes `warnings` to the screen. Confidence: high.

## Proposed Remediation

Not applied. The Product Owner decides.

**Preferred (A)**: keep the 16 MiB limit. The capture reports the oversized path (same mechanism as `sync-30-secret-path-not-shown`); Sync and setup return NEEDS_REVIEW with the existing cause `file-too-large` and the path. When the status cannot compare the folder with History, count it as unsent. Update SYNC-30 to state the real limits and drop the 50 MiB warning, or keep 100 MiB only as a second line of defence.

**Alternatives**:
- (B) Leave oversized files out of History and backup, send the rest, and list what was left out. Work continues, but the backup and the local versions are incomplete; this needs a persistent, visible warning and changes "該当があれば push せず".
- (C) Raise the History limit to 100 MiB to match SYNC-30. The capture reads every file into memory, more than once per checkpoint, and History grows with every changed large file; the 128 MiB total limit would have to move too.

**Files likely to change** (A):
- `apps/desktop/src/repository-filesystem.ts`, `apps/desktop/src/repository-local-history.ts`
- `apps/desktop/src/sync/sync-orchestrator.ts`, `apps/desktop/src/sync/sync-setup.ts`
- `apps/desktop/src/features/backup-sync/main/backup-sync-main.ts`
- `specs/git-sync.md`

**Tests to add or update**:
- The three failing tests above (the 100 MiB one already expects what A does).
- The total-size limit.

## Risks & Considerations

- (A) changes an error shape shared by local History and Sync (module boundary).
- The existing message "サイズが大きすぎるファイルがあり、バックアップできません。" should also say what to do, for example move the file to `assets/`; that wording is a product decision.
- The `unsent` part is independent of the choice between A, B and C and can be fixed on its own.

## Open Questions

- [NEEDS CLARIFICATION: A, B or C.]
- [NEEDS CLARIFICATION: should a destination be created at all when the first checkpoint cannot be made?]
