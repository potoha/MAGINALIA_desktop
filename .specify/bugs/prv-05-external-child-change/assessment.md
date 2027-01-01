# Bug Assessment: The preview does not follow a synced child changed outside the app

- **Slug**: prv-05-external-child-change
- **Created**: 2027-01-01
- **Source**: pasted text (findings.md, PRV-05; Product Owner approval)
- **Verdict**: valid
- **Severity**: low (the shown preview is stale; export composes again and is correct)

## Report

PRV-05 says a change to a synced block's child rebuilds the preview. Nothing seems to trigger it when the child is changed outside the app.

## Reproduction

`child-watch.test.ts` with an empty `SyncedChildWatch.check()` (the state before the fix): 3 of 4 tests failed; the preview kept the old child text.
The app itself was not driven.

## Root Cause Hypothesis

The only calls to `exportPreviewController.invalidate` come from document change, session change, quotation refresh and export settings.
No file watcher exists for documents, and the window focus handler only re-reads the Explorer list. Confidence: high.
A hidden preview also reused its cached build when reopened.

An in-app edit of a child is not affected: every store change of an open session fires `onSessionChange`, and an open child
is read from its session. Confirmed by reading code only.

## Proposed Remediation

While the preview is shown, compose the last built text again every 2 s and rebuild only when the result differs.
A window focus event was not used alone: it does not cover an editor side by side, and it may not reach the parent window
when the preview frame holds focus. A main-process file watcher would need a new IPC channel (public API).
